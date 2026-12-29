/* v0.0.4: road alerts shared between drivers.
   - Temporary alerts (RTO check, traffic jam, accident, road work, road closed) expire 5 hours after posting.
   - Places (dhaba, safe parking, rest stop, mechanic) stay until staff hide them or drivers vote them down.
   - Every post needs a photo and the driver's GPS position.
   A driver sees the alerts along the route of their current trip: the line from where they are to the
   destination pin when the owner set one, otherwise ahead of their direction of travel. */
import { Request, Response } from 'express';
import { Prisma, type Booking, type Driver } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { removeRoadAlerts } from '../lib/jobs';
import { ENGAGED_STATUSES, getDriverByUser, isOwnFileUrl, normalizeFileUrl, notify, str } from '../lib/access';
import { angleBetween, bearing, distanceKm, readPoint, toSegment, type Pt } from '../lib/geo';

export const TEMP_KINDS = ['RTO_CHECK', 'TRAFFIC_JAM', 'ACCIDENT', 'ROAD_WORK', 'ROAD_CLOSED'];
export const PLACE_KINDS = ['DHABA', 'SAFE_PARKING', 'REST_STOP', 'MECHANIC'];
export const ALERT_HOURS = 5;
const POSTS_PER_DAY = 10;
const DOWN_VOTES_TO_HIDE = 3;

/* Route matching */
const CORRIDOR_KM = 10;      // either side of the line to the destination
const AHEAD_KM = 80;         // how far ahead when we only know the direction
const AHEAD_ANGLE = 35;      // degrees either side of the direction of travel
const CLOSE_KM = 5;          // always shown when this close
const AROUND_KM = 25;        // trip just started, no direction yet
const DRIVING_NOW_KM = 30;   // "Driving now" without a booked trip
const NOTIFY_ROUTE_KM = 150; // notify drivers this far ahead on a pinned route
const FRESH_MS = 2 * 3600e3; // a position older than this is not used

const LABEL: Record<string, string> = {
  RTO_CHECK: 'RTO check', TRAFFIC_JAM: 'Traffic jam', ACCIDENT: 'Accident', ROAD_WORK: 'Road work', ROAD_CLOSED: 'Road closed',
  DHABA: 'Dhaba', SAFE_PARKING: 'Safe parking', REST_STOP: 'Rest stop', MECHANIC: 'Mechanic',
};

const bad = (res: Response, error: string, status = 400, code?: string) => { res.status(status).json({ success: false, error, ...(code ? { code } : {}) }); };

export type RouteContext =
  | { mode: 'ROUTE'; from: Pt; to: Pt; bookingId: string }
  | { mode: 'HEADING'; from: Pt; heading: number; bookingId: string }
  | { mode: 'AROUND'; from: Pt; radiusKm: number; bookingId: string | null }
  | { mode: 'NONE'; reason: 'NO_TRIP' | 'NO_LOCATION' };

const fresh = (at?: Date | null, ms = FRESH_MS) => !!at && Date.now() - at.getTime() < ms;

/* Direction of travel from the latest trip points: newest point vs the first one at least 300 m back */
const headingOf = async (bookingId: string, from: Pt) => {
  const pts = await prisma.tripLocation.findMany({
    where: { bookingId, recordedAt: { gte: new Date(Date.now() - 30 * 60e3) } },
    orderBy: { recordedAt: 'desc' }, take: 30, select: { latitude: true, longitude: true },
  });
  for (const p of pts.slice(1)) {
    const q = { lat: p.latitude, lng: p.longitude };
    if (distanceKm(q, from) >= 0.3) return bearing(q, from);
  }
  return null;
};

