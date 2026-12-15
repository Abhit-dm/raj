/* Admin tools (v0.0.4): edit drivers and fleet owners, deactivate accounts, resolve drivers who share a mobile
   number, export to Excel (CSV), the audit log, and invoice links. Every change is written to the audit log with
   the old and new values. */
import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { VEHICLE_TYPES } from './auth.controller';
import { ROUTE_TYPES, adultFrom, cleanPhone, isAdult, isPhone, str } from '../lib/access';
import { GST_STATES, isValidGstin } from '../lib/invoice';
import { invoiceLink } from './subscription.controller';

type Changes = Record<string, { from: unknown; to: unknown }>;

/* Old -> new for the fields that really changed */
const diff = (before: Record<string, unknown>, after: Record<string, unknown>): Changes => {
  const out: Changes = {};
  for (const [k, to] of Object.entries(after)) {
    if (to === undefined) continue;
    const from = before[k];
    const norm = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : JSON.stringify(v ?? null));
    if (norm(from) !== norm(to)) out[k] = { from: from instanceof Date ? from.toISOString().slice(0, 10) : from ?? null, to: to instanceof Date ? to.toISOString().slice(0, 10) : to };
  }
  return out;
};

const audit = (req: Request, action: string, entity: string, entityId: string, metadata?: Prisma.InputJsonValue) =>
  prisma.auditLog.create({ data: { userId: req.user!.userId, action, entity, entityId, metadata, ipAddress: req.ip } });

const bad = (res: Response, error: string, status = 400) => { res.status(status).json({ success: false, error }); };

/* A phone number may be used as a login by only one account */
const phoneTakenBy = async (phone: string, exceptUserId: string) =>
  prisma.user.findFirst({ where: { phone, id: { not: exceptUserId } }, select: { id: true, role: true } });

const parseDate = (v: unknown) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v ?? ''));
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return Number.isNaN(d.getTime()) || d.getUTCDate() !== +m[3] ? null : d;
};

