/* Owner management (v0.0.5), mounted at /api/manage for owners and their staff (req.manage, see lib/manage.ts),
   plus the driver's side (bills and "my account") under /api/drivers. */
import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ENGAGED_STATUSES, cleanPhone, getDriverByUser, isOwnFileUrl, isPhone, normalizeFileUrl, notify, str } from '../lib/access';
import {
  EXPENSE_CATEGORIES, ENTRY_KINDS_MANUAL, PAPER_TYPES, PAY_TYPES, STAFF_ROLES, applyBillToVehicle, balanceOf, checkBill,
  fileHash, linkBookedDriver, monthRange, normBill, payForTrip, paperLabel, permissionsOf, postEntry, salaryFor, toPaise,
} from '../lib/manage';
import { statementLink, STATEMENT_LINK_DAYS } from '../lib/statement';

const fail = (res: Response, status: number, error: string, code?: string) => { res.status(status).json({ success: false, error, ...(code ? { code } : {}) }); };
const rupees = (p: number) => `₹${(p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const one = <T extends readonly string[]>(list: T, v: unknown): T[number] | null => (list.includes(String(v)) ? (String(v) as T[number]) : null);
const intOrNull = (v: unknown, max = 9_999_999) => {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= max ? n : NaN;
};
const dateOrNull = (v: unknown) => {
  if (!v) return null;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? undefined : d;
};
/* A work date (joining or leaving): not more than 2 years back, not after tomorrow */
const workDate = (v: unknown) => {
  const d = dateOrNull(v);
  if (!d) return d;
  if (d.getTime() > Date.now() + 864e5 || d.getTime() < Date.now() - 2 * 365 * 864e5) return undefined;
  return d;
};
const floatOrNull = (v: unknown, max: number) => {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n <= max ? Math.round(n * 100) / 100 : NaN;
};
const LABEL: Record<string, string> = { FUEL: 'Fuel', TOLL: 'Toll', REPAIR: 'Repair', FOOD: 'Food / bata', LOADING: 'Loading', CHALLAN: 'Challan', PARKING: 'Parking', OTHER: 'Other' };
const PAY_KINDS = ['TRIP_PAY', 'DAY_PAY', 'SALARY'];
const OUT_KINDS = ['ADVANCE', 'PAYMENT'];

const expenseInclude = {
  fleetDriver: { select: { id: true, name: true, phone: true } },
  vehicle: { select: { id: true, registrationNumber: true, vehicleType: true, avgKmpl: true } },
  trip: { select: { id: true, fromLocation: true, toLocation: true } },
} satisfies Prisma.ExpenseInclude;

/* Balance per driver for many drivers at once */
const balances = async (ownerId: string) => {
  const rows = await prisma.ledgerEntry.groupBy({ by: ['fleetDriverId'], where: { ownerId }, _sum: { amountPaise: true } });
  return new Map(rows.map((r) => [r.fleetDriverId, r._sum.amountPaise ?? 0]));
};

/* One bill, from the driver or the owner's side. Returns the bill or sends the error. */
type BillInput = {
  ownerId: string; fleetDriverId: string | null; vehicleId: string | null; tripId: string | null; bookingId: string | null;
  submittedById: string; submittedBy: 'DRIVER' | 'OWNER' | 'STAFF'; autoAccept: boolean;
};
const readBill = (body: Record<string, unknown> | undefined, requireSlip: boolean) => {
  const b = body ?? {};
  const category = one(EXPENSE_CATEGORIES, b.category);
  if (!category) return { error: 'Choose what the bill is for' };
  const amountPaise = toPaise(b.amount, { min: 100 });
  if (amountPaise == null) return { error: 'Enter the bill amount (₹1 to ₹10,00,000)' };
  const litres = floatOrNull(b.litres, 2000);
  if (Number.isNaN(litres)) return { error: 'Enter the litres as a number' };
  if (category === 'FUEL' && litres == null) return { error: 'Enter how many litres were filled' };
  const odometerKm = intOrNull(b.odometerKm);
  if (Number.isNaN(odometerKm)) return { error: 'Enter the km reading as a whole number' };
  const slipUrl = b.slipUrl ? (isOwnFileUrl(b.slipUrl) ? normalizeFileUrl(b.slipUrl as string) : '') : null;
  if (slipUrl === '') return { error: 'Upload the bill photo again' };
  if (requireSlip && !slipUrl) return { error: 'Take a photo of the bill' };
  const spentAt = dateOrNull(b.spentAt) ?? new Date();
  if (spentAt === undefined || spentAt.getTime() > Date.now() + 3600e3 || spentAt.getTime() < Date.now() - 90 * 864e5) return { error: 'The bill date must be within the last 90 days' };
  const lat = Number(b.latitude), lng = Number(b.longitude);
  const hasPos = b.latitude != null && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  return {
    data: {
      category, amountPaise, litres: category === 'FUEL' ? litres : null, odometerKm, slipUrl,
      billNumber: normBill(str(b.billNumber, 40) || null), vendor: str(b.vendor, 80) || null, note: str(b.note, 300) || null,
      spentAt, paidBy: b.paidBy === 'OWNER' ? 'OWNER' : 'DRIVER', latitude: hasPos ? lat : null, longitude: hasPos ? lng : null,
    },
  };
};

const createBill = async (input: BillInput, data: NonNullable<ReturnType<typeof readBill>['data']>) => {
  const slipHash = await fileHash(data.slipUrl);
  const { flags, kmpl } = await checkBill({ ownerId: input.ownerId, vehicleId: input.vehicleId, category: data.category, billNumber: data.billNumber, slipHash, litres: data.litres, odometerKm: data.odometerKm });
  return prisma.$transaction(async (tx) => {
    const e = await tx.expense.create({
      data: {
        ownerId: input.ownerId, fleetDriverId: input.fleetDriverId, vehicleId: input.vehicleId, tripId: input.tripId, bookingId: input.bookingId,
        ...data, slipHash, flags, kmpl, submittedById: input.submittedById, submittedBy: input.submittedBy,
        // A bill the owner's side writes in is accepted at once
        ...(input.autoAccept ? { status: 'ACCEPTED', reviewedById: input.submittedById, reviewedAt: new Date() } : {}),
      },
    });
    if (input.autoAccept) await acceptEffects(tx, e, input.submittedById);
    return e;
  });
};

/* What accepting a bill does: the vehicle's km and fuel average move, and a bill the driver paid is owed back */
const acceptEffects = async (tx: Prisma.TransactionClient, e: Prisma.ExpenseGetPayload<object>, byUserId: string) => {
  await applyBillToVehicle(tx, e, byUserId);
  if (e.paidBy === 'DRIVER' && e.fleetDriverId) {
    await postEntry(tx, {
      ownerId: e.ownerId, fleetDriverId: e.fleetDriverId, kind: 'EXPENSE', amountPaise: e.amountPaise, createdById: byUserId,
      expenseId: e.id, tripId: e.tripId, dedupeKey: `EXPENSE:${e.id}`, note: `${LABEL[e.category] ?? e.category}${e.vendor ? ` · ${e.vendor}` : ''}${e.billNumber ? ` · bill ${e.billNumber}` : ''}`,
    });
  }
};

/* ── Monthly numbers ── */
const buildSummary = async (ownerId: string, monthArg: unknown) => {
  const { month, start, end } = monthRange(monthArg);
  const inMonth = { gte: start, lt: end };
  const [vehicles, expenses, trips, payRows, outRows, billRows, drivers, pending, odo, bal] = await Promise.all([
    prisma.fleetVehicle.findMany({ where: { ownerId }, select: { id: true, registrationNumber: true, vehicleType: true, avgKmpl: true }, orderBy: { createdAt: 'asc' } }),
    prisma.expense.findMany({ where: { ownerId, status: 'ACCEPTED', spentAt: inMonth }, select: { vehicleId: true, category: true, amountPaise: true, litres: true, flags: true } }),
    prisma.trip.findMany({ where: { ownerId, status: { not: 'CANCELLED' }, startDate: inMonth }, select: { vehicleId: true, startKm: true, endKm: true, freightPaise: true, status: true } }),
    prisma.ledgerEntry.findMany({ where: { ownerId, kind: { in: PAY_KINDS }, createdAt: inMonth, reversedBy: null }, select: { fleetDriverId: true, amountPaise: true, tripId: true } }),
    prisma.ledgerEntry.findMany({ where: { ownerId, kind: { in: OUT_KINDS }, createdAt: inMonth, reversedBy: null }, select: { fleetDriverId: true, amountPaise: true } }),
    prisma.ledgerEntry.findMany({ where: { ownerId, kind: 'EXPENSE', createdAt: inMonth, reversedBy: null }, select: { fleetDriverId: true, amountPaise: true } }),
    prisma.fleetDriver.findMany({ where: { ownerId }, select: { id: true, name: true, payType: true, payPaise: true, isActive: true } }),
    prisma.expense.aggregate({ where: { ownerId, status: 'PENDING' }, _count: { _all: true }, _sum: { amountPaise: true } }),
    prisma.vehicleOdometer.groupBy({ by: ['vehicleId'], where: { vehicle: { ownerId }, recordedAt: inMonth }, _min: { km: true }, _max: { km: true } }),
    balances(ownerId),
  ]);
  const tripVehicle = new Map((await prisma.trip.findMany({ where: { id: { in: payRows.map((p) => p.tripId).filter((x): x is string => !!x) } }, select: { id: true, vehicleId: true } })).map((t) => [t.id, t.vehicleId]));
  const odoSpan = new Map(odo.map((o) => [o.vehicleId, (o._max.km ?? 0) - (o._min.km ?? 0)]));

  const byCategory: Record<string, number> = {};
  const perVehicle = vehicles.map((v) => {
    const ex = expenses.filter((e) => e.vehicleId === v.id);
    const tr = trips.filter((t) => t.vehicleId === v.id);
    const cost = (cat: string) => ex.filter((e) => e.category === cat).reduce((s, e) => s + e.amountPaise, 0);
    const litres = Math.round(ex.reduce((s, e) => s + (e.litres ?? 0), 0) * 100) / 100;
    const tripKm = tr.reduce((s, t) => s + (t.endKm != null && t.startKm != null && t.endKm > t.startKm ? t.endKm - t.startKm : 0), 0);
    const km = Math.max(tripKm, odoSpan.get(v.id) ?? 0);
    const spent = ex.reduce((s, e) => s + e.amountPaise, 0);
    const freight = tr.reduce((s, t) => s + (t.freightPaise ?? 0), 0);
    const driverPay = payRows.filter((p) => p.tripId && tripVehicle.get(p.tripId) === v.id).reduce((s, p) => s + p.amountPaise, 0);
    return {
      id: v.id, registrationNumber: v.registrationNumber, vehicleType: v.vehicleType, trips: tr.length, km, litres,
      kmpl: km && litres ? Math.round((km / litres) * 100) / 100 : null, avgKmpl: v.avgKmpl,
      fuel: cost('FUEL'), toll: cost('TOLL'), repair: cost('REPAIR'), other: spent - cost('FUEL') - cost('TOLL') - cost('REPAIR'),
      spent, freight, driverPay, profit: freight - spent - driverPay, flagged: ex.filter((e) => e.flags.length).length,
    };
  });
  for (const e of expenses) byCategory[e.category] = (byCategory[e.category] ?? 0) + e.amountPaise;

  const sum = (rows: { amountPaise: number }[]) => rows.reduce((s, r) => s + r.amountPaise, 0);
  const perDriver = drivers.map((d) => ({
    id: d.id, name: d.name, payType: d.payType, payPaise: d.payPaise, isActive: d.isActive,
    earned: sum(payRows.filter((p) => p.fleetDriverId === d.id)),
    bills: sum(billRows.filter((p) => p.fleetDriverId === d.id)),
    paid: -sum(outRows.filter((p) => p.fleetDriverId === d.id)),
    balance: bal.get(d.id) ?? 0,
  })).filter((d) => d.isActive || d.earned || d.paid || d.bills || d.balance);

  const spent = sum(expenses);
  const freight = trips.reduce((s, t) => s + (t.freightPaise ?? 0), 0);
  const driverPay = sum(payRows);
  return {
    month,
    totals: {
      spent, freight, driverPay, profit: freight - spent - driverPay, trips: trips.length,
      litres: Math.round(expenses.reduce((s, e) => s + (e.litres ?? 0), 0) * 100) / 100,
      paidToDrivers: -sum(outRows), pendingBills: pending._count._all, pendingPaise: pending._sum.amountPaise ?? 0,
      flagged: expenses.filter((e) => e.flags.length).length,
    },
    byCategory, vehicles: perVehicle, drivers: perDriver,
  };
};

export class ManageController {
  /* GET /manage/me: who is signed in and what they may do */
  me = async (req: Request, res: Response) => {
    const m = req.manage!;
    const owner = await prisma.fleetOwner.findUnique({ where: { id: m.ownerId }, select: { firstName: true, lastName: true, companyName: true } });
    res.json({ success: true, data: { actor: m.actor, name: m.name, permissions: permissionsOf(m.actor), business: owner?.companyName || `${owner?.firstName ?? ''} ${owner?.lastName ?? ''}`.trim() } });
  };

  /* GET /manage/overview: the numbers for the home tiles */
  overview = async (req: Request, res: Response) => {
    try {
      const ownerId = req.manage!.ownerId;
      const { start, end, month } = monthRange(null);
      const [pending, flagged, bal, spent, trips, papers, vehicles, drivers] = await Promise.all([
        prisma.expense.aggregate({ where: { ownerId, status: 'PENDING' }, _count: { _all: true }, _sum: { amountPaise: true } }),
        prisma.expense.count({ where: { ownerId, status: 'PENDING', NOT: { flags: { isEmpty: true } } } }),
        balances(ownerId),
        prisma.expense.aggregate({ where: { ownerId, status: 'ACCEPTED', spentAt: { gte: start, lt: end } }, _sum: { amountPaise: true, litres: true } }),
        prisma.trip.count({ where: { ownerId, status: { not: 'CANCELLED' }, startDate: { gte: start, lt: end } } }),
        prisma.fleetVehicleDocument.findMany({
          where: { vehicle: { ownerId }, expiryDate: { lte: new Date(Date.now() + 15 * 864e5) } }, orderBy: { expiryDate: 'asc' }, take: 6,
          select: { id: true, docType: true, expiryDate: true, vehicleId: true, vehicle: { select: { registrationNumber: true } } },
        }),
        prisma.fleetVehicle.findMany({ where: { ownerId }, select: { id: true, registrationNumber: true, currentKm: true, serviceDueKm: true } }),
        prisma.fleetDriver.count({ where: { ownerId, isActive: true } }),
      ]);
      const values = [...bal.values()];
      res.json({
        success: true,
        data: {
          month,
          pendingBills: pending._count._all, pendingPaise: pending._sum.amountPaise ?? 0, flaggedBills: flagged,
          owedPaise: values.filter((v) => v > 0).reduce((s, v) => s + v, 0),
          advancePaise: -values.filter((v) => v < 0).reduce((s, v) => s + v, 0),
          monthSpentPaise: spent._sum.amountPaise ?? 0, monthLitres: spent._sum.litres ?? 0, monthTrips: trips, drivers,
          papers: papers.map((p) => ({ id: p.id, docType: p.docType, expiryDate: p.expiryDate, vehicleId: p.vehicleId, registrationNumber: p.vehicle.registrationNumber })),
          serviceDue: vehicles.filter((v) => v.serviceDueKm != null && v.currentKm != null && v.currentKm >= v.serviceDueKm - 500).map((v) => ({ id: v.id, registrationNumber: v.registrationNumber, currentKm: v.currentKm, serviceDueKm: v.serviceDueKm })),
        },
      });
    } catch (e) { console.error(e); fail(res, 500, 'Could not load the numbers'); }
  };

  /* GET /manage/summary?month=YYYY-MM */
  summary = async (req: Request, res: Response) => {
    try { res.json({ success: true, data: await buildSummary(req.manage!.ownerId, req.query.month) }); }
    catch (e) { console.error(e); fail(res, 500, 'Could not load the month'); }
  };

  /* GET /manage/summary.csv?month=YYYY-MM: opens in Excel */
  summaryCsv = async (req: Request, res: Response) => {
    try {
      const s = await buildSummary(req.manage!.ownerId, req.query.month);
      const r = (p: number) => (p / 100).toFixed(2);
      const q = (v: unknown) => { const t = String(v ?? ''); return /[",\n]/.test(t) || /^[=+\-@]/.test(t) ? `"${t.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : t; };
      const lines = [
        [`RajWorthman month summary`, s.month].join(','),
        '',
        ['Vehicle', 'Type', 'Trips', 'Km', 'Litres', 'Km per litre', 'Fuel', 'Toll', 'Repair', 'Other bills', 'Total bills', 'Freight', 'Driver pay', 'Profit'].join(','),
        ...s.vehicles.map((v) => [q(v.registrationNumber), q(v.vehicleType), v.trips, v.km, v.litres, v.kmpl ?? '', r(v.fuel), r(v.toll), r(v.repair), r(v.other), r(v.spent), r(v.freight), r(v.driverPay), r(v.profit)].join(',')),
        ['All vehicles', '', s.totals.trips, '', s.totals.litres, '', '', '', '', '', r(s.totals.spent), r(s.totals.freight), r(s.totals.driverPay), r(s.totals.profit)].join(','),
        '',
        ['Driver', 'Pay terms', 'Earned this month', 'Bills paid back', 'Given this month', 'Balance (+ owner owes driver)'].join(','),
        ...s.drivers.map((d) => [q(d.name), q(`${d.payType} ${r(d.payPaise)}`), r(d.earned), r(d.bills), r(d.paid), r(d.balance)].join(',')),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="rajworthman-${s.month}.csv"`);
      res.send('\uFEFF' + lines.join('\r\n'));
    } catch (e) { console.error(e); fail(res, 500, 'Could not make the file'); }
  };

  /* ── Drivers on the owner's books ── */
  drivers = async (req: Request, res: Response) => {
    const ownerId = req.manage!.ownerId;
    const [rows, bal, pending] = await Promise.all([
      prisma.fleetDriver.findMany({ where: { ownerId }, orderBy: [{ isActive: 'desc' }, { name: 'asc' }], include: { driver: { select: { profilePhotoUrl: true, ratingAvg: true, verificationStatus: true } } } }),
      balances(ownerId),
      prisma.expense.groupBy({ by: ['fleetDriverId'], where: { ownerId, status: 'PENDING' }, _count: { _all: true } }),
    ]);
    const waiting = new Map(pending.map((p) => [p.fleetDriverId, p._count._all]));
    res.json({
      success: true,
      data: rows.map((d) => ({
        id: d.id, name: d.name, phone: d.phone, payType: d.payType, payPaise: d.payPaise, isActive: d.isActive, source: d.source, notes: d.notes,
        onApp: !!d.driverId, photoUrl: d.driver?.profilePhotoUrl ?? null, ratingAvg: d.driver?.ratingAvg ?? null,
        balance: bal.get(d.id) ?? 0, pendingBills: waiting.get(d.id) ?? 0,
      })),
    });
  };

  readTerms = (body: Record<string, unknown> | undefined) => {
    const payType = one(PAY_TYPES, body?.payType);
    if (!payType) return { error: 'Choose how this driver is paid' };
    const payPaise = toPaise(body?.pay ?? 0, { min: 0 });
    if (payPaise == null) return { error: 'Enter the pay amount' };
    return { payType, payPaise };
  };

  addDriver = async (req: Request, res: Response) => {
    try {
      const ownerId = req.manage!.ownerId;
      const name = str(req.body?.name, 80);
      const phone = cleanPhone(req.body?.phone);
      if (name.length < 2) return fail(res, 400, 'Enter the driver name');
      if (!isPhone(phone)) return fail(res, 400, 'Enter a valid 10-digit mobile number');
      const terms = this.readTerms(req.body);
      if ('error' in terms) return fail(res, 400, terms.error!);
      if (await prisma.fleetDriver.findFirst({ where: { ownerId, phone } })) return fail(res, 409, 'This driver is already on your list');
      // A driver who has the app sees this account in their app too
      const onApp = await prisma.driver.findFirst({ where: { mobileNumber: phone }, select: { id: true } });
      const linked = onApp && !(await prisma.fleetDriver.findFirst({ where: { ownerId, driverId: onApp.id } })) ? onApp.id : null;
      const joinedOn = workDate(req.body?.joinedOn);
      if (joinedOn === undefined) return fail(res, 400, 'Check the joining date');
      const d = await prisma.fleetDriver.create({ data: { ownerId, name, phone, ...terms, driverId: linked, notes: str(req.body?.notes, 300) || null, source: 'MANUAL', ...(joinedOn ? { joinedOn } : {}) } });
      res.status(201).json({ success: true, data: d });
    } catch (e) { console.error(e); fail(res, 500, 'Could not add the driver'); }
  };

  updateDriver = async (req: Request, res: Response) => {
    try {
      const d = await prisma.fleetDriver.findFirst({ where: { id: String(req.params.id), ownerId: req.manage!.ownerId } });
      if (!d) return fail(res, 404, 'Driver not found');
      const data: Prisma.FleetDriverUpdateInput = {};
      if (req.body?.payType !== undefined || req.body?.pay !== undefined) {
        const terms = this.readTerms({ payType: req.body?.payType ?? d.payType, pay: req.body?.pay ?? d.payPaise / 100 });
        if ('error' in terms) return fail(res, 400, terms.error!);
        Object.assign(data, terms);
      }
      if (req.body?.name !== undefined) { const n = str(req.body.name, 80); if (n.length < 2) return fail(res, 400, 'Enter the driver name'); data.name = n; }
      if (req.body?.notes !== undefined) data.notes = str(req.body.notes, 300) || null;
      // Stopping work sets the leaving day (today unless given); working again clears it
      let joinedOn = d.joinedOn, leftOn = d.leftOn;
      if (req.body?.joinedOn !== undefined) {
        const j = workDate(req.body.joinedOn);
        if (!j) return fail(res, 400, 'Check the joining date');
        joinedOn = j; data.joinedOn = j;
      }
      if (typeof req.body?.isActive === 'boolean' && req.body.isActive !== d.isActive) {
        data.isActive = req.body.isActive;
        leftOn = req.body.isActive ? null : new Date();
      }
      if (req.body?.leftOn !== undefined && !(data.isActive ?? d.isActive)) {
        const l = workDate(req.body.leftOn);
        if (!l) return fail(res, 400, 'Check the leaving date');
        leftOn = l;
      }
      if (leftOn && leftOn < joinedOn) return fail(res, 400, 'The leaving date is before the joining date');
      if (leftOn?.getTime() !== d.leftOn?.getTime()) data.leftOn = leftOn;
      const updated = await prisma.fleetDriver.update({ where: { id: d.id }, data });
      await prisma.auditLog.create({ data: { userId: req.manage!.userId, action: 'FLEET_DRIVER_UPDATED', entity: 'FleetDriver', entityId: d.id, metadata: { before: { payType: d.payType, payPaise: d.payPaise, isActive: d.isActive, joinedOn: d.joinedOn, leftOn: d.leftOn }, after: { payType: updated.payType, payPaise: updated.payPaise, isActive: updated.isActive, joinedOn: updated.joinedOn, leftOn: updated.leftOn } }, ipAddress: req.ip } });
      res.json({ success: true, data: updated });
    } catch (e) { console.error(e); fail(res, 500, 'Could not save'); }
  };

  /* GET /manage/drivers/:id: the driver's account */
  driver = async (req: Request, res: Response) => {
    const d = await prisma.fleetDriver.findFirst({ where: { id: String(req.params.id), ownerId: req.manage!.ownerId }, include: { driver: { select: { profilePhotoUrl: true, ratingAvg: true } } } });
    if (!d) return fail(res, 404, 'Driver not found');
    const [entries, bills, balance, trips] = await Promise.all([
      prisma.ledgerEntry.findMany({ where: { fleetDriverId: d.id }, orderBy: { createdAt: 'desc' }, take: 300, include: { reversedBy: { select: { id: true, createdAt: true, note: true } } } }),
      prisma.expense.findMany({ where: { fleetDriverId: d.id }, orderBy: { createdAt: 'desc' }, take: 50, include: expenseInclude }),
      balanceOf(d.id),
      prisma.trip.findMany({ where: { fleetDriverId: d.id }, orderBy: { startDate: 'desc' }, take: 20, include: { vehicle: { select: { registrationNumber: true } } } }),
    ]);
    res.json({ success: true, data: { ...d, onApp: !!d.driverId, balance, entries, bills, trips } });
  };

  /* POST /manage/drivers/:id/entries: advance, payment or adjustment */
  addEntry = async (req: Request, res: Response) => {
    try {
      const m = req.manage!;
      const d = await prisma.fleetDriver.findFirst({ where: { id: String(req.params.id), ownerId: m.ownerId } });
      if (!d) return fail(res, 404, 'Driver not found');
      const kind = one(ENTRY_KINDS_MANUAL, req.body?.kind);
      if (!kind) return fail(res, 400, 'Choose advance, payment or adjustment');
      const paise = toPaise(req.body?.amount);
      if (paise == null) return fail(res, 400, 'Enter the amount (₹0.01 to ₹10,00,000)');
      const note = str(req.body?.note, 200) || null;
      if (kind === 'ADJUSTMENT' && !note) return fail(res, 400, 'Say why you are adjusting');
      // Money given to the driver lowers what the owner owes; an adjustment goes the way chosen
      const amountPaise = kind === 'ADJUSTMENT' ? (req.body?.direction === 'DRIVER_OWES' ? -paise : paise) : -paise;
      const e = await prisma.$transaction((tx) => postEntry(tx, { ownerId: m.ownerId, fleetDriverId: d.id, kind, amountPaise, note, createdById: m.userId }));
      if (d.driverId) notify({ driverId: d.driverId }, kind === 'ADJUSTMENT' ? 'Your account was adjusted' : kind === 'ADVANCE' ? 'Advance given' : 'Payment received', `${rupees(Math.abs(amountPaise))}${note ? ` · ${note}` : ''}`, 'PAYMENT', '/driver/account');
      res.status(201).json({ success: true, data: { entry: e, balance: await balanceOf(d.id) } });
    } catch (e) { console.error(e); fail(res, 500, 'Could not save the entry'); }
  };

  /* POST /manage/entries/:id/reverse: undo a row by adding its opposite */
  reverseEntry = async (req: Request, res: Response) => {
    try {
      const m = req.manage!;
      const reason = str(req.body?.reason, 200);
      if (reason.length < 3) return fail(res, 400, 'Say why you are reversing this entry');
      const e = await prisma.ledgerEntry.findFirst({ where: { id: String(req.params.id), ownerId: m.ownerId }, include: { reversedBy: true, fleetDriver: true } });
      if (!e) return fail(res, 404, 'Entry not found');
      if (e.kind === 'REVERSAL') return fail(res, 409, 'A reversal cannot be reversed. Add a new entry instead.');
      if (e.reversedBy) return fail(res, 409, 'This entry is already reversed');
      const rev = await prisma.$transaction(async (tx) => {
        const r = await tx.ledgerEntry.create({ data: { ownerId: m.ownerId, fleetDriverId: e.fleetDriverId, kind: 'REVERSAL', amountPaise: -e.amountPaise, note: reason, reversalOfId: e.id, createdById: m.userId } });
        if (e.expenseId) await tx.expense.update({ where: { id: e.expenseId }, data: { status: 'REVERSED', rejectReason: reason } });
        return r;
      });
      if (e.fleetDriver.driverId) notify({ driverId: e.fleetDriver.driverId }, 'An entry was reversed', `${rupees(Math.abs(e.amountPaise))} · ${reason}`, 'PAYMENT', '/driver/account');
      res.json({ success: true, data: { entry: rev, balance: await balanceOf(e.fleetDriverId) } });
    } catch (e) {
      if ((e as { code?: string })?.code === 'P2002') return fail(res, 409, 'This entry is already reversed');
      console.error(e); fail(res, 500, 'Could not reverse the entry');
    }
  };

  /* POST /manage/salaries {month}: one salary row per monthly driver; running it again adds nothing twice.
     A driver who joined or left during the month gets the share of days worked. */
  runSalaries = async (req: Request, res: Response) => {
    try {
      const m = req.manage!;
      const { month, start, end } = monthRange(req.body?.month);
      if (start.getTime() > Date.now()) return fail(res, 400, 'This month has not started yet');
      const monthly = await prisma.fleetDriver.findMany({
        where: { ownerId: m.ownerId, payType: 'MONTHLY', payPaise: { gt: 0 }, joinedOn: { lt: end }, OR: [{ leftOn: null }, { leftOn: { gte: start } }] },
      });
      let created = 0, total = 0, partial = 0;
      for (const d of monthly) {
        const s = salaryFor(d, start, end);
        if (!s.paise) continue;
        const part = s.days < s.daysInMonth;
        const row = await prisma.$transaction((tx) => postEntry(tx, {
          ownerId: m.ownerId, fleetDriverId: d.id, kind: 'SALARY', amountPaise: s.paise, period: month,
          note: part ? `Salary ${month} · ${s.days} of ${s.daysInMonth} days` : `Salary ${month}`, createdById: m.userId, dedupeKey: `SALARY:${d.id}:${month}`,
        }));
        if (!row) continue;
        created++; total += s.paise; if (part) partial++;
        if (d.driverId) notify({ driverId: d.driverId }, 'Salary added', `Salary for ${month}${part ? ` (${s.days} of ${s.daysInMonth} days)` : ''}: ${rupees(s.paise)} is added to your account.`, 'PAYMENT', '/driver/account');
      }
      res.json({ success: true, data: { month, created, partial, skipped: monthly.length - created, totalPaise: total } });
    } catch (e) { console.error(e); fail(res, 500, 'Could not add salaries'); }
  };

  /* GET /manage/drivers/:id/statement?month=: a link to the driver's month statement (PDF), to open or share */
  statement = async (req: Request, res: Response) => {
    const d = await prisma.fleetDriver.findFirst({ where: { id: String(req.params.id), ownerId: req.manage!.ownerId }, select: { id: true } });
    if (!d) return fail(res, 404, 'Driver not found');
    const { month } = monthRange(req.query.month);
    res.json({ success: true, data: { url: statementLink(req, d.id, month), month, expiresInDays: STATEMENT_LINK_DAYS } });
  };

  /* ── Bills ── */
  bills = async (req: Request, res: Response) => {
    const ownerId = req.manage!.ownerId;
    const where: Prisma.ExpenseWhereInput = { ownerId };
    const status = String(req.query.status ?? '');
    if (['PENDING', 'ACCEPTED', 'REJECTED', 'REVERSED'].includes(status)) where.status = status;
    if (req.query.flagged === '1') where.NOT = { flags: { isEmpty: true } };
    if (req.query.driverId) where.fleetDriverId = String(req.query.driverId);
    if (req.query.vehicleId) where.vehicleId = String(req.query.vehicleId);
    if (req.query.month) { const r = monthRange(req.query.month); where.spentAt = { gte: r.start, lt: r.end }; }
    const page = Math.max(1, Number(req.query.page) || 1);
    const [rows, total] = await Promise.all([
      prisma.expense.findMany({ where, orderBy: status === 'PENDING' ? { createdAt: 'asc' } : { createdAt: 'desc' }, skip: (page - 1) * 40, take: 40, include: expenseInclude }),
      prisma.expense.count({ where }),
    ]);
    res.json({ success: true, data: rows, total, page, pages: Math.max(1, Math.ceil(total / 40)) });
  };

  /* POST /manage/bills: the owner or staff writes in a bill (accepted at once) */
  addBill = async (req: Request, res: Response) => {
    try {
      const m = req.manage!;
      const parsed = readBill(req.body, false);
      if ('error' in parsed) return fail(res, 400, parsed.error!);
      const vehicleId = req.body?.vehicleId ? (await prisma.fleetVehicle.findFirst({ where: { id: String(req.body.vehicleId), ownerId: m.ownerId }, select: { id: true } }))?.id : null;
      if (req.body?.vehicleId && !vehicleId) return fail(res, 400, 'Choose one of your vehicles');
      const fleetDriverId = req.body?.fleetDriverId ? (await prisma.fleetDriver.findFirst({ where: { id: String(req.body.fleetDriverId), ownerId: m.ownerId }, select: { id: true } }))?.id : null;
      if (req.body?.fleetDriverId && !fleetDriverId) return fail(res, 400, 'Choose one of your drivers');
      const tripId = req.body?.tripId ? (await prisma.trip.findFirst({ where: { id: String(req.body.tripId), ownerId: m.ownerId }, select: { id: true } }))?.id ?? null : null;
      // Without a driver there is nobody to pay back
      const data = { ...parsed.data!, paidBy: fleetDriverId ? parsed.data!.paidBy : 'OWNER' };
      const e = await createBill({ ownerId: m.ownerId, fleetDriverId: fleetDriverId ?? null, vehicleId: vehicleId ?? null, tripId, bookingId: null, submittedById: m.userId, submittedBy: m.actor === 'OWNER' ? 'OWNER' : 'STAFF', autoAccept: true }, data);
      res.status(201).json({ success: true, data: await prisma.expense.findUnique({ where: { id: e.id }, include: expenseInclude }) });
    } catch (e) { console.error(e); fail(res, 500, 'Could not save the bill'); }
  };

  /* PUT /manage/bills/:id {action: ACCEPT | REJECT, reason} */
  reviewBill = async (req: Request, res: Response) => {
    try {
      const m = req.manage!;
      const action = String(req.body?.action ?? '');
      const reason = str(req.body?.reason, 200);
      if (action !== 'ACCEPT' && action !== 'REJECT') return fail(res, 400, 'Unknown action');
      if (action === 'REJECT' && reason.length < 3) return fail(res, 400, 'Tell the driver why the bill is rejected');
      const e = await prisma.expense.findFirst({ where: { id: String(req.params.id), ownerId: m.ownerId }, include: { fleetDriver: true } });
      if (!e) return fail(res, 404, 'Bill not found');
      // Only one person decides: the update only goes through while the bill is still waiting
      const updated = await prisma.$transaction(async (tx) => {
        const { count } = await tx.expense.updateMany({
          where: { id: e.id, status: 'PENDING' },
          data: action === 'ACCEPT' ? { status: 'ACCEPTED', reviewedById: m.userId, reviewedAt: new Date() } : { status: 'REJECTED', rejectReason: reason, reviewedById: m.userId, reviewedAt: new Date() },
        });
        if (!count) return null;
        const fresh = await tx.expense.findUniqueOrThrow({ where: { id: e.id } });
        if (action === 'ACCEPT') await acceptEffects(tx, fresh, m.userId);
        return fresh;
      });
      if (!updated) return fail(res, 409, 'This bill was already decided');
      if (e.fleetDriver?.driverId) {
        notify({ driverId: e.fleetDriver.driverId },
          action === 'ACCEPT' ? 'Bill accepted' : 'Bill rejected',
          action === 'ACCEPT' ? `${LABEL[e.category]} ${rupees(e.amountPaise)}${e.paidBy === 'DRIVER' ? ' is added to your account.' : ' was accepted.'}` : `${LABEL[e.category]} ${rupees(e.amountPaise)}: ${reason}`,
          'PAYMENT', '/driver/account');
      }
      res.json({ success: true, data: await prisma.expense.findUnique({ where: { id: e.id }, include: expenseInclude }) });
    } catch (e) { console.error(e); fail(res, 500, 'Could not update the bill'); }
  };

  /* POST /manage/bills/:id/reverse: an accepted bill turns out wrong */
  reverseBill = async (req: Request, res: Response) => {
    try {
      const m = req.manage!;
      const reason = str(req.body?.reason, 200);
      if (reason.length < 3) return fail(res, 400, 'Say why you are reversing this bill');
      const e = await prisma.expense.findFirst({ where: { id: String(req.params.id), ownerId: m.ownerId }, include: { ledgerEntries: { include: { reversedBy: true } }, fleetDriver: true } });
      if (!e) return fail(res, 404, 'Bill not found');
      if (e.status !== 'ACCEPTED') return fail(res, 409, 'Only an accepted bill can be reversed');
      await prisma.$transaction(async (tx) => {
        await tx.expense.update({ where: { id: e.id }, data: { status: 'REVERSED', rejectReason: reason } });
        for (const row of e.ledgerEntries.filter((r) => r.kind !== 'REVERSAL' && !r.reversedBy)) {
          await tx.ledgerEntry.create({ data: { ownerId: m.ownerId, fleetDriverId: row.fleetDriverId, kind: 'REVERSAL', amountPaise: -row.amountPaise, note: reason, reversalOfId: row.id, expenseId: e.id, createdById: m.userId } });
        }
      });
      if (e.fleetDriver?.driverId) notify({ driverId: e.fleetDriver.driverId }, 'Bill reversed', `${LABEL[e.category]} ${rupees(e.amountPaise)}: ${reason}`, 'PAYMENT', '/driver/account');
      res.json({ success: true });
    } catch (e) { console.error(e); fail(res, 500, 'Could not reverse the bill'); }
  };

  /* ── Vehicles: km, service and papers ── */
  vehicles = async (req: Request, res: Response) => {
    const rows = await prisma.fleetVehicle.findMany({ where: { ownerId: req.manage!.ownerId }, orderBy: { createdAt: 'asc' }, include: { papers: { orderBy: { expiryDate: 'asc' } } } });
    res.json({ success: true, data: rows.map((v) => ({ id: v.id, registrationNumber: v.registrationNumber, vehicleType: v.vehicleType, manufacturer: v.manufacturer, model: v.model, photo: v.photos[0] ?? null, verificationStatus: v.verificationStatus, currentKm: v.currentKm, serviceDueKm: v.serviceDueKm, avgKmpl: v.avgKmpl, papers: v.papers })) });
  };

  vehicle = async (req: Request, res: Response) => {
    const v = await prisma.fleetVehicle.findFirst({ where: { id: String(req.params.id), ownerId: req.manage!.ownerId }, include: { papers: { orderBy: { expiryDate: 'asc' } }, odometer: { orderBy: { recordedAt: 'desc' }, take: 15 } } });
    if (!v) return fail(res, 404, 'Vehicle not found');
    const [bills, trips, summary] = await Promise.all([
      prisma.expense.findMany({ where: { vehicleId: v.id }, orderBy: { spentAt: 'desc' }, take: 30, include: expenseInclude }),
      prisma.trip.findMany({ where: { vehicleId: v.id }, orderBy: { startDate: 'desc' }, take: 15, include: { fleetDriver: { select: { name: true } } } }),
      buildSummary(req.manage!.ownerId, req.query.month),
    ]);
    res.json({ success: true, data: { ...v, month: summary.vehicles.find((x) => x.id === v.id) ?? null, monthKey: summary.month, bills, trips } });
  };

  updateVehicle = async (req: Request, res: Response) => {
    try {
      const m = req.manage!;
      const v = await prisma.fleetVehicle.findFirst({ where: { id: String(req.params.id), ownerId: m.ownerId } });
      if (!v) return fail(res, 404, 'Vehicle not found');
      const data: Prisma.FleetVehicleUpdateInput = {};
      if (req.body?.serviceDueKm !== undefined) {
        const s = intOrNull(req.body.serviceDueKm);
        if (Number.isNaN(s)) return fail(res, 400, 'Enter the service km as a whole number');
        data.serviceDueKm = s;
      }
      let reading: number | null = null;
      if (req.body?.currentKm !== undefined && req.body.currentKm !== '') {
        const km = intOrNull(req.body.currentKm);
        if (km == null || Number.isNaN(km)) return fail(res, 400, 'Enter the km reading as a whole number');
        if (v.currentKm != null && km < v.currentKm) return fail(res, 400, `The reading can't go below ${v.currentKm.toLocaleString('en-IN')} km`);
        data.currentKm = km; reading = km;
      }
      await prisma.$transaction(async (tx) => {
        await tx.fleetVehicle.update({ where: { id: v.id }, data });
        if (reading != null) await tx.vehicleOdometer.create({ data: { vehicleId: v.id, km: reading, source: 'MANUAL', recordedById: m.userId } });
      });
      res.json({ success: true });
    } catch (e) { console.error(e); fail(res, 500, 'Could not save'); }
  };

  /* PUT /manage/vehicles/:id/papers/:type {number, expiryDate, fileUrl} */
  savePaper = async (req: Request, res: Response) => {
    try {
      const v = await prisma.fleetVehicle.findFirst({ where: { id: String(req.params.id), ownerId: req.manage!.ownerId }, select: { id: true } });
      if (!v) return fail(res, 404, 'Vehicle not found');
      const docType = one(PAPER_TYPES, req.params.type);
      if (!docType) return fail(res, 400, 'Unknown paper');
      const expiryDate = dateOrNull(req.body?.expiryDate);
      if (!expiryDate) return fail(res, 400, 'Choose the expiry date');
      if (expiryDate.getTime() > Date.now() + 25 * 365 * 864e5) return fail(res, 400, 'Check the expiry date');
      const fileUrl = req.body?.fileUrl ? (isOwnFileUrl(req.body.fileUrl) ? normalizeFileUrl(req.body.fileUrl) : '') : null;
      if (fileUrl === '') return fail(res, 400, 'Upload the photo again');
      const number = str(req.body?.number, 40) || null;
      const old = await prisma.fleetVehicleDocument.findUnique({ where: { vehicleId_docType: { vehicleId: v.id, docType } } });
      const paper = await prisma.fleetVehicleDocument.upsert({
        where: { vehicleId_docType: { vehicleId: v.id, docType } },
        // A new expiry date starts the reminders again
        update: { number, expiryDate, ...(fileUrl !== null ? { fileUrl } : {}), ...(old && old.expiryDate.getTime() !== expiryDate.getTime() ? { remindedDays: null } : {}) },
        create: { vehicleId: v.id, docType, number, expiryDate, fileUrl },
      });
      res.json({ success: true, data: paper });
    } catch (e) { console.error(e); fail(res, 500, `Could not save the ${paperLabel(String(req.params.type)).toLowerCase()}`); }
  };

  deletePaper = async (req: Request, res: Response) => {
    const v = await prisma.fleetVehicle.findFirst({ where: { id: String(req.params.id), ownerId: req.manage!.ownerId }, select: { id: true } });
    if (!v) return fail(res, 404, 'Vehicle not found');
    await prisma.fleetVehicleDocument.deleteMany({ where: { vehicleId: v.id, docType: String(req.params.type) } });
    res.json({ success: true });
  };

  /* ── Trips ── */
  trips = async (req: Request, res: Response) => {
    const where: Prisma.TripWhereInput = { ownerId: req.manage!.ownerId };
    const status = String(req.query.status ?? '');
    if (['ONGOING', 'COMPLETED', 'CANCELLED'].includes(status)) where.status = status;
    if (req.query.month) { const r = monthRange(req.query.month); where.startDate = { gte: r.start, lt: r.end }; }
    const rows = await prisma.trip.findMany({
      where, orderBy: { startDate: 'desc' }, take: 100,
      include: { vehicle: { select: { id: true, registrationNumber: true, vehicleType: true } }, fleetDriver: { select: { id: true, name: true, payType: true, payPaise: true } }, _count: { select: { expenses: true } } },
    });
    res.json({ success: true, data: rows });
  };

  addTrip = async (req: Request, res: Response) => {
    try {
      const m = req.manage!;
      const fromLocation = str(req.body?.fromLocation, 120);
      if (fromLocation.length < 2) return fail(res, 400, 'Enter where the trip starts');
      const startDate = dateOrNull(req.body?.startDate) ?? new Date();
      if (startDate === undefined) return fail(res, 400, 'Choose the start date');
      const vehicle = req.body?.vehicleId ? await prisma.fleetVehicle.findFirst({ where: { id: String(req.body.vehicleId), ownerId: m.ownerId } }) : null;
      if (!vehicle) return fail(res, 400, 'Choose the vehicle');
      const fd = req.body?.fleetDriverId ? await prisma.fleetDriver.findFirst({ where: { id: String(req.body.fleetDriverId), ownerId: m.ownerId } }) : null;
      if (req.body?.fleetDriverId && !fd) return fail(res, 400, 'Choose one of your drivers');
      const startKm = intOrNull(req.body?.startKm);
      if (Number.isNaN(startKm)) return fail(res, 400, 'Enter the km reading as a whole number');
      const freightPaise = req.body?.freight ? toPaise(req.body.freight, { min: 0 }) : null;
      if (req.body?.freight && freightPaise == null) return fail(res, 400, 'Enter the freight amount');
      const driverPayPaise = req.body?.driverPay !== undefined && req.body.driverPay !== '' ? toPaise(req.body.driverPay, { min: 0 }) : null;
      if (req.body?.driverPay && driverPayPaise == null) return fail(res, 400, 'Enter the driver pay for this trip');
      const trip = await prisma.$transaction(async (tx) => {
        const t = await tx.trip.create({
          data: { ownerId: m.ownerId, vehicleId: vehicle.id, fleetDriverId: fd?.id ?? null, fromLocation, toLocation: str(req.body?.toLocation, 120) || null, startDate, startKm, freightPaise, driverPayPaise, notes: str(req.body?.notes, 300) || null, createdById: m.userId },
        });
        if (startKm != null) {
          await tx.vehicleOdometer.create({ data: { vehicleId: vehicle.id, km: startKm, source: 'TRIP_START', refId: t.id, recordedById: m.userId } });
          if (vehicle.currentKm == null || startKm > vehicle.currentKm) await tx.fleetVehicle.update({ where: { id: vehicle.id }, data: { currentKm: startKm } });
        }
        return t;
      });
      res.status(201).json({ success: true, data: trip });
    } catch (e) { console.error(e); fail(res, 500, 'Could not add the trip'); }
  };

  /* PUT /manage/trips/:id {action: COMPLETE | CANCEL | FREIGHT} */
  updateTrip = async (req: Request, res: Response) => {
    try {
      const m = req.manage!;
      const t = await prisma.trip.findFirst({ where: { id: String(req.params.id), ownerId: m.ownerId } });
      if (!t) return fail(res, 404, 'Trip not found');
      const action = String(req.body?.action ?? '');
      if (action === 'FREIGHT') {
        const freightPaise = toPaise(req.body?.freight, { min: 0 });
        if (freightPaise == null) return fail(res, 400, 'Enter the freight amount');
        await prisma.trip.update({ where: { id: t.id }, data: { freightPaise } });
        return res.json({ success: true });
      }
      if (!permissionsOf(m.actor).includes('fleet')) return fail(res, 403, 'Your login cannot do this. Ask the owner.', 'NO_PERMISSION');
      if (t.bookingId) return fail(res, 409, 'This trip runs in the app. The driver or you end it from the trip screen.');
      if (t.status !== 'ONGOING') return fail(res, 409, 'This trip is already closed');
      if (action === 'CANCEL') {
        await prisma.trip.update({ where: { id: t.id }, data: { status: 'CANCELLED', endDate: new Date() } });
        return res.json({ success: true });
      }
      if (action !== 'COMPLETE') return fail(res, 400, 'Unknown action');
      const endKm = intOrNull(req.body?.endKm);
      if (Number.isNaN(endKm)) return fail(res, 400, 'Enter the km reading as a whole number');
      if (endKm != null && t.startKm != null && endKm < t.startKm) return fail(res, 400, 'The end reading is below the start reading');
      const endDate = dateOrNull(req.body?.endDate) ?? new Date();
      if (endDate === undefined || endDate < t.startDate) return fail(res, 400, 'The end date is before the start');
      const freightPaise = req.body?.freight ? toPaise(req.body.freight, { min: 0 }) : t.freightPaise;
      const pay = await prisma.$transaction(async (tx) => {
        await tx.trip.update({ where: { id: t.id }, data: { status: 'COMPLETED', endKm, endDate, freightPaise } });
        if (endKm != null && t.vehicleId) {
          await tx.vehicleOdometer.create({ data: { vehicleId: t.vehicleId, km: endKm, source: 'TRIP_END', refId: t.id, recordedById: m.userId } });
          const v = await tx.fleetVehicle.findUnique({ where: { id: t.vehicleId }, select: { currentKm: true } });
          if (v && (v.currentKm == null || endKm > v.currentKm)) await tx.fleetVehicle.update({ where: { id: t.vehicleId }, data: { currentKm: endKm } });
        }
        return payForTrip(tx, t.id, m.userId);
      });
      res.json({ success: true, data: { pay } });
    } catch (e) { console.error(e); fail(res, 500, 'Could not update the trip'); }
  };

  /* ── Company mode: staff logins ── */
  staff = async (req: Request, res: Response) => {
    const rows = await prisma.fleetStaff.findMany({ where: { ownerId: req.manage!.ownerId }, orderBy: { createdAt: 'asc' }, include: { user: { select: { lastLoginAt: true } } } });
    res.json({ success: true, data: rows.map((s) => ({ id: s.id, name: s.name, phone: s.phone, role: s.role, isActive: s.isActive, lastLoginAt: s.user.lastLoginAt, createdAt: s.createdAt })) });
  };

  addStaff = async (req: Request, res: Response) => {
    try {
      const m = req.manage!;
      const name = str(req.body?.name, 80);
      const phone = cleanPhone(req.body?.phone);
      const role = one(STAFF_ROLES, req.body?.role);
      if (name.length < 2) return fail(res, 400, 'Enter the name');
      if (!isPhone(phone)) return fail(res, 400, 'Enter a valid 10-digit mobile number');
      if (!role) return fail(res, 400, 'Choose manager or accountant');
      if (await prisma.fleetStaff.count({ where: { ownerId: m.ownerId } }) >= 25) return fail(res, 409, 'You can add up to 25 staff logins');
      // One phone number is one account: a number that already uses RajWorthman can't be a staff login
      if (await prisma.user.findUnique({ where: { phone } })) return fail(res, 409, 'This number already has a RajWorthman account. Use another number for the staff login.');
      const s = await prisma.$transaction(async (tx) => {
        const u = await tx.user.create({ data: { phone, role: 'FLEET_STAFF', displayName: name } });
        return tx.fleetStaff.create({ data: { ownerId: m.ownerId, userId: u.id, name, phone, role } });
      });
      await prisma.auditLog.create({ data: { userId: m.userId, action: 'FLEET_STAFF_CREATED', entity: 'FleetStaff', entityId: s.id, metadata: { role, phone }, ipAddress: req.ip } });
      res.status(201).json({ success: true, data: s });
    } catch (e) {
      if ((e as { code?: string })?.code === 'P2002') return fail(res, 409, 'This number already has a RajWorthman account');
      console.error(e); fail(res, 500, 'Could not add the login');
    }
  };

  updateStaff = async (req: Request, res: Response) => {
    try {
      const m = req.manage!;
      const s = await prisma.fleetStaff.findFirst({ where: { id: String(req.params.id), ownerId: m.ownerId } });
      if (!s) return fail(res, 404, 'Login not found');
      const role = req.body?.role !== undefined ? one(STAFF_ROLES, req.body.role) : s.role;
      if (!role) return fail(res, 400, 'Choose manager or accountant');
      const isActive = typeof req.body?.isActive === 'boolean' ? req.body.isActive : s.isActive;
      await prisma.$transaction([
        prisma.fleetStaff.update({ where: { id: s.id }, data: { role, isActive } }),
        prisma.user.update({ where: { id: s.userId }, data: { isActive } }),
        // Switching a login off signs it out everywhere
        ...(isActive ? [] : [prisma.refreshToken.updateMany({ where: { userId: s.userId, isRevoked: false }, data: { isRevoked: true } })]),
      ]);
      await prisma.auditLog.create({ data: { userId: m.userId, action: 'FLEET_STAFF_UPDATED', entity: 'FleetStaff', entityId: s.id, metadata: { role, isActive }, ipAddress: req.ip } });
      res.json({ success: true });
    } catch (e) { console.error(e); fail(res, 500, 'Could not save'); }
  };

  /* ── Driver's side ── */

  /* GET /drivers/accounts: every owner this driver works for, with the balance, entries and bills */
  driverAccounts = async (req: Request, res: Response) => {
    const driver = await getDriverByUser(req.user!.userId);
    if (!driver) return fail(res, 404, 'Driver not found');
    const links = await prisma.fleetDriver.findMany({
      where: { driverId: driver.id },
      include: {
        owner: { select: { id: true, firstName: true, lastName: true, companyName: true, mobileNumber: true, vehicles: { select: { id: true, registrationNumber: true, vehicleType: true } } } },
        ledger: { orderBy: { createdAt: 'desc' }, take: 60, include: { reversedBy: { select: { id: true } } } },
      },
      orderBy: { updatedAt: 'desc' },
    });
    const bal = new Map((await prisma.ledgerEntry.groupBy({ by: ['fleetDriverId'], where: { fleetDriverId: { in: links.map((l) => l.id) } }, _sum: { amountPaise: true } })).map((r) => [r.fleetDriverId, r._sum.amountPaise ?? 0]));
    const bills = await prisma.expense.findMany({ where: { fleetDriverId: { in: links.map((l) => l.id) } }, orderBy: { createdAt: 'desc' }, take: 60, include: { vehicle: { select: { registrationNumber: true } } } });
    res.json({
      success: true,
      data: links.map((l) => ({
        id: l.id, isActive: l.isActive, payType: l.payType, payPaise: l.payPaise, balance: bal.get(l.id) ?? 0,
        owner: { id: l.owner.id, name: l.owner.companyName || `${l.owner.firstName} ${l.owner.lastName}`.trim(), phone: l.owner.mobileNumber },
        vehicles: l.owner.vehicles,
        entries: l.ledger.map((e) => ({ id: e.id, kind: e.kind, amountPaise: e.amountPaise, note: e.note, createdAt: e.createdAt, reversed: !!e.reversedBy })),
        bills: bills.filter((b) => b.fleetDriverId === l.id),
      })),
    });
  };

  /* GET /drivers/accounts/:id/statement?month=: the driver's own statement with one owner */
  driverStatement = async (req: Request, res: Response) => {
    const driver = await getDriverByUser(req.user!.userId);
    if (!driver) return fail(res, 404, 'Driver not found');
    const fd = await prisma.fleetDriver.findFirst({ where: { id: String(req.params.id), driverId: driver.id }, select: { id: true } });
    if (!fd) return fail(res, 404, 'Account not found');
    const { month } = monthRange(req.query.month);
    res.json({ success: true, data: { url: statementLink(req, fd.id, month), month, expiresInDays: STATEMENT_LINK_DAYS } });
  };

  /* POST /drivers/bills: a bill from the road, for the trip the driver is on or an owner they work for */
  driverAddBill = async (req: Request, res: Response) => {
    try {
      const driver = await getDriverByUser(req.user!.userId);
      if (!driver) return fail(res, 404, 'Driver not found');
      const parsed = readBill(req.body, true);
      if ('error' in parsed) return fail(res, 400, parsed.error!);
      const today = await prisma.expense.count({ where: { submittedById: req.user!.userId, createdAt: { gte: new Date(Date.now() - 864e5) } } });
      if (today >= 40) return fail(res, 429, 'You have sent many bills today. Try again tomorrow.');

      let ownerId: string, fleetDriverId: string, vehicleId: string | null = null, tripId: string | null = null, bookingId: string | null = null;
      if (req.body?.bookingId) {
        // The trip this driver is on, or one that ended in the last 3 days
        const b = await prisma.booking.findFirst({
          where: { id: String(req.body.bookingId), driverId: driver.id, OR: [{ status: { in: [...ENGAGED_STATUSES] } }, { status: 'COMPLETED', completedAt: { gte: new Date(Date.now() - 3 * 864e5) } }] },
          include: { trip: { select: { id: true } } },
        });
        if (!b) return fail(res, 409, 'You can add bills only for your current trip or one that ended in the last 3 days');
        const fd = await linkBookedDriver(b.id);
        if (!fd) return fail(res, 500, 'Could not find your owner');
        ownerId = b.ownerId; fleetDriverId = fd.id; vehicleId = b.vehicleId; tripId = b.trip?.id ?? null; bookingId = b.id;
      } else {
        const fd = await prisma.fleetDriver.findFirst({ where: { id: String(req.body?.fleetDriverId ?? ''), driverId: driver.id, isActive: true } });
        if (!fd) return fail(res, 400, 'Choose the owner this bill is for');
        ownerId = fd.ownerId; fleetDriverId = fd.id;
        if (req.body?.vehicleId) {
          const v = await prisma.fleetVehicle.findFirst({ where: { id: String(req.body.vehicleId), ownerId }, select: { id: true } });
          if (!v) return fail(res, 400, 'Choose one of the owner’s vehicles');
          vehicleId = v.id;
        }
        const ongoing = vehicleId ? await prisma.trip.findFirst({ where: { ownerId, vehicleId, fleetDriverId, status: 'ONGOING' }, select: { id: true } }) : null;
        tripId = ongoing?.id ?? null;
      }
      const e = await createBill({ ownerId, fleetDriverId, vehicleId, tripId, bookingId, submittedById: req.user!.userId, submittedBy: 'DRIVER', autoAccept: false }, parsed.data!);
      const warn = e.flags.length ? ' ⚠ Check it: it looks like a repeated bill or low mileage.' : '';
      notify({ fleetOwnerId: ownerId }, 'New bill to approve', `${driver.fullName} sent a ${LABEL[e.category].toLowerCase()} bill of ${rupees(e.amountPaise)}.${warn}`, 'PAYMENT', '/fleet/manage/bills');
      res.status(201).json({ success: true, data: e });
    } catch (e) { console.error(e); fail(res, 500, 'Could not send the bill'); }
  };
}