export const contextForBooking = async (b: Pick<Booking, 'id' | 'lastLat' | 'lastLng' | 'lastLocationAt' | 'reportLat' | 'reportLng' | 'reportedAt' | 'dropLat' | 'dropLng'>, driver?: Pick<Driver, 'latitude' | 'longitude' | 'locationUpdatedAt'> | null): Promise<RouteContext> => {
  const from: Pt | null =
    b.lastLat != null && b.lastLng != null && fresh(b.lastLocationAt) ? { lat: b.lastLat, lng: b.lastLng }
    : driver?.latitude != null && driver.longitude != null && fresh(driver.locationUpdatedAt) ? { lat: driver.latitude, lng: driver.longitude }
    : b.reportLat != null && b.reportLng != null && fresh(b.reportedAt, 12 * 3600e3) ? { lat: b.reportLat, lng: b.reportLng }
    : null;
  if (!from) return { mode: 'NONE', reason: 'NO_LOCATION' };
  if (b.dropLat != null && b.dropLng != null) return { mode: 'ROUTE', from, to: { lat: b.dropLat, lng: b.dropLng }, bookingId: b.id };
  const heading = await headingOf(b.id, from);
  if (heading != null) return { mode: 'HEADING', from, heading, bookingId: b.id };
  return { mode: 'AROUND', from, radiusKm: AROUND_KM, bookingId: b.id };
};

export const contextForDriver = async (driver: Driver): Promise<RouteContext> => {
  const booking = await prisma.booking.findFirst({ where: { driverId: driver.id, status: { in: [...ENGAGED_STATUSES] } }, orderBy: { updatedAt: 'desc' } });
  if (booking) return contextForBooking(booking, driver);
  // Drivers on the road with their own vehicle mark "Driving now"
  if (driver.currentRoute && driver.latitude != null && driver.longitude != null && fresh(driver.locationUpdatedAt, 30 * 60e3)) {
    return { mode: 'AROUND', from: { lat: driver.latitude, lng: driver.longitude }, radiusKm: DRIVING_NOW_KM, bookingId: null };
  }
  return { mode: 'NONE', reason: 'NO_TRIP' };
};

/* Is p on the route? Returns the distance from the driver, or null */
export const onRoute = (ctx: RouteContext, p: Pt): number | null => {
  if (ctx.mode === 'NONE') return null;
  const d = distanceKm(ctx.from, p);
  if (d <= CLOSE_KM) return d;
  if (ctx.mode === 'ROUTE') {
    const seg = toSegment(p, ctx.from, ctx.to);
    return seg.km <= CORRIDOR_KM && seg.t > 0 ? d : null;
  }
  if (ctx.mode === 'HEADING') return d <= AHEAD_KM && angleBetween(bearing(ctx.from, p), ctx.heading) <= AHEAD_ANGLE ? d : null;
  return d <= ctx.radiusKm ? d : null;
};

/* Area to read from the database before the exact check */
const boxFor = (ctx: Exclude<RouteContext, { mode: 'NONE' }>) => {
  const pad = (km: number) => km / 110;
  if (ctx.mode === 'ROUTE') {
    const p = pad(CORRIDOR_KM) + 0.02;
    return { latitude: { gte: Math.min(ctx.from.lat, ctx.to.lat) - p, lte: Math.max(ctx.from.lat, ctx.to.lat) + p }, longitude: { gte: Math.min(ctx.from.lng, ctx.to.lng) - p, lte: Math.max(ctx.from.lng, ctx.to.lng) + p } };
  }
  const r = pad(ctx.mode === 'HEADING' ? AHEAD_KM : ctx.radiusKm) + 0.02;
  return { latitude: { gte: ctx.from.lat - r, lte: ctx.from.lat + r }, longitude: { gte: ctx.from.lng - r * 1.2, lte: ctx.from.lng + r * 1.2 } };
};

const liveWhere = (now = new Date()): Prisma.RoadAlertWhereInput => ({ hiddenAt: null, OR: [{ isPlace: true }, { expiresAt: { gt: now } }] });

