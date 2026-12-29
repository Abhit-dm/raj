/* Owner management (v0.0.5): who may work on an owner's books, and the rules that keep the money right.
   Money is in paise. Ledger rows are never edited or deleted; a mistake is undone with a REVERSAL row. */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { FLEET_ROLES, notify } from './access';
import { config } from '../config';

type Tx = Prisma.TransactionClient;

export const PAY_TYPES = ['MONTHLY', 'PER_TRIP', 'PER_DAY'] as const;
export const EXPENSE_CATEGORIES = ['FUEL', 'TOLL', 'REPAIR', 'FOOD', 'LOADING', 'CHALLAN', 'PARKING', 'OTHER'] as const;
export const PAPER_TYPES = ['INSURANCE', 'PERMIT', 'FITNESS', 'PUC', 'ROAD_TAX', 'RC'] as const;
export const ENTRY_KINDS_MANUAL = ['ADVANCE', 'PAYMENT', 'ADJUSTMENT'] as const;
export const STAFF_ROLES = ['MANAGER', 'ACCOUNTANT'] as const;
/* Most a single bill or ledger row may be: ₹10 lakh */
export const MAX_PAISE = 10_00_000 * 100;

/* What each kind of login may do on the owner's books */
export type Actor = 'OWNER' | 'MANAGER' | 'ACCOUNTANT';
export type Permission = 'money' | 'fleet' | 'staff';
const CAN: Record<Actor, Permission[]> = {
  OWNER: ['money', 'fleet', 'staff'],
  MANAGER: ['money', 'fleet'], // drivers, vehicles, trips, bills and the ledger
  ACCOUNTANT: ['money'], // bills, the ledger, salaries and reports; sees drivers, vehicles and trips
};

export type ManageCtx = { ownerId: string; actor: Actor; userId: string; name: string };
declare global {
  namespace Express {
    interface Request { manage?: ManageCtx }
  }
}

/* Owners (and "driver with fleet") work on their own books; staff on their owner's. Read from the database on
   every request so a staff login that is switched off stops working at once. */
export const manageAccess = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.userId },
      select: { id: true, role: true, isActive: true, fleetOwner: { select: { id: true, firstName: true, lastName: true } }, fleetStaff: { select: { ownerId: true, role: true, isActive: true, name: true } } },
    });
    if (!user || !user.isActive) { res.status(401).json({ success: false, error: 'Please sign in again' }); return; }
    if (FLEET_ROLES.includes(user.role) && user.fleetOwner) {
      req.manage = { ownerId: user.fleetOwner.id, actor: 'OWNER', userId: user.id, name: `${user.fleetOwner.firstName} ${user.fleetOwner.lastName}`.trim() };
    } else if (user.role === 'FLEET_STAFF' && user.fleetStaff?.isActive) {
      req.manage = { ownerId: user.fleetStaff.ownerId, actor: user.fleetStaff.role as Actor, userId: user.id, name: user.fleetStaff.name };
    } else {
      res.status(403).json({ success: false, error: 'Not allowed for this account type' }); return;
    }
    next();
  } catch (e) {
    console.error(e);
    res.status(500).json({ success: false, error: 'Something went wrong' });
  }
};

export const can = (perm: Permission) => (req: Request, res: Response, next: NextFunction) => {
  if (!req.manage || !CAN[req.manage.actor].includes(perm)) {
    res.status(403).json({ success: false, error: perm === 'staff' ? 'Only the owner can manage staff logins' : 'Your login cannot do this. Ask the owner.', code: 'NO_PERMISSION' });
    return;
  }
  next();
};
export const permissionsOf = (actor: Actor) => CAN[actor];

/* "1,234.50" or 1234.5 rupees -> paise. null when it isn't a usable amount. */
export const toPaise = (v: unknown, { min = 1, max = MAX_PAISE, allowNegative = false } = {}) => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[,₹\s]/g, ''));
  if (!Number.isFinite(n)) return null;
  const p = Math.round(n * 100);
  const abs = Math.abs(p);
  if ((!allowNegative && p < 0) || abs < min || abs > max) return null;
  return p;
};

/* "2026-12" -> [start, end) in India time */
export const monthRange = (m: unknown) => {
  const s = String(m ?? '');
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(s);
  const now = new Date(Date.now() + 5.5 * 3600e3);
  const y = match ? Number(match[1]) : now.getUTCFullYear();
  const mo = match ? Number(match[2]) - 1 : now.getUTCMonth();
  const start = new Date(Date.UTC(y, mo, 1) - 5.5 * 3600e3);
  const end = new Date(Date.UTC(y, mo + 1, 1) - 5.5 * 3600e3);
  return { month: `${y}-${String(mo + 1).padStart(2, '0')}`, start, end };
};
export const currentMonth = () => monthRange(null).month;

