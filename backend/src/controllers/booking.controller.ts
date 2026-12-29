/* Booking a driver, end to end:
   REQUESTED -(driver accepts)-> ACCEPTED -(driver at vehicle: photo + location)-> REPORTED
   -(owner approves handover)-> HANDOVER_APPROVED -(driver starts)-> IN_TRIP -(either ends)-> COMPLETED
   Side exits: DECLINED (driver), CANCELLED (owner, before the trip starts).
   While ACCEPTED..IN_TRIP the driver is engaged: hidden from other owners and can't take other work. */
import { Request, Response } from 'express';
import { BookingStatus, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { readPoint } from '../lib/geo';
import { expireStaleRequests } from '../lib/jobs'; // also runs every 10 minutes in the background
import { finishTripFromBooking, linkBookedDriver, startTripFromBooking } from '../lib/manage';
import {
  ENGAGED_STATUSES, ROUTE_TYPES, activeBookingForDriver, getDriverByUser, getOwnerByUser, hasActiveSubscription,
  isOwnFileUrl, maskPhone, normalizeFileUrl, notify, str,
} from '../lib/access';

const validLatLng = (lat: unknown, lng: unknown) => {
  const a = Number(lat), b = Number(lng);
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180 ? { lat: a, lng: b } : null;
};

const ownerLabel = (o: { firstName: string; lastName: string; companyName: string | null }) => o.companyName || `${o.firstName} ${o.lastName}`.trim();
const isEngaged = (s: BookingStatus) => (ENGAGED_STATUSES as readonly string[]).includes(s);

const bookingInclude = {
  owner: true,
  driver: { include: { drivingExperience: { select: { totalYears: true } } } },
  vehicle: true,
  job: { select: { id: true, title: true } },
  rating: true,
} satisfies Prisma.BookingInclude;
type FullBooking = Prisma.BookingGetPayload<{ include: typeof bookingInclude }>;

/* What each side may see. Phone numbers: the driver sees the owner's number once engaged;
   the owner sees the driver's full number only with an active subscription (paid feature). */
const forOwner = (b: FullBooking, subscribed: boolean) => ({
  ...strip(b),
  driver: {
    id: b.driver.id, name: b.driver.fullName, photoUrl: b.driver.profilePhotoUrl, ratingAvg: b.driver.ratingAvg,
    ratingCount: b.driver.ratingCount, experienceYears: b.driver.drivingExperience?.totalYears ?? null,
    vehicleTypes: b.driver.vehicleTypes, verified: b.driver.verificationStatus === 'APPROVED',
    phone: subscribed ? b.driver.mobileNumber : maskPhone(b.driver.mobileNumber),
  },
  subscribed,
});
const forDriver = (b: FullBooking) => ({
  ...strip(b),
  owner: {
    id: b.owner.id, name: ownerLabel(b.owner), city: b.owner.city, verified: b.owner.verificationStatus === 'APPROVED',
    phone: isEngaged(b.status) || b.status === 'COMPLETED' ? b.owner.mobileNumber : maskPhone(b.owner.mobileNumber),
  },
});
const strip = (b: FullBooking) => ({
  id: b.id, status: b.status, routeType: b.routeType, pickupLocation: b.pickupLocation, dropLocation: b.dropLocation,
  dropLat: b.dropLat, dropLng: b.dropLng, payAmount: b.payAmount, payType: b.payType,
  startDate: b.startDate, notes: b.notes, declineReason: b.declineReason,
  reportPhotoUrl: b.reportPhotoUrl, reportLat: b.reportLat, reportLng: b.reportLng, reportedAt: b.reportedAt,
  handoverApprovedAt: b.handoverApprovedAt, startedAt: b.startedAt, completedAt: b.completedAt, completedBy: b.completedBy,
  lastLat: b.lastLat, lastLng: b.lastLng, lastLocationAt: b.lastLocationAt, createdAt: b.createdAt,
  vehicle: b.vehicle ? { id: b.vehicle.id, registrationNumber: b.vehicle.registrationNumber, vehicleType: b.vehicle.vehicleType, manufacturer: b.vehicle.manufacturer, model: b.vehicle.model, photo: b.vehicle.photos[0] ?? null } : null,
  job: b.job, rating: b.rating ? { stars: b.rating.stars, comment: b.rating.comment } : null,
});

/* Requests nobody answered within 24 hours lapse */

export class BookingController {
  /* ── Fleet owner ── */
  create = async (req: Request, res: Response): Promise<void> => {
    try {
      const owner = await getOwnerByUser(req.user!.userId);
      if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
      if (!(await hasActiveSubscription(owner.id))) {
        res.status(402).json({ success: false, error: 'Booking drivers needs an active subscription', code: 'SUBSCRIPTION_REQUIRED' }); return;
      }
      const driver = await prisma.driver.findUnique({ where: { id: String(req.body?.driverId ?? '') } });
      if (!driver) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
      if (driver.userId === req.user!.userId) { res.status(400).json({ success: false, error: 'You cannot book yourself' }); return; }
      if (driver.verificationStatus !== 'APPROVED') { res.status(409).json({ success: false, error: 'This driver is not verified yet' }); return; }
      if (await activeBookingForDriver(driver.id)) { res.status(409).json({ success: false, error: 'This driver has just been booked by someone else' }); return; }

      const routeType = String(req.body?.routeType ?? '');
      const pickupLocation = str(req.body?.pickupLocation, 160);
      const dropLocation = str(req.body?.dropLocation, 160) || null;
      const startDate = new Date(String(req.body?.startDate ?? ''));
      const notes = str(req.body?.notes, 500) || null;
      // Optional destination pin, used to show the driver road alerts along the route
      const drop = req.body?.dropLat != null && req.body?.dropLng != null ? readPoint(req.body.dropLat, req.body.dropLng) : null;
      if (req.body?.dropLat != null && !drop) { res.status(400).json({ success: false, error: 'The destination pin is outside India' }); return; }
      if (!ROUTE_TYPES.includes(routeType)) { res.status(400).json({ success: false, error: 'Choose a route type' }); return; }
      // What the owner pays the driver for this trip, in rupees; the driver sees it before accepting
      // Apps older than v0.0.5 don't send the pay at all: tell them to update instead of asking for a field they don't have
      if (req.body?.payAmount === undefined) {
        res.status(400).json({ success: false, error: 'Please update the RajWorthman app to book drivers. The new version asks what you will pay the driver.', code: 'APP_UPDATE_REQUIRED' }); return;
      }
      const payAmount = Number(req.body?.payAmount);
      if (!Number.isInteger(payAmount) || payAmount < 100 || payAmount > 1000000) { res.status(400).json({ success: false, error: 'Enter what you will pay the driver for this trip (₹100 to ₹10,00,000)' }); return; }
      if (pickupLocation.length < 2) { res.status(400).json({ success: false, error: 'Enter where the driver should report' }); return; }
      if (Number.isNaN(startDate.getTime())) { res.status(400).json({ success: false, error: 'Choose the start date' }); return; }
      const today = new Date(); today.setHours(0, 0, 0, 0);
      if (startDate < today) { res.status(400).json({ success: false, error: 'The start date is in the past' }); return; }
      let vehicleId: string | null = null;
      if (req.body?.vehicleId) {
        const v = await prisma.fleetVehicle.findFirst({ where: { id: String(req.body.vehicleId), ownerId: owner.id } });
        if (!v) { res.status(400).json({ success: false, error: 'Choose one of your vehicles' }); return; }
        vehicleId = v.id;
      }
      const dup = await prisma.booking.findFirst({ where: { ownerId: owner.id, driverId: driver.id, status: 'REQUESTED' } });
      if (dup) { res.status(409).json({ success: false, error: 'You already sent this driver a request. Wait for the reply.' }); return; }

      const booking = await prisma.booking.create({
        data: { ownerId: owner.id, driverId: driver.id, vehicleId, routeType, pickupLocation, dropLocation, startDate, notes, dropLat: drop?.lat ?? null, dropLng: drop?.lng ?? null, payAmount, payType: 'PER_TRIP' },
        include: bookingInclude,
      });
      notify({ driverId: driver.id }, 'New booking request', `${ownerLabel(owner)} wants to book you from ${pickupLocation} for ₹${payAmount.toLocaleString('en-IN')} per trip. Accept or decline within 24 hours.`, 'BOOKING', `/driver/trips/${booking.id}`);
      res.status(201).json({ success: true, data: forOwner(booking, true) });
    } catch (e) {
      console.error(e);
      res.status(500).json({ success: false, error: 'Could not book the driver' });
    }
  };

  ownerList = async (req: Request, res: Response): Promise<void> => {
    const owner = await getOwnerByUser(req.user!.userId);
    if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
    await expireStaleRequests();
    const subscribed = await hasActiveSubscription(owner.id);
    const rows = await prisma.booking.findMany({ where: { ownerId: owner.id }, orderBy: { updatedAt: 'desc' }, take: 100, include: bookingInclude });
    res.json({ success: true, data: rows.map((b) => forOwner(b, subscribed)) });
  };

  ownerGet = async (req: Request, res: Response): Promise<void> => {
    const owner = await getOwnerByUser(req.user!.userId);
    if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
    const b = await prisma.booking.findFirst({ where: { id: String(req.params.id), ownerId: owner.id }, include: bookingInclude });
    if (!b) { res.status(404).json({ success: false, error: 'Booking not found' }); return; }
    const subscribed = await hasActiveSubscription(owner.id);
    // Trip path for the live map (last 500 points)
    const path = b.startedAt
      ? (await prisma.tripLocation.findMany({ where: { bookingId: b.id }, orderBy: { recordedAt: 'desc' }, take: 500, select: { latitude: true, longitude: true, recordedAt: true } })).reverse()
      : [];
    res.json({ success: true, data: { ...forOwner(b, subscribed), path } });
  };

  ownerAction = async (req: Request, res: Response): Promise<void> => {
    try {
      const owner = await getOwnerByUser(req.user!.userId);
      if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
      const b = await prisma.booking.findFirst({ where: { id: String(req.params.id), ownerId: owner.id }, include: bookingInclude });
      if (!b) { res.status(404).json({ success: false, error: 'Booking not found' }); return; }
      const action = String(req.body?.action ?? '');
      const who = ownerLabel(owner);

      if (action === 'CANCEL') {
        if (!['REQUESTED', 'ACCEPTED', 'REPORTED'].includes(b.status)) { res.status(409).json({ success: false, error: 'This booking can no longer be cancelled. Release the driver instead.' }); return; }
        await prisma.booking.update({ where: { id: b.id }, data: { status: 'CANCELLED', declineReason: str(req.body?.reason, 200) || 'Cancelled by the owner' } });
        notify({ driverId: b.driverId }, 'Booking cancelled', `${who} cancelled the booking from ${b.pickupLocation}.`, 'BOOKING', `/driver/trips/${b.id}`);
      } else if (action === 'APPROVE_HANDOVER') {
        if (b.status !== 'REPORTED') { res.status(409).json({ success: false, error: 'The driver has not reported at the vehicle yet' }); return; }
        await prisma.booking.update({ where: { id: b.id }, data: { status: 'HANDOVER_APPROVED', handoverApprovedAt: new Date() } });
        notify({ driverId: b.driverId }, 'Handover approved', `${who} approved the handover. You can start the trip.`, 'BOOKING', `/driver/trips/${b.id}`);
      } else if (action === 'RELEASE') {
        if (!isEngaged(b.status)) { res.status(409).json({ success: false, error: 'This driver is not engaged on this booking' }); return; }
        await prisma.booking.update({ where: { id: b.id }, data: { status: 'COMPLETED', completedAt: new Date(), completedBy: 'OWNER' } });
        await finishTripFromBooking(b.id, req.user!.userId);
        notify({ driverId: b.driverId }, 'Job completed', `${who} released you from the job. You are visible to other fleet owners again.`, 'BOOKING', `/driver/trips/${b.id}`);
      } else {
        res.status(400).json({ success: false, error: 'Unknown action' }); return;
      }
      const updated = await prisma.booking.findUniqueOrThrow({ where: { id: b.id }, include: bookingInclude });
      res.json({ success: true, data: forOwner(updated, await hasActiveSubscription(owner.id)) });
    } catch (e) {
      console.error(e);
      res.status(500).json({ success: false, error: 'Could not update the booking' });
    }
  };

  rate = async (req: Request, res: Response): Promise<void> => {
    try {
      const owner = await getOwnerByUser(req.user!.userId);
      if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
      const b = await prisma.booking.findFirst({ where: { id: String(req.params.id), ownerId: owner.id }, include: { rating: true } });
      if (!b) { res.status(404).json({ success: false, error: 'Booking not found' }); return; }
      if (b.status !== 'COMPLETED' || !b.startedAt) { res.status(409).json({ success: false, error: 'You can rate the driver after a completed trip' }); return; }
      if (b.rating) { res.status(409).json({ success: false, error: 'You already rated this trip' }); return; }
      const stars = Number(req.body?.stars);
      if (!Number.isInteger(stars) || stars < 1 || stars > 5) { res.status(400).json({ success: false, error: 'Choose 1 to 5 stars' }); return; }
      const comment = str(req.body?.comment, 300) || null;
      await prisma.$transaction(async (tx) => {
        await tx.driverRating.create({ data: { bookingId: b.id, driverId: b.driverId, ownerId: owner.id, stars, comment } });
        const agg = await tx.driverRating.aggregate({ where: { driverId: b.driverId }, _avg: { stars: true }, _count: true });
        await tx.driver.update({ where: { id: b.driverId }, data: { ratingAvg: Math.round((agg._avg.stars ?? 0) * 10) / 10, ratingCount: agg._count } });
      });
      notify({ driverId: b.driverId }, 'You got a rating', `${ownerLabel(owner)} rated your trip ${stars}★.`, 'BOOKING', `/driver/trips/${b.id}`);
      res.json({ success: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ success: false, error: 'Could not save the rating' });
    }
  };

  /* ── Driver ── */
  driverList = async (req: Request, res: Response): Promise<void> => {
    const driver = await getDriverByUser(req.user!.userId);
    if (!driver) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
    await expireStaleRequests();
    const rows = await prisma.booking.findMany({ where: { driverId: driver.id }, orderBy: { updatedAt: 'desc' }, take: 100, include: bookingInclude });
    res.json({ success: true, data: rows.map(forDriver) });
  };

  driverGet = async (req: Request, res: Response): Promise<void> => {
    const driver = await getDriverByUser(req.user!.userId);
    if (!driver) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
    const b = await prisma.booking.findFirst({ where: { id: String(req.params.id), driverId: driver.id }, include: bookingInclude });
    if (!b) { res.status(404).json({ success: false, error: 'Booking not found' }); return; }
    res.json({ success: true, data: forDriver(b) });
  };

  driverAction = async (req: Request, res: Response): Promise<void> => {
    try {
      const driver = await getDriverByUser(req.user!.userId);
      if (!driver) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
      const b = await prisma.booking.findFirst({ where: { id: String(req.params.id), driverId: driver.id }, include: bookingInclude });
      if (!b) { res.status(404).json({ success: false, error: 'Booking not found' }); return; }
      const action = String(req.body?.action ?? '');
      const name = driver.fullName;

      if (action === 'ACCEPT') {
        if (b.status !== 'REQUESTED') { res.status(409).json({ success: false, error: 'This request is no longer open' }); return; }
        if (Date.now() - b.createdAt.getTime() > 24 * 3600e3) { res.status(409).json({ success: false, error: 'This request has expired' }); return; }
        const engaged = await activeBookingForDriver(driver.id);
        if (engaged) { res.status(409).json({ success: false, error: 'Finish your current job before accepting another' }); return; }
        await prisma.booking.update({ where: { id: b.id }, data: { status: 'ACCEPTED' } });
        await linkBookedDriver(b.id); // joins the owner's driver list with this pay
        notify({ fleetOwnerId: b.ownerId }, 'Driver accepted', `${name} accepted your booking. You can now call each other.`, 'BOOKING', `/fleet/trips/${b.id}`);
      } else if (action === 'DECLINE') {
        if (b.status !== 'REQUESTED') { res.status(409).json({ success: false, error: 'This request is no longer open' }); return; }
        await prisma.booking.update({ where: { id: b.id }, data: { status: 'DECLINED', declineReason: str(req.body?.reason, 200) || null } });
        notify({ fleetOwnerId: b.ownerId }, 'Driver declined', `${name} declined your booking request.`, 'BOOKING', `/fleet/trips/${b.id}`);
      } else if (action === 'REPORT') {
        // At the vehicle: photo + current location for the owner to check
        if (b.status !== 'ACCEPTED' && b.status !== 'REPORTED') { res.status(409).json({ success: false, error: 'You can report only after accepting the booking' }); return; }
        const pos = validLatLng(req.body?.latitude, req.body?.longitude);
        if (!pos) { res.status(400).json({ success: false, error: 'Turn on location so the owner can see where you are' }); return; }
        if (!isOwnFileUrl(req.body?.photoUrl)) { res.status(400).json({ success: false, error: 'Take a photo of the vehicle first' }); return; }
        await prisma.booking.update({
          where: { id: b.id },
          data: { status: 'REPORTED', reportPhotoUrl: normalizeFileUrl(req.body.photoUrl), reportLat: pos.lat, reportLng: pos.lng, reportedAt: new Date(), lastLat: pos.lat, lastLng: pos.lng, lastLocationAt: new Date() },
        });
        notify({ fleetOwnerId: b.ownerId }, 'Driver reached the vehicle', `${name} sent a photo and live location. Approve the handover to let the trip start.`, 'BOOKING', `/fleet/trips/${b.id}`);
      } else if (action === 'START') {
        if (b.status !== 'HANDOVER_APPROVED') { res.status(409).json({ success: false, error: 'Wait for the owner to approve the handover' }); return; }
        const pos = validLatLng(req.body?.latitude, req.body?.longitude);
        await prisma.booking.update({
          where: { id: b.id },
          data: { status: 'IN_TRIP', startedAt: new Date(), ...(pos ? { lastLat: pos.lat, lastLng: pos.lng, lastLocationAt: new Date() } : {}) },
        });
        if (pos) await prisma.tripLocation.create({ data: { bookingId: b.id, latitude: pos.lat, longitude: pos.lng } });
        await startTripFromBooking(b.id);
        notify({ fleetOwnerId: b.ownerId }, 'Trip started', `${name} started the trip. Track the vehicle live in the app.`, 'BOOKING', `/fleet/trips/${b.id}`);
      } else if (action === 'END') {
        if (b.status !== 'IN_TRIP') { res.status(409).json({ success: false, error: 'The trip has not started' }); return; }
        await prisma.booking.update({ where: { id: b.id }, data: { status: 'COMPLETED', completedAt: new Date(), completedBy: 'DRIVER' } });
        await finishTripFromBooking(b.id, req.user!.userId);
        notify({ fleetOwnerId: b.ownerId }, 'Trip ended', `${name} ended the trip. Please rate the driver.`, 'BOOKING', `/fleet/trips/${b.id}`);
      } else {
        res.status(400).json({ success: false, error: 'Unknown action' }); return;
      }
      const updated = await prisma.booking.findUniqueOrThrow({ where: { id: b.id }, include: bookingInclude });
      res.json({ success: true, data: forDriver(updated) });
    } catch (e) {
      console.error(e);
      res.status(500).json({ success: false, error: 'Could not update the booking' });
    }
  };

  /* Live location while the trip runs (the app sends it every ~15 seconds while open) */
  ping = async (req: Request, res: Response): Promise<void> => {
    const driver = await getDriverByUser(req.user!.userId);
    if (!driver) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
    const pos = validLatLng(req.body?.latitude, req.body?.longitude);
    if (!pos) { res.status(400).json({ success: false, error: 'Invalid location' }); return; }
    const b = await prisma.booking.findFirst({ where: { id: String(req.params.id), driverId: driver.id } });
    if (!b) { res.status(404).json({ success: false, error: 'Booking not found' }); return; }
    if (b.status !== 'IN_TRIP') { res.status(409).json({ success: false, error: 'The trip is not running' }); return; }
    // Ignore floods: at most one point every 5 seconds
    if (b.lastLocationAt && Date.now() - b.lastLocationAt.getTime() < 5000) { res.json({ success: true, skipped: true }); return; }
    const speed = Number(req.body?.speedKmh);
    await prisma.$transaction([
      prisma.tripLocation.create({ data: { bookingId: b.id, latitude: pos.lat, longitude: pos.lng, speedKmh: Number.isFinite(speed) ? speed : null } }),
      prisma.booking.update({ where: { id: b.id }, data: { lastLat: pos.lat, lastLng: pos.lng, lastLocationAt: new Date() } }),
      prisma.driver.update({ where: { id: driver.id }, data: { latitude: pos.lat, longitude: pos.lng, locationUpdatedAt: new Date() } }),
    ]);
    res.json({ success: true });
  };
}