type AlertRow = Prisma.RoadAlertGetPayload<{ include: { driver: { select: { firstName: true; fullName: true } }; votes: true } }>;
const view = (a: AlertRow, me: string, distance?: number | null) => ({
  id: a.id, kind: a.kind, label: LABEL[a.kind] ?? a.kind, isPlace: a.isPlace, title: a.title, note: a.note, photoUrl: a.photoUrl,
  lat: a.latitude, lng: a.longitude, createdAt: a.createdAt, expiresAt: a.expiresAt, upCount: a.upCount, downCount: a.downCount,
  postedBy: a.driver.firstName || a.driver.fullName.split(' ')[0] || 'Driver', mine: a.driverId === me,
  myVote: a.votes.find((v) => v.driverId === me)?.up ?? null,
  distanceKm: distance == null ? null : Math.round(distance * 10) / 10,
  hidden: !!a.hiddenAt,
});

export class RoadAlertController {
  /* GET /driver/road-alerts: alerts and places along the current route, plus the driver's own posts */
  feed = async (req: Request, res: Response): Promise<void> => {
    try {
      const driver = await getDriverByUser(req.user!.userId);
      if (!driver) { bad(res, 'Driver profile not found', 404); return; }
      const ctx = await contextForDriver(driver);
      const include = { driver: { select: { firstName: true, fullName: true } }, votes: { where: { driverId: driver.id } } } as const;
      const mine = await prisma.roadAlert.findMany({ where: { driverId: driver.id }, orderBy: { createdAt: 'desc' }, take: 20, include });

      let alerts: ReturnType<typeof view>[] = [], places: ReturnType<typeof view>[] = [];
      if (ctx.mode !== 'NONE') {
        const rows = await prisma.roadAlert.findMany({ where: { ...liveWhere(), ...boxFor(ctx) }, orderBy: { createdAt: 'desc' }, take: 400, include });
        for (const r of rows) {
          const d = onRoute(ctx, { lat: r.latitude, lng: r.longitude });
          if (d == null) continue;
          (r.isPlace ? places : alerts).push(view(r, driver.id, d));
        }
        alerts.sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));
        // Places: best rated first, then nearest
        places.sort((a, b) => (b.upCount - b.downCount) - (a.upCount - a.downCount) || (a.distanceKm ?? 0) - (b.distanceKm ?? 0));
        alerts = alerts.slice(0, 50); places = places.slice(0, 50);
      }
      res.json({
        success: true,
        data: {
          mode: ctx.mode, reason: ctx.mode === 'NONE' ? ctx.reason : null,
          from: ctx.mode === 'NONE' ? null : ctx.from, to: ctx.mode === 'ROUTE' ? ctx.to : null,
          canPost: driver.verificationStatus === 'APPROVED',
          alerts, places, mine: mine.map((m) => view(m, driver.id)),
        },
      });
    } catch (e) {
      console.error(e);
      bad(res, 'Could not load road alerts', 500);
    }
  };

  /* POST /driver/road-alerts */
  create = async (req: Request, res: Response): Promise<void> => {
    try {
      const driver = await getDriverByUser(req.user!.userId);
      if (!driver) { bad(res, 'Driver profile not found', 404); return; }
      if (driver.verificationStatus !== 'APPROVED') { bad(res, 'Only approved drivers can post road alerts', 403); return; }
      const kind = String(req.body?.kind ?? '');
      const isPlace = PLACE_KINDS.includes(kind);
      if (!isPlace && !TEMP_KINDS.includes(kind)) { bad(res, 'Choose what you want to report'); return; }
      const p = readPoint(req.body?.lat, req.body?.lng);
      if (!p) { bad(res, 'Turn on location so other drivers know where this is', 400, 'LOCATION'); return; }
      if (!isOwnFileUrl(req.body?.photoUrl)) { bad(res, 'Add a photo taken at the spot', 400, 'PHOTO'); return; }
      const title = str(req.body?.title, 60) || null;
      if (isPlace && (!title || title.length < 2)) { bad(res, 'Enter the name of the place'); return; }
      const note = str(req.body?.note, 200) || null;

      const today = await prisma.roadAlert.count({ where: { driverId: driver.id, createdAt: { gte: new Date(Date.now() - 86400e3) } } });
      if (today >= POSTS_PER_DAY) { bad(res, `You can post up to ${POSTS_PER_DAY} alerts a day`, 429); return; }

      // Same thing already reported close by: confirm that one instead of posting it twice
      const near = isPlace ? 0.2 : 0.5;
      const pad = near / 110 + 0.001;
      const dupes = await prisma.roadAlert.findMany({
        where: { kind, ...liveWhere(), latitude: { gte: p.lat - pad, lte: p.lat + pad }, longitude: { gte: p.lng - pad, lte: p.lng + pad } },
        select: { id: true, latitude: true, longitude: true },
      });
      const dupe = dupes.find((d) => distanceKm(p, { lat: d.latitude, lng: d.longitude }) <= near);
      if (dupe) { res.status(409).json({ success: false, error: `This ${LABEL[kind].toLowerCase()} is already reported here. Confirm it instead.`, code: 'DUPLICATE', alertId: dupe.id }); return; }

      const alert = await prisma.roadAlert.create({
        data: {
          driverId: driver.id, kind, isPlace, title, note, photoUrl: normalizeFileUrl(req.body.photoUrl), latitude: p.lat, longitude: p.lng,
          expiresAt: isPlace ? null : new Date(Date.now() + ALERT_HOURS * 3600e3),
        },
        include: { driver: { select: { firstName: true, fullName: true } }, votes: { where: { driverId: driver.id } } },
      });
      if (!isPlace) void this.tellDriversOnRoute(alert.id, kind, p, driver.id);
      res.status(201).json({ success: true, data: view(alert, driver.id, 0) });
    } catch (e) {
      console.error(e);
      bad(res, 'Could not post the alert', 500);
    }
  };

  /* Drivers whose running trip passes the spot get a notification (and a push once Firebase is set up) */
  private tellDriversOnRoute = async (alertId: string, kind: string, p: Pt, posterId: string) => {
    try {
      const trips = await prisma.booking.findMany({
        where: { status: { in: ['HANDOVER_APPROVED', 'IN_TRIP'] }, driverId: { not: posterId }, lastLocationAt: { gte: new Date(Date.now() - FRESH_MS) } },
        take: 300, include: { driver: { select: { latitude: true, longitude: true, locationUpdatedAt: true } } },
      });
      for (const b of trips) {
        const ctx = await contextForBooking(b, b.driver);
        const d = onRoute(ctx, p);
        // Within about 2-3 hours of driving; further away the alert will likely have ended
        if (d == null || d > (ctx.mode === 'ROUTE' ? NOTIFY_ROUTE_KM : AHEAD_KM)) continue;
        await notify({ driverId: b.driverId }, `${LABEL[kind]} ahead`, `${LABEL[kind]} reported about ${Math.max(1, Math.round(d))} km on your route.`, 'ROAD_ALERT', `/driver/alerts?tab=road&id=${alertId}`);
      }
    } catch (e) {
      console.error('road alert notify failed', e);
    }
  };

  /* PUT /driver/road-alerts/:id/vote { up: true | false } */
  vote = async (req: Request, res: Response): Promise<void> => {
    try {
      const driver = await getDriverByUser(req.user!.userId);
      if (!driver) { bad(res, 'Driver profile not found', 404); return; }
      if (driver.verificationStatus !== 'APPROVED') { bad(res, 'Only approved drivers can confirm alerts', 403); return; }
      const id = String(req.params.id);
      const up = req.body?.up === true;
      const a = await prisma.roadAlert.findUnique({ where: { id } });
      if (!a || a.hiddenAt || (!a.isPlace && a.expiresAt && a.expiresAt <= new Date())) { bad(res, 'This alert has ended', 404); return; }
      if (a.driverId === driver.id) { bad(res, 'You posted this alert'); return; }
      const updated = await prisma.$transaction(async (tx) => {
        await tx.roadAlertVote.upsert({ where: { alertId_driverId: { alertId: id, driverId: driver.id } }, create: { alertId: id, driverId: driver.id, up }, update: { up } });
        const [ups, downs] = await Promise.all([tx.roadAlertVote.count({ where: { alertId: id, up: true } }), tx.roadAlertVote.count({ where: { alertId: id, up: false } })]);
        const hide = downs >= DOWN_VOTES_TO_HIDE && downs > ups;
        return tx.roadAlert.update({
          where: { id },
          data: { upCount: ups, downCount: downs, ...(hide ? { hiddenAt: new Date(), hiddenReason: a.isPlace ? 'Drivers rated this place down' : 'Drivers said it is not there any more' } : {}) },
          include: { driver: { select: { firstName: true, fullName: true } }, votes: { where: { driverId: driver.id } } },
        });
      });
      res.json({ success: true, data: view(updated, driver.id) });
    } catch (e) {
      console.error(e);
      bad(res, 'Could not save your vote', 500);
    }
  };

  /* DELETE /driver/road-alerts/:id (own post) */
  remove = async (req: Request, res: Response): Promise<void> => {
    const driver = await getDriverByUser(req.user!.userId);
    if (!driver) { bad(res, 'Driver profile not found', 404); return; }
    const r = await removeRoadAlerts({ id: String(req.params.id), driverId: driver.id });
    if (!r.count) { bad(res, 'Alert not found', 404); return; }
    res.json({ success: true });
  };

  /* ── Admin / employees with the "alerts" section ── */
  adminList = async (req: Request, res: Response): Promise<void> => {
    const { status = 'live', kind, page = '1' } = req.query as Record<string, string>;
    const now = new Date();
    const where: Prisma.RoadAlertWhereInput = {
      ...(kind ? { kind } : {}),
      ...(status === 'live' ? { hiddenAt: null, isPlace: false, expiresAt: { gt: now } }
        : status === 'places' ? { hiddenAt: null, isPlace: true }
        : status === 'hidden' ? { hiddenAt: { not: null } }
        : status === 'expired' ? { hiddenAt: null, isPlace: false, expiresAt: { lte: now } } : {}),
    };
    const take = 30;
    const skip = (Math.max(parseInt(page) || 1, 1) - 1) * take;
    const [rows, total, counts] = await Promise.all([
      prisma.roadAlert.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take, include: { driver: { select: { id: true, fullName: true, firstName: true, mobileNumber: true } }, votes: { take: 0 } } }),
      prisma.roadAlert.count({ where }),
      Promise.all([
        prisma.roadAlert.count({ where: { hiddenAt: null, isPlace: false, expiresAt: { gt: now } } }),
        prisma.roadAlert.count({ where: { hiddenAt: null, isPlace: true } }),
        prisma.roadAlert.count({ where: { hiddenAt: { not: null } } }),
      ]),
    ]);
    res.json({
      success: true,
      data: {
        rows: rows.map((r) => ({ ...view(r, ''), driver: { id: r.driver.id, name: r.driver.fullName, phone: r.driver.mobileNumber }, hiddenReason: r.hiddenReason, hiddenAt: r.hiddenAt })),
        total, page: skip / take + 1, pages: Math.max(1, Math.ceil(total / take)),
        counts: { live: counts[0], places: counts[1], hidden: counts[2] },
      },
    });
  };

  adminSetHidden = async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    const hidden = req.body?.hidden === true;
    const reason = str(req.body?.reason, 200) || null;
    if (hidden && !reason) { bad(res, 'Give a reason for hiding it'); return; }
    const a = await prisma.roadAlert.findUnique({ where: { id } });
    if (!a) { bad(res, 'Alert not found', 404); return; }
    await prisma.roadAlert.update({ where: { id }, data: hidden ? { hiddenAt: new Date(), hiddenReason: `Hidden by staff: ${reason}` } : { hiddenAt: null, hiddenReason: null } });
    await prisma.auditLog.create({ data: { userId: req.staff!.id, action: hidden ? 'ROAD_ALERT_HIDDEN' : 'ROAD_ALERT_SHOWN', entity: 'RoadAlert', entityId: id, metadata: { kind: a.kind, reason }, ipAddress: req.ip } });
    res.json({ success: true });
  };
}