/* ── Ledger ── */
type EntryInput = {
  ownerId: string; fleetDriverId: string; kind: string; amountPaise: number; note?: string | null; createdById: string;
  period?: string | null; tripId?: string | null; expenseId?: string | null; dedupeKey?: string | null;
};
/* Adds a row; a row with the same dedupeKey (same salary month, trip or bill) is never added twice */
export const postEntry = async (tx: Tx, e: EntryInput) => {
  if (!e.amountPaise) return null;
  if (e.dedupeKey) {
    const dup = await tx.ledgerEntry.findUnique({ where: { dedupeKey: e.dedupeKey } });
    if (dup) return null;
  }
  return tx.ledgerEntry.create({ data: { ...e, note: e.note ?? null } });
};

export const balanceOf = async (fleetDriverId: string, db: Tx | typeof prisma = prisma) =>
  (await db.ledgerEntry.aggregate({ where: { fleetDriverId }, _sum: { amountPaise: true } }))._sum.amountPaise ?? 0;

/* Pay owed for a finished trip under the driver's terms (monthly drivers are paid by the salary run) */
export const tripPayFor = (fd: { payType: string; payPaise: number }, trip: { startDate: Date; endDate: Date | null; driverPayPaise: number | null }) => {
  if (trip.driverPayPaise != null) return { kind: 'TRIP_PAY', paise: trip.driverPayPaise };
  if (fd.payType === 'PER_TRIP') return { kind: 'TRIP_PAY', paise: fd.payPaise };
  if (fd.payType === 'PER_DAY') {
    const days = Math.max(1, Math.ceil(((trip.endDate ?? new Date()).getTime() - trip.startDate.getTime()) / 864e5));
    return { kind: 'DAY_PAY', paise: fd.payPaise * days, days };
  }
  return null;
};

/* Salary for one month: the full salary, or the share of days worked when the driver joined or left that month.
   Days are counted in India time; the joining day and the leaving day both count. */
const IST = 5.5 * 3600e3;
const istDay = (d: Date) => Math.floor((d.getTime() + IST) / 864e5);
export const salaryFor = (fd: { payPaise: number; joinedOn: Date; leftOn: Date | null }, start: Date, end: Date) => {
  const first = istDay(start), last = istDay(end) - 1; // end is the first moment of the next month
  const daysInMonth = last - first + 1;
  const from = Math.max(first, istDay(fd.joinedOn));
  const to = Math.min(last, fd.leftOn ? istDay(fd.leftOn) : last);
  const days = Math.max(0, to - from + 1);
  if (!days) return { days: 0, daysInMonth, paise: 0 };
  return { days, daysInMonth, paise: days === daysInMonth ? fd.payPaise : Math.round((fd.payPaise * days) / daysInMonth) };
};

/* Pay rows for a trip that just finished */
export const payForTrip = async (tx: Tx, tripId: string, createdById: string) => {
  const trip = await tx.trip.findUnique({ where: { id: tripId }, include: { fleetDriver: true } });
  if (!trip?.fleetDriver || trip.status !== 'COMPLETED') return null;
  const pay = tripPayFor(trip.fleetDriver, trip);
  if (!pay || pay.paise <= 0) return null;
  const route = [trip.fromLocation, trip.toLocation].filter(Boolean).join(' → ');
  return postEntry(tx, {
    ownerId: trip.ownerId, fleetDriverId: trip.fleetDriver.id, kind: pay.kind, amountPaise: pay.paise, createdById,
    tripId: trip.id, dedupeKey: `TRIP:${trip.id}`,
    note: pay.kind === 'DAY_PAY' ? `${route} · ${(pay as { days: number }).days} day(s)` : route,
  });
};

/* ── App bookings feed the books ── */
const PAY_FROM_BOOKING: Record<string, (typeof PAY_TYPES)[number]> = { PER_TRIP: 'PER_TRIP', PER_DAY: 'PER_DAY', PER_MONTH: 'MONTHLY' };

/* When a driver is engaged through the app, they join the owner's driver list with the booking's pay.
   Terms the owner already set are kept. */
export const linkBookedDriver = async (bookingId: string) => {
  const b = await prisma.booking.findUnique({ where: { id: bookingId }, include: { driver: true } });
  if (!b) return null;
  const existing = await prisma.fleetDriver.findFirst({ where: { ownerId: b.ownerId, OR: [{ driverId: b.driverId }, { phone: b.driver.mobileNumber }] } });
  if (existing) {
    if (!existing.driverId || !existing.isActive) {
      return prisma.fleetDriver.update({ where: { id: existing.id }, data: { driverId: b.driverId, isActive: true, leftOn: null } });
    }
    return existing;
  }
  return prisma.fleetDriver.create({
    data: {
      ownerId: b.ownerId, driverId: b.driverId, name: b.driver.fullName, phone: b.driver.mobileNumber, source: 'APP',
      payType: PAY_FROM_BOOKING[b.payType ?? 'PER_TRIP'] ?? 'PER_TRIP', payPaise: (b.payAmount ?? 0) * 100,
    },
  });
};

