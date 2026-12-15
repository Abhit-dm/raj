import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { VEHICLE_TYPES } from './auth.controller';
import { ENGAGED_STATUSES, ROUTE_TYPES, hasActiveSubscription, isOwnFileUrl, maskPhone, normalizeFileUrl, activeSubscription } from '../lib/access';

const str = (v: unknown, max = 80) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/* Great-circle distance in km */
const haversineKm = (lat1: number, lon1: number, lat2: number, lon2: number) => {
  const R = 6371;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
};

const getOwner = (userId: string) => prisma.fleetOwner.findUnique({ where: { userId } });

/* A driver's GPS point counts for the map only if it was shared within this many days */
const LOCATION_FRESH_DAYS = 7;

export class FleetController {
  /* GET /fleet/journey: the owner's story with RajWorthman — milestones, totals and level */
  journey = async (req: Request, res: Response): Promise<void> => {
    try {
      const owner = await prisma.fleetOwner.findUnique({ where: { userId: req.user!.userId } });
      if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner profile not found' }); return; }
      const id = owner.id;
      const [approval, firstVehicle, vehicles, firstJob, jobs, hires, firstBooking, bookings, completed, firstDone, drivers, ratings, payments, plan, firstPayment] = await Promise.all([
        prisma.auditLog.findFirst({ where: { entity: 'FleetOwner', entityId: id, action: 'FLEET_APPROVED' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
        prisma.fleetVehicle.findFirst({ where: { ownerId: id }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
        prisma.fleetVehicle.count({ where: { ownerId: id } }),
        prisma.jobPost.findFirst({ where: { ownerId: id }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
        prisma.jobPost.count({ where: { ownerId: id } }),
        prisma.jobApplication.count({ where: { job: { ownerId: id }, status: 'ACCEPTED' } }),
        prisma.booking.findFirst({ where: { ownerId: id }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
        prisma.booking.count({ where: { ownerId: id } }),
        prisma.booking.findMany({ where: { ownerId: id, status: 'COMPLETED' }, select: { startedAt: true, completedAt: true }, orderBy: { completedAt: 'asc' } }),
        prisma.booking.findFirst({ where: { ownerId: id, status: 'COMPLETED' }, orderBy: { completedAt: 'asc' }, select: { completedAt: true } }),
        prisma.booking.findMany({ where: { ownerId: id, status: 'COMPLETED' }, distinct: ['driverId'], select: { driverId: true } }),
        prisma.driverRating.aggregate({ where: { ownerId: id }, _count: { _all: true }, _avg: { stars: true } }),
        prisma.payment.aggregate({ where: { ownerId: id, status: 'SUCCESS' }, _sum: { totalAmount: true }, _count: { _all: true } }),
        activeSubscription(id),
        prisma.payment.findFirst({ where: { ownerId: id, status: 'SUCCESS' }, orderBy: { createdAt: 'asc' }, select: { confirmedAt: true, createdAt: true } }),
      ]);
      const trips = completed.length;
      const tripHours = Math.round(completed.reduce((h, b) => h + (b.startedAt && b.completedAt ? (b.completedAt.getTime() - b.startedAt.getTime()) / 3600e3 : 0), 0));
      const nth = (n: number) => completed[n - 1]?.completedAt ?? null;

      const LEVELS = [{ key: 'STARTER', trips: 0 }, { key: 'BRONZE', trips: 1 }, { key: 'SILVER', trips: 10 }, { key: 'GOLD', trips: 50 }, { key: 'PLATINUM', trips: 200 }];
      const li = LEVELS.reduce((i, l, k) => (trips >= l.trips ? k : i), 0);
      const next = LEVELS[li + 1] ?? null;

      // In the order they usually happen; `at` is null until reached
      const milestones = [
        { key: 'JOINED', at: owner.createdAt },
        { key: 'APPROVED', at: approval?.createdAt ?? (owner.verificationStatus === 'APPROVED' ? owner.updatedAt : null) },
        { key: 'FIRST_VEHICLE', at: firstVehicle?.createdAt ?? null },
        { key: 'SUBSCRIBED', at: firstPayment ? firstPayment.confirmedAt ?? firstPayment.createdAt : null },
        { key: 'FIRST_JOB', at: firstJob?.createdAt ?? null },
        { key: 'FIRST_BOOKING', at: firstBooking?.createdAt ?? null },
        { key: 'FIRST_TRIP', at: firstDone?.completedAt ?? null },
        { key: 'TRIPS_10', at: nth(10) },
        { key: 'TRIPS_50', at: nth(50) },
      ];
      res.json({
        success: true,
        data: {
          since: owner.createdAt,
          days: Math.max(1, Math.ceil((Date.now() - owner.createdAt.getTime()) / 86400e3)),
          level: { key: LEVELS[li].key, next: next?.key ?? null, tripsToNext: next ? next.trips - trips : 0, progress: next ? Math.round(((trips - LEVELS[li].trips) / (next.trips - LEVELS[li].trips)) * 100) : 100 },
          totals: {
            vehicles, jobs, hires, bookings, trips, tripHours, drivers: drivers.length,
            ratingsGiven: ratings._count._all, avgStarsGiven: ratings._avg.stars ? Math.round(ratings._avg.stars * 10) / 10 : null,
            payments: payments._count._all, paidPaise: payments._sum.totalAmount ?? 0,
          },
          plan: plan ? { endsAt: plan.endsAt } : null,
          milestones,
        },
      });
    } catch (e) {
      console.error(e);
      res.status(500).json({ success: false, error: 'Could not load your journey' });
    }
  };

  getMe = async (req: Request, res: Response): Promise<void> => {
    try {
      const owner = await prisma.fleetOwner.findUnique({
        where: { userId: req.user!.userId },
        include: { vehicles: { orderBy: { createdAt: 'desc' } } },
      });
      if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
      const sub = await activeSubscription(owner.id);
      res.json({ success: true, data: { ...owner, subscription: sub ? { active: true, endsAt: sub.endsAt } : { active: false, endsAt: null } } });
    } catch {
      res.status(500).json({ success: false, error: 'Failed to load profile' });
    }
  };

  updateMe = async (req: Request, res: Response): Promise<void> => {
    try {
      const owner = await getOwner(req.user!.userId);
      if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
      const data: Record<string, string> = {};
      for (const key of ['firstName', 'lastName', 'companyName', 'city'] as const) {
        if (req.body?.[key] !== undefined) data[key] = str(req.body[key]);
      }
      if (data.firstName === '' || data.lastName === '') { res.status(400).json({ success: false, error: 'Name cannot be empty' }); return; }
      const updated = await prisma.fleetOwner.update({ where: { id: owner.id }, data });
      res.json({ success: true, data: updated });
    } catch {
      res.status(500).json({ success: false, error: 'Update failed' });
    }
  };

  updateLocation = async (req: Request, res: Response): Promise<void> => {
    const lat = Number(req.body?.latitude), lng = Number(req.body?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      res.status(400).json({ success: false, error: 'Invalid location' }); return;
    }
    const owner = await getOwner(req.user!.userId);
    if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
    await prisma.fleetOwner.update({ where: { id: owner.id }, data: { latitude: lat, longitude: lng } });
    res.json({ success: true });
  };

  addVehicle = async (req: Request, res: Response): Promise<void> => {
    try {
      const owner = await getOwner(req.user!.userId);
      if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
      const vehicleType = str(req.body?.vehicleType);
      const registrationNumber = str(req.body?.registrationNumber, 20).toUpperCase().replace(/\s+/g, '');
      const manufacturer = str(req.body?.manufacturer);
      const model = str(req.body?.model);
      const year = req.body?.manufacturingYear ? Number(req.body.manufacturingYear) : null;
      const photos: string[] = Array.isArray(req.body?.photos) ? req.body.photos.filter(isOwnFileUrl).slice(0, 6).map(normalizeFileUrl) : [];
      const rcUrl = req.body?.rcUrl ? (isOwnFileUrl(req.body.rcUrl) ? normalizeFileUrl(req.body.rcUrl) : null) : null;
      if (req.body?.rcUrl && !rcUrl) { res.status(400).json({ success: false, error: 'Upload the RC photo again' }); return; }

      if (!VEHICLE_TYPES.includes(vehicleType)) { res.status(400).json({ success: false, error: 'Choose a vehicle type' }); return; }
      if (registrationNumber.length < 6) { res.status(400).json({ success: false, error: 'Enter the registration number' }); return; }
      if (!manufacturer || !model) { res.status(400).json({ success: false, error: 'Enter the make and model' }); return; }
      if (year !== null && (!Number.isInteger(year) || year < 1980 || year > new Date().getFullYear() + 1)) {
        res.status(400).json({ success: false, error: 'Enter a valid year' }); return;
      }
      if (photos.length === 0) { res.status(400).json({ success: false, error: 'Add at least one photo of the vehicle' }); return; }

      const vehicle = await prisma.fleetVehicle.create({
        data: {
          ownerId: owner.id, vehicleType, registrationNumber, manufacturer, model,
          manufacturingYear: year, capacity: str(req.body?.capacity, 40) || null, photos,
          rcUrl,
        },
      });
      res.status(201).json({ success: true, data: vehicle });
    } catch (e) {
      if ((e as { code?: string })?.code === 'P2002') { res.status(409).json({ success: false, error: 'A vehicle with this registration number already exists' }); return; }
      console.error(e);
      res.status(500).json({ success: false, error: 'Could not add vehicle' });
    }
  };

  deleteVehicle = async (req: Request, res: Response): Promise<void> => {
    const owner = await getOwner(req.user!.userId);
    if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
    const result = await prisma.fleetVehicle.deleteMany({ where: { id: String(req.params.id), ownerId: owner.id } });
    if (result.count === 0) { res.status(404).json({ success: false, error: 'Vehicle not found' }); return; }
    res.json({ success: true });
  };

  submit = async (req: Request, res: Response): Promise<void> => {
    const owner = await prisma.fleetOwner.findUnique({ where: { userId: req.user!.userId }, include: { vehicles: true } });
    if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
    if (owner.vehicles.length === 0) { res.status(400).json({ success: false, error: 'Add at least one vehicle first' }); return; }
    const updated = await prisma.fleetOwner.update({
      where: { id: owner.id },
      data: { verificationStatus: 'SUBMITTED', submittedAt: new Date(), rejectionReason: null },
    });
    res.json({ success: true, data: { verificationStatus: updated.verificationStatus } });
  };

  /* Drivers near a point, nearest first (`data`), plus `others`: matching drivers with no recent location, so drivers
     who have not opened the app on a GPS-capable device still show up. Only online, verified-or-pending drivers who
     are not engaged by another owner. Locations are rounded (~100 m). Phones are masked unless the owner subscribes. */
  nearbyDrivers = async (req: Request, res: Response): Promise<void> => {
    try {
      const owner = await prisma.fleetOwner.findUnique({ where: { userId: req.user!.userId } });
      if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
      const lat = Number(req.query.lat), lng = Number(req.query.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) { res.status(400).json({ success: false, error: 'lat and lng are required' }); return; }
      const radiusKm = Math.min(Math.max(Number(req.query.radiusKm) || 25, 1), 500);
      const vehicleType = typeof req.query.vehicleType === 'string' && VEHICLE_TYPES.includes(req.query.vehicleType) ? req.query.vehicleType : null;
      const routeType = typeof req.query.routeType === 'string' && ROUTE_TYPES.includes(req.query.routeType) ? req.query.routeType : null;

      // Same rules for both lists: not rejected/incomplete, online, active account, not engaged, matches filters
      const base = {
        isAvailable: true,
        verificationStatus: { notIn: ['REJECTED', 'PROFILE_INCOMPLETE'] },
        userId: { not: req.user!.userId },
        user: { isActive: true },
        bookings: { none: { status: { in: [...ENGAGED_STATUSES] } } },
        ...(vehicleType ? { vehicleTypes: { has: vehicleType } } : {}),
        ...(routeType ? { preferredRoutes: { has: routeType } } : {}),
      } satisfies Prisma.DriverWhereInput;
      const fresh = new Date(Date.now() - LOCATION_FRESH_DAYS * 864e5);
      const include = { drivingExperience: { select: { totalYears: true } }, address: { select: { district: true, state: true } } } as const;

      const dLat = radiusKm / 111;
      const dLng = radiusKm / (111 * Math.max(Math.cos((lat * Math.PI) / 180), 0.1));
      const [drivers, unlocated] = await Promise.all([
        prisma.driver.findMany({
          where: {
            ...base,
            latitude: { gte: lat - dLat, lte: lat + dLat },
            longitude: { gte: lng - dLng, lte: lng + dLng },
            locationUpdatedAt: { gte: fresh },
          },
          include,
          take: 300,
        }),
        // Drivers who never shared a location (or not for a long time) are still listed, without a map pin
        prisma.driver.findMany({
          where: { ...base, OR: [{ latitude: null }, { longitude: null }, { locationUpdatedAt: null }, { locationUpdatedAt: { lt: fresh } }] },
          include,
          orderBy: [{ updatedAt: 'desc' }],
          take: 100,
        }),
      ]);
      const subscribed = await hasActiveSubscription(owner.id);
      const approvedFirst = (a: { verificationStatus: string }, b: { verificationStatus: string }) =>
        Number(b.verificationStatus === 'APPROVED') - Number(a.verificationStatus === 'APPROVED');

      const result = drivers
        .map((d) => ({ d, distanceKm: haversineKm(lat, lng, d.latitude!, d.longitude!) }))
        .filter((x) => x.distanceKm <= radiusKm)
        .sort((a, b) => approvedFirst(a.d, b.d) || a.distanceKm - b.distanceKm)
        .slice(0, 100)
        .map(({ d, distanceKm }) => toDriverCard(d, subscribed, distanceKm));
      const others = [...unlocated].sort(approvedFirst).slice(0, 50).map((d) => ({ ...toDriverCard(d, subscribed, null), latitude: null, longitude: null }));

      res.json({ success: true, data: result, others, meta: { subscribed } });
    } catch (e) {
      console.error(e);
      res.status(500).json({ success: false, error: 'Search failed' });
    }
  };

  /* One driver's public profile for the booking screen */
  driverProfile = async (req: Request, res: Response): Promise<void> => {
    const owner = await prisma.fleetOwner.findUnique({ where: { userId: req.user!.userId } });
    if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
    const d = await prisma.driver.findUnique({
      where: { id: String(req.params.id) },
      include: {
        drivingExperience: { select: { totalYears: true } },
        employments: { select: { companyName: true, fleetSize: true, experienceYears: true, routes: true } },
        ratings: { orderBy: { createdAt: 'desc' }, take: 5, select: { stars: true, comment: true, createdAt: true } },
        bookings: { where: { status: { in: [...ENGAGED_STATUSES] } }, select: { ownerId: true } },
      },
    });
    if (!d || d.verificationStatus === 'REJECTED') { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
    const engagedBy = d.bookings[0]?.ownerId ?? null;
    const subscribed = await hasActiveSubscription(owner.id);
    res.json({
      success: true,
      data: {
        ...toDriverCard(d, subscribed, null),
        employments: d.employments,
        recentRatings: d.ratings,
        engaged: !!engagedBy,
        engagedByMe: engagedBy === owner.id,
        badge: !!d.badgeNumber,
      },
    });
  };
}

type CardDriver = {
  id: string; firstName: string | null; lastName: string | null; fullName: string; profilePhotoUrl: string | null;
  vehicleTypes: string[]; preferredRoutes: string[]; currentRoute: string | null; registrationType: string;
  drivingExperience: { totalYears: number } | null; isAvailable: boolean; verificationStatus: string;
  mobileNumber: string; latitude: number | null; longitude: number | null; locationUpdatedAt: Date | null;
  ratingAvg: number; ratingCount: number;
  address?: { district: string; state: string } | null;
};

const toDriverCard = (d: CardDriver, subscribed: boolean, distanceKm: number | null) => ({
  id: d.id,
  name: d.firstName ? `${d.firstName} ${(d.lastName ?? '').charAt(0)}.`.trim() : d.fullName,
  photoUrl: d.profilePhotoUrl,
  vehicleTypes: d.vehicleTypes,
  preferredRoutes: d.preferredRoutes,
  currentRoute: d.currentRoute,
  registrationType: d.registrationType,
  experienceYears: d.drivingExperience?.totalYears ?? null,
  ratingAvg: d.ratingAvg,
  ratingCount: d.ratingCount,
  isAvailable: d.isAvailable,
  verified: d.verificationStatus === 'APPROVED',
  phone: subscribed ? d.mobileNumber : maskPhone(d.mobileNumber),
  phoneMasked: !subscribed,
  latitude: d.latitude == null ? null : Math.round(d.latitude * 1000) / 1000,
  longitude: d.longitude == null ? null : Math.round(d.longitude * 1000) / 1000,
  distanceKm: distanceKm == null ? null : Math.round(distanceKm * 10) / 10,
  lastSeenAt: d.locationUpdatedAt,
  area: d.address ? [d.address.district, d.address.state].filter(Boolean).join(', ') : null,
});