/* Spreadsheet cell: quoted, and formulas neutralised (a name like "=HYPERLINK(...)" must stay text in Excel) */
const cell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().replace('T', ' ').slice(0, 16) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};
const csv = (header: string[], rows: unknown[][]) => `﻿${[header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
const rupees = (paise: number) => (paise / 100).toFixed(2);

export class AdminToolsController {
  /* ── Edit a driver ── */
  editDriver = async (req: Request, res: Response): Promise<void> => {
    try {
      const id = String(req.params.id);
      const d = await prisma.driver.findUnique({ where: { id }, include: { user: true, address: true, drivingExperience: true } });
      if (!d) { bad(res, 'Driver not found', 404); return; }
      const b = req.body ?? {};

      const data: Prisma.DriverUpdateInput = {};
      if (b.firstName !== undefined || b.lastName !== undefined) {
        const firstName = b.firstName !== undefined ? str(b.firstName, 40) : d.firstName ?? '';
        const lastName = b.lastName !== undefined ? str(b.lastName, 40) : d.lastName ?? '';
        if (firstName.length < 2 || !lastName) { bad(res, 'First and last name are required'); return; }
        Object.assign(data, { firstName, lastName, fullName: `${firstName} ${lastName}` });
      }
      if (b.dateOfBirth !== undefined) {
        const dob = parseDate(b.dateOfBirth);
        if (!dob) { bad(res, 'Enter the date of birth as YYYY-MM-DD'); return; }
        if (!isAdult(dob)) { bad(res, `The driver turns 18 on ${adultFrom(dob).toISOString().slice(0, 10)}`); return; }
        data.dateOfBirth = dob;
      }
      let phone: string | undefined;
      if (b.mobileNumber !== undefined) {
        phone = cleanPhone(b.mobileNumber);
        if (!isPhone(phone)) { bad(res, 'Enter a valid 10-digit mobile number'); return; }
        const taken = await phoneTakenBy(phone, d.userId);
        if (taken) { bad(res, 'Another account already signs in with this mobile number', 409); return; }
        data.mobileNumber = phone;
      }
      if (b.vehicleTypes !== undefined) {
        const v = Array.isArray(b.vehicleTypes) ? [...new Set(b.vehicleTypes.map(String).filter((x: string) => VEHICLE_TYPES.includes(x)))] as string[] : [];
        if (v.length === 0) { bad(res, 'Select at least one vehicle type'); return; }
        data.vehicleTypes = v;
      }
      if (b.preferredRoutes !== undefined) {
        data.preferredRoutes = Array.isArray(b.preferredRoutes) ? [...new Set(b.preferredRoutes.map(String).filter((x: string) => ROUTE_TYPES.includes(x)))] as string[] : [];
      }
      if (b.alternateMobile !== undefined) {
        const alt = cleanPhone(b.alternateMobile);
        if (alt && !isPhone(alt)) { bad(res, 'Enter a valid alternate mobile number'); return; }
        data.alternateMobile = alt || null;
      }

      let address: Record<string, string> | undefined;
      if (b.address && typeof b.address === 'object') {
        address = {};
        for (const [k, max] of [['doorNumber', 40], ['street', 120], ['village', 80], ['district', 80], ['state', 60], ['pinCode', 6]] as const) {
          if (b.address[k] !== undefined) address[k] = str(b.address[k], max);
        }
        if (address.pinCode !== undefined && address.pinCode && !/^[1-9]\d{5}$/.test(address.pinCode)) { bad(res, 'Enter a valid 6-digit PIN code'); return; }
      }
      let years: number | undefined;
      if (b.experienceYears !== undefined) {
        years = Number(b.experienceYears);
        if (!Number.isInteger(years) || years < 0 || years > 60) { bad(res, 'Experience must be 0 to 60 years'); return; }
      }

      const changes: Changes = {
        ...diff(d as unknown as Record<string, unknown>, data as Record<string, unknown>),
        ...(address ? Object.fromEntries(Object.entries(diff((d.address ?? {}) as Record<string, unknown>, address)).map(([k, v]) => [`address.${k}`, v])) : {}),
        ...(years !== undefined && years !== d.drivingExperience?.totalYears ? { experienceYears: { from: d.drivingExperience?.totalYears ?? null, to: years } } : {}),
      };
      if (Object.keys(changes).length === 0) { res.json({ success: true, data: { changed: 0 } }); return; }

      await prisma.$transaction(async (tx) => {
        await tx.driver.update({ where: { id }, data });
        // The login number follows the driver's mobile number for phone accounts (and sprint-1 email accounts get one)
        if (phone && (d.user.phone === d.mobileNumber || !d.user.phone)) await tx.user.update({ where: { id: d.userId }, data: { phone } });
        if (address && Object.keys(address).length) {
          const full = { doorNumber: '', street: '', village: '', district: '', state: '', pinCode: '', ...address };
          await tx.driverAddress.upsert({ where: { driverId: id }, create: { ...full, driverId: id }, update: address });
        }
        if (years !== undefined) {
          await tx.drivingExperience.upsert({ where: { driverId: id }, create: { driverId: id, totalYears: years }, update: { totalYears: years } });
        }
      });
      await audit(req, 'DRIVER_EDITED', 'Driver', id, changes as Prisma.InputJsonValue);
      res.json({ success: true, data: { changed: Object.keys(changes).length, changes } });
    } catch (e) {
      if ((e as { code?: string })?.code === 'P2002') { bad(res, 'This mobile number is already used by another account', 409); return; }
      console.error(e);
      bad(res, 'Could not save the driver', 500);
    }
  };

  /* ── Edit a fleet owner ── */
  editFleetOwner = async (req: Request, res: Response): Promise<void> => {
    try {
      const id = String(req.params.id);
      const o = await prisma.fleetOwner.findUnique({ where: { id }, include: { user: true } });
      if (!o) { bad(res, 'Fleet owner not found', 404); return; }
      const b = req.body ?? {};
      const data: Prisma.FleetOwnerUpdateInput = {};
      for (const [k, max] of [['firstName', 40], ['lastName', 40]] as const) {
        if (b[k] !== undefined) {
          const v = str(b[k], max);
          if (!v) { bad(res, 'Name cannot be empty'); return; }
          data[k] = v;
        }
      }
      for (const [k, max] of [['companyName', 100], ['city', 60], ['billingAddress', 250]] as const) {
        if (b[k] !== undefined) data[k] = str(b[k], max) || null;
      }
      if (b.state !== undefined) {
        const state = str(b.state, 60);
        if (state && !GST_STATES[state]) { bad(res, 'Choose a state from the list'); return; }
        data.state = state || null;
      }
      if (b.gstin !== undefined) {
        const g = str(b.gstin, 15).toUpperCase().replace(/\s+/g, '');
        if (g && !isValidGstin(g)) { bad(res, 'Enter a valid 15-character GSTIN'); return; }
        data.gstin = g || null;
      }
      const state = (data.state as string | null | undefined) !== undefined ? data.state as string | null : o.state;
      const gstin = (data.gstin as string | null | undefined) !== undefined ? data.gstin as string | null : o.gstin;
      if (gstin && state && GST_STATES[state] !== gstin.slice(0, 2)) { bad(res, 'The GSTIN belongs to a different state'); return; }
      let phone: string | undefined;
      if (b.mobileNumber !== undefined) {
        phone = cleanPhone(b.mobileNumber);
        if (!isPhone(phone)) { bad(res, 'Enter a valid 10-digit mobile number'); return; }
        if (await phoneTakenBy(phone, o.userId)) { bad(res, 'Another account already signs in with this mobile number', 409); return; }
        data.mobileNumber = phone;
      }
      const changes = diff(o as unknown as Record<string, unknown>, data as Record<string, unknown>);
      if (Object.keys(changes).length === 0) { res.json({ success: true, data: { changed: 0 } }); return; }
      await prisma.$transaction(async (tx) => {
        await tx.fleetOwner.update({ where: { id }, data });
        if (phone) {
          await tx.user.update({ where: { id: o.userId }, data: { phone } });
          // A driver-with-fleet account has one number for both profiles
          await tx.driver.updateMany({ where: { userId: o.userId }, data: { mobileNumber: phone } });
        }
      });
      await audit(req, 'FLEET_EDITED', 'FleetOwner', id, changes as Prisma.InputJsonValue);
      res.json({ success: true, data: { changed: Object.keys(changes).length, changes } });
    } catch (e) {
      if ((e as { code?: string })?.code === 'P2002') { bad(res, 'This mobile number is already used by another account', 409); return; }
      console.error(e);
      bad(res, 'Could not save the fleet owner', 500);
    }
  };

  /* ── Deactivate / reactivate a driver or fleet owner account. Deactivated accounts can't sign in, are signed
        out within 15 minutes (refresh tokens revoked) and are hidden from search. ── */
  setActive = async (req: Request, res: Response): Promise<void> => {
    try {
      const userId = String(req.params.userId);
      const active = req.body?.active === true;
      const reason = str(req.body?.reason, 200);
      const u = await prisma.user.findUnique({ where: { id: userId }, include: { driver: { select: { id: true } }, fleetOwner: { select: { id: true } } } });
      if (!u || u.role === 'ADMIN') { bad(res, 'Account not found', 404); return; }
      if (!active && !reason) { bad(res, 'Give a reason for deactivating'); return; }
      if (!active) {
        const engaged = u.driver && await prisma.booking.count({ where: { driverId: u.driver.id, status: { in: ['ACCEPTED', 'REPORTED', 'HANDOVER_APPROVED', 'IN_TRIP'] } } });
        if (engaged) { bad(res, 'This driver is on a booking. Release or cancel it first.', 409); return; }
      }
      await prisma.$transaction([
        prisma.user.update({ where: { id: userId }, data: { isActive: active } }),
        ...(active ? [] : [
          prisma.refreshToken.updateMany({ where: { userId, isRevoked: false }, data: { isRevoked: true } }),
          prisma.deviceToken.deleteMany({ where: { userId } }),
        ]),
      ]);
      await audit(req, active ? 'ACCOUNT_REACTIVATED' : 'ACCOUNT_DEACTIVATED', 'User', userId, { reason, driverId: u.driver?.id ?? null, fleetOwnerId: u.fleetOwner?.id ?? null });
      res.json({ success: true, data: { isActive: active } });
    } catch (e) {
      console.error(e);
      bad(res, 'Could not update the account', 500);
    }
  };

  /* ── Drivers who share one mobile number (old email sign-ups) ── */
  duplicates = async (_req: Request, res: Response): Promise<void> => {
    try {
      const groups = await prisma.driver.groupBy({ by: ['mobileNumber'], _count: { _all: true }, having: { mobileNumber: { _count: { gt: 1 } } } });
      const numbers = groups.map((g) => g.mobileNumber).filter(Boolean);
      const drivers = numbers.length
        ? await prisma.driver.findMany({
            where: { mobileNumber: { in: numbers } },
            orderBy: { createdAt: 'asc' },
            select: {
              id: true, fullName: true, mobileNumber: true, verificationStatus: true, createdAt: true, registrationId: true,
              user: { select: { id: true, email: true, phone: true, isActive: true } },
              _count: { select: { documents: true, bookings: true } },
            },
          })
        : [];
      const result = numbers.map((n) => {
        const members = drivers.filter((d) => d.mobileNumber === n);
        return { mobileNumber: n, resolved: members.filter((d) => d.user.isActive).length <= 1 && members.some((d) => d.user.phone === n), drivers: members };
      });
      res.json({ success: true, data: result });
    } catch (e) {
      console.error(e);
      bad(res, 'Could not load duplicates', 500);
    }
  };

  /* Keep one driver: it gets the number as its OTP login; the others are deactivated (not deleted, can be undone) */
  resolveDuplicate = async (req: Request, res: Response): Promise<void> => {
    try {
      const mobileNumber = cleanPhone(req.body?.mobileNumber);
      const keepId = String(req.body?.keepDriverId ?? '');
      if (!isPhone(mobileNumber)) { bad(res, 'Invalid mobile number'); return; }
      const group = await prisma.driver.findMany({ where: { mobileNumber }, select: { id: true, userId: true, user: { select: { phone: true } } } });
      const keep = group.find((d) => d.id === keepId);
      if (group.length < 2 || !keep) { bad(res, 'Choose one of the drivers with this number'); return; }
      const outsider = await prisma.user.findFirst({ where: { phone: mobileNumber, id: { notIn: group.map((d) => d.userId) } }, select: { id: true } });
      if (outsider) { bad(res, 'A different account already signs in with this number', 409); return; }
      const others = group.filter((d) => d.id !== keepId);
      const otherUserIds = others.map((d) => d.userId);
      const engaged = await prisma.booking.count({ where: { driverId: { in: others.map((d) => d.id) }, status: { in: ['ACCEPTED', 'REPORTED', 'HANDOVER_APPROVED', 'IN_TRIP'] } } });
      if (engaged) { bad(res, 'One of the other drivers is on a booking. Release or cancel it first.', 409); return; }
      await prisma.$transaction([
        prisma.user.updateMany({ where: { id: { in: otherUserIds }, phone: mobileNumber }, data: { phone: null } }),
        prisma.user.updateMany({ where: { id: { in: otherUserIds } }, data: { isActive: false } }),
        prisma.refreshToken.updateMany({ where: { userId: { in: otherUserIds }, isRevoked: false }, data: { isRevoked: true } }),
        prisma.deviceToken.deleteMany({ where: { userId: { in: otherUserIds } } }),
        prisma.user.update({ where: { id: keep.userId }, data: { phone: mobileNumber, isActive: true } }),
      ]);
      await audit(req, 'DUPLICATE_RESOLVED', 'Driver', keepId, { mobileNumber, kept: keepId, deactivated: others.map((d) => d.id) });
      res.json({ success: true, data: { kept: keepId, deactivated: others.map((d) => d.id) } });
    } catch (e) {
      console.error(e);
      bad(res, 'Could not resolve the duplicate', 500);
    }
  };

  /* ── Excel export (CSV, UTF-8 so Indian names show correctly) ── */
  exportCsv = async (req: Request, res: Response): Promise<void> => {
    try {
      const kind = String(req.params.kind);
      let body: string;
      if (kind === 'drivers') {
        const rows = await prisma.driver.findMany({
          orderBy: { createdAt: 'asc' },
          include: { address: true, drivingExperience: true, drivingLicence: true, user: { select: { phone: true, email: true, isActive: true } } },
        });
        body = csv(
          ['Registration ID', 'Name', 'Mobile', 'Login phone', 'Email', 'Status', 'Account active', 'Type', 'Vehicle types', 'Preferred routes',
            'Experience (years)', 'Licence no', 'Licence expiry', 'Rating', 'Ratings', 'District', 'State', 'PIN', 'Created'],
          rows.map((d) => [d.registrationId, d.fullName, d.mobileNumber, d.user.phone, d.user.email, d.verificationStatus, d.user.isActive ? 'Yes' : 'No',
            d.registrationType, d.vehicleTypes.join(' / '), d.preferredRoutes.join(' / '), d.drivingExperience?.totalYears ?? '',
            d.drivingLicence?.licenceNumber ?? '', d.drivingLicence?.expiryDate ? d.drivingLicence.expiryDate.toISOString().slice(0, 10) : '',
            d.ratingCount ? d.ratingAvg.toFixed(1) : '', d.ratingCount, d.address?.district ?? '', d.address?.state ?? '', d.address?.pinCode ?? '', d.createdAt]),
        );
      } else if (kind === 'fleet-owners') {
        const now = new Date();
        const rows = await prisma.fleetOwner.findMany({
          orderBy: { createdAt: 'asc' },
          include: {
            user: { select: { isActive: true, role: true } }, _count: { select: { vehicles: true, jobs: true, bookings: true } },
            subscriptions: { where: { endsAt: { gt: now } }, orderBy: { endsAt: 'desc' }, take: 1 },
          },
        });
        body = csv(
          ['Name', 'Company', 'Mobile', 'Role', 'Status', 'Account active', 'City', 'State', 'GSTIN', 'Billing address', 'Vehicles', 'Jobs', 'Bookings', 'Plan active until', 'Created'],
          rows.map((o) => [`${o.firstName} ${o.lastName}`, o.companyName, o.mobileNumber, o.user.role, o.verificationStatus, o.user.isActive ? 'Yes' : 'No',
            o.city, o.state, o.gstin, o.billingAddress, o._count.vehicles, o._count.jobs, o._count.bookings,
            o.subscriptions[0] ? o.subscriptions[0].endsAt.toISOString().slice(0, 10) : '', o.createdAt]),
        );
      } else if (kind === 'payments') {
        const rows = await prisma.payment.findMany({ orderBy: { createdAt: 'asc' }, include: { owner: true, subscription: true } });
        body = csv(
          ['Date', 'Order ID', 'Invoice no', 'Invoice type', 'Owner', 'Company', 'Mobile', 'GSTIN', 'Method', 'Status', 'Taxable (Rs)', 'CGST (Rs)', 'SGST (Rs)', 'IGST (Rs)', 'GST total (Rs)', 'Total (Rs)', 'Plan from', 'Plan to', 'Confirmed at'],
          rows.map((p) => {
            const a = (p.invoiceData as { kind?: string; amounts?: { cgst: number; sgst: number; igst: number } } | null);
            return [p.createdAt, p.merchantOrderId, p.invoiceNumber, p.status === 'SUCCESS' ? (a?.kind ?? 'RECEIPT') : '', `${p.owner.firstName} ${p.owner.lastName}`, p.owner.companyName,
              p.owner.mobileNumber, p.owner.gstin, p.method, p.status, rupees(p.baseAmount),
              a?.amounts ? rupees(a.amounts.cgst) : '', a?.amounts ? rupees(a.amounts.sgst) : '', a?.amounts ? rupees(a.amounts.igst) : '',
              rupees(p.gstAmount), rupees(p.totalAmount), p.subscription?.startsAt.toISOString().slice(0, 10) ?? '', p.subscription?.endsAt.toISOString().slice(0, 10) ?? '', p.confirmedAt ?? ''];
          }),
        );
      } else { bad(res, 'Unknown export', 404); return; }
      await audit(req, 'EXPORT', 'Export', kind);
      const file = `rajworthman-${kind}-${new Date().toISOString().slice(0, 10)}.csv`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${file}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(body);
    } catch (e) {
      console.error(e);
      bad(res, 'Export failed', 500);
    }
  };

  /* ── Audit log, newest first ── */
  auditLog = async (req: Request, res: Response): Promise<void> => {
    try {
      const { entity, action, entityId, page = '1' } = req.query as Record<string, string>;
      const take = 50;
      const skip = (Math.max(parseInt(page) || 1, 1) - 1) * take;
      const where: Prisma.AuditLogWhereInput = {
        ...(entity ? { entity } : {}),
        ...(entityId ? { entityId } : {}),
        ...(action ? { action: { contains: action, mode: 'insensitive' } } : {}),
      };
      const [rows, total, entities] = await Promise.all([
        prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take, include: { user: { select: { email: true, phone: true, role: true } } } }),
        prisma.auditLog.count({ where }),
        prisma.auditLog.groupBy({ by: ['entity'], _count: { _all: true } }),
      ]);
      // Names for the rows, so the log reads "Driver Ravi Kumar" rather than an id
      const ids = (e: string) => [...new Set(rows.filter((r) => r.entity === e && r.entityId).map((r) => r.entityId!))];
      const [drivers, owners, payments, users] = await Promise.all([
        prisma.driver.findMany({ where: { id: { in: ids('Driver') } }, select: { id: true, fullName: true } }),
        prisma.fleetOwner.findMany({ where: { id: { in: ids('FleetOwner') } }, select: { id: true, firstName: true, lastName: true, companyName: true } }),
        prisma.payment.findMany({ where: { id: { in: ids('Payment') } }, select: { id: true, merchantOrderId: true } }),
        prisma.user.findMany({ where: { id: { in: ids('User') } }, select: { id: true, email: true, phone: true } }),
      ]);
      const names = new Map<string, string>([
        ...drivers.map((d) => [d.id, d.fullName] as [string, string]),
        ...owners.map((o) => [o.id, o.companyName || `${o.firstName} ${o.lastName}`] as [string, string]),
        ...payments.map((p) => [p.id, p.merchantOrderId] as [string, string]),
        ...users.map((u) => [u.id, u.email || u.phone || u.id] as [string, string]),
      ]);
      res.json({
        success: true,
        data: {
          rows: rows.map((r) => ({
            id: r.id, action: r.action, entity: r.entity, entityId: r.entityId, entityName: r.entityId ? names.get(r.entityId) ?? null : null,
            metadata: r.metadata, ipAddress: r.ipAddress, createdAt: r.createdAt, by: r.user.email || r.user.phone || r.user.role,
          })),
          total, page: skip / take + 1, pages: Math.max(1, Math.ceil(total / take)),
          entities: entities.map((e) => e.entity).sort(),
        },
      });
    } catch (e) {
      console.error(e);
      bad(res, 'Could not load the audit log', 500);
    }
  };

  /* ── Invoice / receipt of any successful payment ── */
  invoice = async (req: Request, res: Response): Promise<void> => {
    const p = await prisma.payment.findFirst({ where: { id: String(req.params.id), status: 'SUCCESS' }, select: { id: true } });
    if (!p) { bad(res, 'Invoice not found', 404); return; }
    res.json({ success: true, data: { url: invoiceLink(req, p.id) } });
  };
}