/* Trip started in the app: a trip row on the owner's books */
export const startTripFromBooking = async (bookingId: string) => {
  const fd = await linkBookedDriver(bookingId);
  const b = await prisma.booking.findUnique({ where: { id: bookingId } });
  if (!b || !fd) return null;
  return prisma.trip.upsert({
    where: { bookingId },
    update: {},
    create: {
      ownerId: b.ownerId, bookingId, vehicleId: b.vehicleId, fleetDriverId: fd.id, fromLocation: b.pickupLocation,
      toLocation: b.dropLocation, startDate: b.startedAt ?? new Date(),
      // The booking's own pay wins for this trip; monthly bookings are paid by the salary run
      driverPayPaise: b.payAmount != null && b.payType !== 'PER_MONTH' && b.payType !== 'PER_DAY' ? b.payAmount * 100 : null,
    },
  });
};

/* Trip ended in the app: close the trip row and add the driver's pay to the ledger */
export const finishTripFromBooking = async (bookingId: string, byUserId: string) => {
  const trip = await prisma.trip.findUnique({ where: { bookingId } });
  if (!trip || trip.status !== 'ONGOING') return null;
  return prisma.$transaction(async (tx) => {
    await tx.trip.update({ where: { id: trip.id }, data: { status: 'COMPLETED', endDate: new Date() } });
    return payForTrip(tx, trip.id, byUserId);
  });
};

/* ── Bills: checks for copied slips and fuel theft ── */
const uploadsDir = () => path.resolve(process.cwd(), config.uploadDir);
const CLOUDINARY_PREFIX = process.env.CLOUDINARY_CLOUD_NAME ? `https://res.cloudinary.com/${process.env.CLOUDINARY_CLOUD_NAME}/` : null;
const MAX_HASH_BYTES = 15 * 1024 * 1024;

/* sha256 of the slip photo, so the same photo sent twice is caught. Files on our server are read from disk;
   Cloudinary photos (our own account only) are downloaded. null when the file can't be read. */
export const fileHash = async (slipUrl: string | null): Promise<string | null> => {
  if (!slipUrl) return null;
  const m = /^\/uploads\/([A-Za-z0-9._-]+)$/.exec(slipUrl);
  if (m) {
    try {
      return crypto.createHash('sha256').update(await fs.promises.readFile(path.join(uploadsDir(), m[1]))).digest('hex');
    } catch {
      return null;
    }
  }
  if (!CLOUDINARY_PREFIX || !slipUrl.startsWith(CLOUDINARY_PREFIX) || /[\s]/.test(slipUrl)) return null;
  try {
    const r = await fetch(slipUrl, { signal: AbortSignal.timeout(10_000), redirect: 'error' });
    if (!r.ok || !r.body) return null;
    if (Number(r.headers.get('content-length') ?? 0) > MAX_HASH_BYTES) return null;
    const h = crypto.createHash('sha256');
    let size = 0;
    for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > MAX_HASH_BYTES) return null;
      h.update(chunk);
    }
    return h.digest('hex');
  } catch {
    return null;
  }
};

export const normBill = (v: string | null) => (v ? v.toUpperCase().replace(/[^A-Z0-9]/g, '') || null : null);

/* A full tank this far below the vehicle's usual average gets the LOW_MILEAGE flag */
export const LOW_MILEAGE_RATIO = 0.75;
export const MIN_SAMPLES = 3;

type BillCheck = { ownerId: string; vehicleId: string | null; category: string; billNumber: string | null; slipHash: string | null; litres: number | null; odometerKm: number | null; excludeId?: string };
export const checkBill = async (b: BillCheck) => {
  const flags: string[] = [];
  let kmpl: number | null = null;
  const live = { notIn: ['REJECTED', 'REVERSED'] };
  if (b.billNumber) {
    const same = await prisma.expense.findFirst({ where: { ownerId: b.ownerId, billNumber: b.billNumber, status: live, ...(b.excludeId ? { id: { not: b.excludeId } } : {}) }, select: { id: true } });
    if (same) flags.push('DUPLICATE_BILL');
  }
  if (b.slipHash) {
    const same = await prisma.expense.findFirst({ where: { slipHash: b.slipHash, status: live, ...(b.excludeId ? { id: { not: b.excludeId } } : {}) }, select: { id: true } });
    if (same) flags.push('DUPLICATE_PHOTO');
  }
  if (b.vehicleId && b.odometerKm != null) {
    const v = await prisma.fleetVehicle.findUnique({ where: { id: b.vehicleId }, select: { currentKm: true, avgKmpl: true, kmplSamples: true } });
    if (v?.currentKm != null && b.odometerKm < v.currentKm) flags.push('ODOMETER_BACK');
    if (b.category === 'FUEL' && b.litres && b.litres > 0) {
      const prev = await prisma.expense.findFirst({
        where: { vehicleId: b.vehicleId, category: 'FUEL', odometerKm: { lt: b.odometerKm }, status: live, ...(b.excludeId ? { id: { not: b.excludeId } } : {}) },
        orderBy: { odometerKm: 'desc' }, select: { odometerKm: true },
      });
      if (prev?.odometerKm != null) {
        kmpl = Math.round(((b.odometerKm - prev.odometerKm) / b.litres) * 100) / 100;
        if (v?.avgKmpl && v.kmplSamples >= MIN_SAMPLES && kmpl < v.avgKmpl * LOW_MILEAGE_RATIO) flags.push('LOW_MILEAGE');
      }
    }
  }
  return { flags, kmpl };
};

/* An accepted bill moves the vehicle's km reading and fuel average forward */
export const applyBillToVehicle = async (tx: Tx, e: { id: string; vehicleId: string | null; odometerKm: number | null; kmpl: number | null; flags: string[] }, byUserId: string) => {
  if (!e.vehicleId || e.odometerKm == null) return;
  const v = await tx.fleetVehicle.findUnique({ where: { id: e.vehicleId } });
  if (!v) return;
  const data: Prisma.FleetVehicleUpdateInput = {};
  if (v.currentKm == null || e.odometerKm > v.currentKm) data.currentKm = e.odometerKm;
  // Readings that are flagged or out of any truck's range don't move the average
  if (e.kmpl != null && e.kmpl >= 0.5 && e.kmpl <= 40 && !e.flags.includes('LOW_MILEAGE') && !e.flags.includes('ODOMETER_BACK')) {
    data.avgKmpl = Math.round((((v.avgKmpl ?? 0) * v.kmplSamples + e.kmpl) / (v.kmplSamples + 1)) * 100) / 100;
    data.kmplSamples = v.kmplSamples + 1;
  }
  if (Object.keys(data).length) await tx.fleetVehicle.update({ where: { id: v.id }, data });
  await tx.vehicleOdometer.create({ data: { vehicleId: v.id, km: e.odometerKm, source: 'FUEL', refId: e.id, recordedById: byUserId } });
};

/* ── Vehicle paper reminders (run with the background jobs) ── */
const PAPER_LABEL: Record<string, string> = { INSURANCE: 'Insurance', PERMIT: 'Permit', FITNESS: 'Fitness certificate', PUC: 'PUC', ROAD_TAX: 'Road tax', RC: 'RC' };
export const paperLabel = (t: string) => PAPER_LABEL[t] ?? t;
const fmt = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

/* One alert at 15 days, one at 3 days and one on expiry, per paper and expiry date */
export const paperReminders = async (now = new Date()) => {
  const soon = await prisma.fleetVehicleDocument.findMany({
    where: { expiryDate: { lte: new Date(now.getTime() + 15 * 864e5), gt: new Date(now.getTime() - 7 * 864e5) } },
    include: { vehicle: { select: { ownerId: true, registrationNumber: true } } },
  });
  let sent = 0;
  for (const d of soon) {
    const days = Math.ceil((d.expiryDate.getTime() - now.getTime()) / 864e5);
    const step = days <= 0 ? 0 : days <= 3 ? 3 : 15;
    if (d.remindedDays != null && d.remindedDays <= step) continue;
    const { count } = await prisma.fleetVehicleDocument.updateMany({
      where: { id: d.id, OR: [{ remindedDays: null }, { remindedDays: { gt: step } }] }, data: { remindedDays: step },
    });
    if (!count) continue;
    const what = `${paperLabel(d.docType)} of ${d.vehicle.registrationNumber}`;
    await notify(
      { fleetOwnerId: d.vehicle.ownerId },
      step === 0 ? `${what} has expired` : `${what} expires soon`,
      step === 0 ? `It expired on ${fmt(d.expiryDate)}. Renew it before the vehicle goes on the road.` : `It expires on ${fmt(d.expiryDate)} (${days} day${days === 1 ? '' : 's'} left).`,
      'VEHICLE', `/fleet/manage/vehicles/${d.vehicleId}`,
    );
    sent++;
  }
  return sent;
};
