import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import bcrypt from 'bcryptjs';
import { generateAccessToken, generateRefreshToken } from '../utils/jwt';
import { VEHICLE_TYPES } from './auth.controller';
import { activatePayment } from './subscription.controller';
import { adultFrom, isAdult, notify } from '../lib/access';
import type { StaffSection } from '../lib/staff';

const DOC_LABELS: Record<string, string> = {
  AADHAAR_CARD: 'Aadhaar card',
  DRIVING_LICENCE_FRONT: 'Driving licence (front)',
  DRIVING_LICENCE_BACK: 'Driving licence (back)',
  PROFILE_PHOTO: 'Profile photo',
  ADDRESS_PROOF: 'Address proof',
  PAN_CARD: 'PAN card',
  RC_BOOK: 'RC book',
};

/* The admin sidebar groups drivers into these buckets */
const BUCKETS: Record<string, Prisma.DriverWhereInput> = {
  all: {},
  incomplete: { verificationStatus: 'PROFILE_INCOMPLETE' },
  completed: { verificationStatus: { in: ['SUBMITTED', 'UNDER_REVIEW'] } },
  rc_pending: { documents: { some: { documentType: 'RC_BOOK', verificationStatus: { in: ['PENDING', 'UNDER_REVIEW'] } } } },
  resubmission: { verificationStatus: 'RESUBMISSION_REQUIRED' },
  approved: { verificationStatus: 'APPROVED' },
  rejected: { verificationStatus: 'REJECTED' },
};

const STATUS_TITLES: Record<string, string> = {
  APPROVED: 'Registration approved!',
  REJECTED: 'Registration rejected',
  RESUBMISSION_REQUIRED: 'Action needed: upload again',
  UNDER_REVIEW: 'Your profile is being reviewed',
};

const ADMIN_MAX_FAILS = 5;
const ADMIN_LOCK_MINUTES = 15;

export class AdminController {
  /* ── Auth ── */
  /* Password login. 5 wrong passwords in a row lock the account for 15 minutes; every attempt is audited. */
  login = async (req: Request, res: Response): Promise<void> => {
    try {
      const { email, password } = req.body ?? {};
      if (!email || !password) { res.status(400).json({ success: false, error: 'Email and password required' }); return; }
      const user = await prisma.user.findUnique({ where: { email: String(email).trim().toLowerCase() } })
        ?? await prisma.user.findUnique({ where: { email: String(email).trim() } });
      if (!user || (user.role !== 'ADMIN' && user.role !== 'EMPLOYEE') || !user.passwordHash || !user.isActive) {
        res.status(401).json({ success: false, error: 'Invalid credentials' }); return;
      }
      const audit = (action: string, metadata?: Prisma.InputJsonValue) =>
        prisma.auditLog.create({ data: { userId: user.id, action, entity: 'User', entityId: user.id, metadata, ipAddress: req.ip } });

      if (user.lockedUntil && user.lockedUntil > new Date()) {
        const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60e3);
        await audit('ADMIN_LOGIN_BLOCKED');
        res.setHeader('Retry-After', String(minutes * 60));
        res.status(429).json({ success: false, error: `Too many wrong passwords. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`, code: 'LOCKED' });
        return;
      }
      const valid = await bcrypt.compare(String(password), user.passwordHash);
      if (!valid) {
        const failed = user.failedLogins + 1;
        const lock = failed >= ADMIN_MAX_FAILS;
        await prisma.user.update({
          where: { id: user.id },
          data: { failedLogins: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + ADMIN_LOCK_MINUTES * 60e3) : undefined },
        });
        await audit(lock ? 'ADMIN_LOCKED' : 'ADMIN_LOGIN_FAILED', { attempt: failed });
        if (lock) {
          res.status(429).json({ success: false, error: `Too many wrong passwords. The account is locked for ${ADMIN_LOCK_MINUTES} minutes.`, code: 'LOCKED' }); return;
        }
        res.status(401).json({ success: false, error: 'Invalid credentials', attemptsLeft: ADMIN_MAX_FAILS - failed }); return;
      }
      await prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
      await audit('ADMIN_LOGIN');

      const accessToken = generateAccessToken({ userId: user.id, email: user.email ?? '', role: user.role });
      const refreshToken = generateRefreshToken({ userId: user.id });
      const expiresAt = new Date(); expiresAt.setDate(expiresAt.getDate() + 7);
      await prisma.refreshToken.create({ data: { token: refreshToken, userId: user.id, expiresAt } });

      res.json({ success: true, data: { accessToken, refreshToken, user: { id: user.id, email: user.email, role: user.role, name: user.displayName, sections: user.role === 'ADMIN' ? null : user.staffSections } } });
    } catch (e) {
      console.error(e);
      res.status(500).json({ success: false, error: 'Login failed' });
    }
  };

  /* ── Counts for the sidebar and overview ── */
  getStats = async (req: Request, res: Response): Promise<void> => {
    try {
      const keys = Object.keys(BUCKETS);
      const counts = await Promise.all(keys.map((k) => prisma.driver.count({ where: BUCKETS[k] })));
      const drivers = Object.fromEntries(keys.map((k, i) => [k, counts[i]]));
      const now = new Date();
      const [fleetTotal, fleetPending, fleetApproved, fleetVehicles, subscribers, pendingCash, openJobs, activeTrips, vehiclesPending] = await Promise.all([
        prisma.fleetOwner.count(),
        prisma.fleetOwner.count({ where: { verificationStatus: { in: ['SUBMITTED', 'UNDER_REVIEW'] } } }),
        prisma.fleetOwner.count({ where: { verificationStatus: 'APPROVED' } }),
        prisma.fleetVehicle.count(),
        prisma.fleetOwner.count({ where: { subscriptions: { some: { startsAt: { lte: now }, endsAt: { gt: now } } } } }),
        prisma.payment.count({ where: { method: 'CASH', status: 'PENDING' } }),
        prisma.jobPost.count({ where: { status: 'OPEN' } }),
        prisma.booking.count({ where: { status: { in: ['ACCEPTED', 'REPORTED', 'HANDOVER_APPROVED', 'IN_TRIP'] } } }),
        // Vehicles of approved owners still waiting for their own check
        prisma.fleetVehicle.count({ where: { verificationStatus: { in: ['PENDING', 'UNDER_REVIEW'] }, owner: { verificationStatus: 'APPROVED' } } }),
      ]);
      // Same rule as the duplicates page: more than one active account, or none signs in with the number
      const [{ n: duplicates }] = await prisma.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM (
          SELECT d."mobileNumber" FROM "Driver" d JOIN "User" u ON u.id = d."userId"
          WHERE d."mobileNumber" IS NOT NULL AND d."mobileNumber" <> ''
          GROUP BY d."mobileNumber"
          HAVING count(*) > 1 AND (count(*) FILTER (WHERE u."isActive") > 1 OR NOT coalesce(bool_or(u.phone = d."mobileNumber"), false))
        ) x`;
      const [liveAlerts, places, affiliates, employees] = await Promise.all([
        prisma.roadAlert.count({ where: { hiddenAt: null, isPlace: false, expiresAt: { gt: now } } }),
        prisma.roadAlert.count({ where: { hiddenAt: null, isPlace: true } }),
        prisma.affiliate.count(),
        prisma.user.count({ where: { role: 'EMPLOYEE', isActive: true } }),
      ]);
      // An employee only sees the numbers of the sections they may open
      const may = (sec: StaffSection) => !!req.staff?.sections.includes(sec);
      const zero = <T extends Record<string, number>>(o: T): T => Object.fromEntries(Object.keys(o).map((k) => [k, 0])) as T;
      const driverCounts = may('drivers') ? drivers : zero(drivers);
      res.json({
        success: true,
        data: {
          duplicates: may('drivers') ? duplicates : 0,
          roadAlerts: may('alerts') ? { live: liveAlerts, places } : { live: 0, places: 0 },
          team: req.staff?.isSuper ? { affiliates, employees } : { affiliates: 0, employees: 0 },
          drivers: driverCounts,
          fleet: may('fleet') ? { total: fleetTotal, pending: fleetPending, approved: fleetApproved, vehicles: fleetVehicles, subscribers, vehiclesPending } : { total: 0, pending: 0, approved: 0, vehicles: 0, subscribers: 0, vehiclesPending: 0 },
          payments: { pendingCash: may('payments') ? pendingCash : 0 },
          work: may('fleet') || may('drivers') ? { openJobs, activeTrips } : { openJobs: 0, activeTrips: 0 },
          // kept for the sprint 1 screens
          total: driverCounts.all, submitted: driverCounts.completed, approved: driverCounts.approved, rejected: driverCounts.rejected,
        },
      });
    } catch { res.status(500).json({ success: false, error: 'Failed to fetch stats' }); }
  };

  /* ── Drivers list ── */
  getDrivers = async (req: Request, res: Response): Promise<void> => {
    try {
      const { status, search, bucket = 'all', page = '1', limit = '20' } = req.query as Record<string, string>;
      const take = Math.min(Math.max(parseInt(limit) || 20, 1), 100);
      const skip = (Math.max(parseInt(page) || 1, 1) - 1) * take;

      const where: Prisma.DriverWhereInput = { ...(BUCKETS[bucket] ?? {}) };
      if (status) where.verificationStatus = status as Prisma.EnumVerificationStatusFilter['equals'];
      if (search) {
        where.OR = [
          { fullName: { contains: search, mode: 'insensitive' } },
          { mobileNumber: { contains: search } },
          { registrationId: { contains: search, mode: 'insensitive' } },
        ];
      }

      const [drivers, total] = await Promise.all([
        prisma.driver.findMany({
          where,
          include: { address: true, documents: true, drivingLicence: true, vehicles: { select: { id: true } }, user: { select: { isActive: true } } },
          orderBy: { createdAt: 'desc' },
          skip,
          take,
        }),
        prisma.driver.count({ where }),
      ]);

      res.json({ success: true, data: { drivers, total, page: skip / take + 1, pages: Math.ceil(total / take) } });
    } catch { res.status(500).json({ success: false, error: 'Failed to fetch drivers' }); }
  };

  getDriver = async (req: Request, res: Response): Promise<void> => {
    try {
      const driver = await prisma.driver.findUnique({
        where: { id: String(req.params.id) },
        include: {
          address: true,
          drivingExperience: true,
          drivingLicence: true,
          emergencyContact: true,
          documents: { orderBy: { uploadedAt: 'asc' } },
          vehicles: true,
          employments: { orderBy: { createdAt: 'desc' } },
          user: { select: { id: true, email: true, phone: true, language: true, createdAt: true, role: true, isActive: true } },
        },
      });
      if (!driver) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
      res.json({ success: true, data: driver });
    } catch { res.status(500).json({ success: false, error: 'Failed to fetch driver' }); }
  };

  /* ── Admin adds a driver directly. The driver then logs in with this phone number (OTP). ── */
  createDriver = async (req: Request, res: Response): Promise<void> => {
    try {
      const phone = String(req.body?.phone ?? '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
      const firstName = String(req.body?.firstName ?? '').trim();
      const lastName = String(req.body?.lastName ?? '').trim();
      const dob = req.body?.dateOfBirth ? new Date(req.body.dateOfBirth) : null;
      const registrationType = req.body?.registrationType === 'DRIVER_WITH_VEHICLE' ? 'DRIVER_WITH_VEHICLE' : 'DRIVER_ONLY';
      const vehicleTypes: string[] = Array.isArray(req.body?.vehicleTypes)
        ? req.body.vehicleTypes.filter((v: unknown) => VEHICLE_TYPES.includes(String(v))) : [];

      if (!/^[6-9]\d{9}$/.test(phone)) { res.status(400).json({ success: false, error: 'Enter a valid 10-digit mobile number' }); return; }
      if (firstName.length < 2 || !lastName) { res.status(400).json({ success: false, error: 'First and last name are required' }); return; }
      if (dob && Number.isNaN(dob.getTime())) { res.status(400).json({ success: false, error: 'Invalid date of birth' }); return; }
      if (dob && !isAdult(dob)) { res.status(400).json({ success: false, error: `The driver can be registered from ${adultFrom(dob).toISOString().slice(0, 10)}, when they turn 18` }); return; }
      if (vehicleTypes.length === 0) { res.status(400).json({ success: false, error: 'Select at least one vehicle type' }); return; }

      const user = await prisma.user.create({
        data: {
          phone, role: 'DRIVER',
          driver: {
            create: {
              firstName, lastName, fullName: `${firstName} ${lastName}`, dateOfBirth: dob,
              mobileNumber: phone, registrationType, vehicleTypes, createdByAdmin: true,
              registrationId: `RW-${Date.now()}`,
            },
          },
        },
        include: { driver: true },
      });
      await prisma.notification.create({
        data: {
          driverId: user.driver!.id,
          title: 'Welcome to RajWorthman!',
          message: 'Our team created your account. Complete the remaining steps on your home screen to get verified.',
          type: 'REGISTRATION',
        },
      });
      await prisma.auditLog.create({
        data: { userId: req.user!.userId, action: 'CREATE_DRIVER', entity: 'Driver', entityId: user.driver!.id, ipAddress: req.ip },
      });
      res.status(201).json({ success: true, data: user.driver });
    } catch (e) {
      if ((e as { code?: string })?.code === 'P2002') { res.status(409).json({ success: false, error: 'This mobile number is already registered' }); return; }
      console.error(e);
      res.status(500).json({ success: false, error: 'Could not create driver' });
    }
  };

  /* ── Overall driver status (approve / reject / ask to resubmit) ── */
  updateStatus = async (req: Request, res: Response): Promise<void> => {
    try {
      const { status, rejectionReason } = req.body ?? {};
      const allowed = ['UNDER_REVIEW', 'APPROVED', 'REJECTED', 'RESUBMISSION_REQUIRED'];
      if (!allowed.includes(status)) { res.status(400).json({ success: false, error: 'Invalid status' }); return; }
      if ((status === 'REJECTED' || status === 'RESUBMISSION_REQUIRED') && !String(rejectionReason ?? '').trim()) {
        res.status(400).json({ success: false, error: 'Please give a reason' }); return;
      }

      const driver = await prisma.driver.update({ where: { id: String(req.params.id) }, data: { verificationStatus: status } });

      // Approving the driver also accepts any documents and vehicles still waiting
      if (status === 'APPROVED') {
        await prisma.driverDocument.updateMany({ where: { driverId: driver.id, verificationStatus: { in: ['PENDING', 'UNDER_REVIEW'] } }, data: { verificationStatus: 'VERIFIED' } });
        await prisma.vehicle.updateMany({ where: { driverId: driver.id, verificationStatus: { in: ['PENDING', 'UNDER_REVIEW'] } }, data: { verificationStatus: 'VERIFIED' } });
      }

      await notify(
        { driverId: driver.id },
        STATUS_TITLES[status] ?? 'Registration update',
        status === 'APPROVED'
          ? 'Congratulations! Your profile is verified. You can now receive work.'
          : status === 'UNDER_REVIEW'
          ? 'Our team has started checking your documents.'
          : `${rejectionReason}`,
        status === 'APPROVED' ? 'APPROVAL' : status === 'UNDER_REVIEW' ? 'REGISTRATION' : 'REJECTION',
        '/driver',
      );
      await prisma.auditLog.create({
        data: { userId: req.user!.userId, action: `DRIVER_${status}`, entity: 'Driver', entityId: driver.id, metadata: { rejectionReason }, ipAddress: req.ip },
      });

      res.json({ success: true, data: driver });
    } catch { res.status(500).json({ success: false, error: 'Failed to update status' }); }
  };

  /* ── Accept or reject one document. Rejecting asks the driver to upload it again. ── */
  reviewDocument = async (req: Request, res: Response): Promise<void> => {
    try {
      const { status, reason } = req.body ?? {};
      if (!['VERIFIED', 'RESUBMISSION_REQUIRED'].includes(status)) { res.status(400).json({ success: false, error: 'Invalid status' }); return; }
      if (status === 'RESUBMISSION_REQUIRED' && !String(reason ?? '').trim()) {
        res.status(400).json({ success: false, error: 'Tell the driver what is wrong with the document' }); return;
      }
      const doc = await prisma.driverDocument.update({
        where: { id: String(req.params.id) },
        data: { verificationStatus: status, rejectionReason: status === 'VERIFIED' ? null : String(reason).trim() },
      });

      // The RC book verifies the driver's own vehicle
      if (doc.documentType === 'RC_BOOK') {
        await prisma.vehicle.updateMany({ where: { driverId: doc.driverId }, data: { verificationStatus: status === 'VERIFIED' ? 'VERIFIED' : 'RESUBMISSION_REQUIRED' } });
      }

      const label = DOC_LABELS[doc.documentType] ?? doc.documentType;
      if (status === 'RESUBMISSION_REQUIRED') {
        await prisma.driver.update({ where: { id: doc.driverId }, data: { verificationStatus: 'RESUBMISSION_REQUIRED' } });
        await notify({ driverId: doc.driverId }, `Upload your ${label} again`, String(reason).trim(), 'DOCUMENT', '/driver');
      } else {
        await notify({ driverId: doc.driverId }, `${label} verified`, `Your ${label} has been accepted.`, 'DOCUMENT', '/driver');
      }
      await prisma.auditLog.create({
        data: { userId: req.user!.userId, action: `DOCUMENT_${status}`, entity: 'DriverDocument', entityId: doc.id, metadata: { reason }, ipAddress: req.ip },
      });
      res.json({ success: true, data: doc });
    } catch { res.status(500).json({ success: false, error: 'Failed to update document' }); }
  };

  /* ── Fleet owners ── */
  getFleetOwners = async (req: Request, res: Response): Promise<void> => {
    try {
      const { status, search } = req.query as Record<string, string>;
      const where: Prisma.FleetOwnerWhereInput = {};
      if (status === 'vehicles') where.vehicles = { some: { verificationStatus: { in: ['PENDING', 'UNDER_REVIEW'] } } };
      else if (status === 'pending') where.verificationStatus = { in: ['SUBMITTED', 'UNDER_REVIEW'] };
      else if (status) where.verificationStatus = status as Prisma.EnumVerificationStatusFilter['equals'];
      if (search) {
        where.OR = [
          { firstName: { contains: search, mode: 'insensitive' } },
          { lastName: { contains: search, mode: 'insensitive' } },
          { companyName: { contains: search, mode: 'insensitive' } },
          { mobileNumber: { contains: search } },
        ];
      }
      const owners = await prisma.fleetOwner.findMany({
        where, orderBy: { createdAt: 'desc' }, take: 200,
        include: { _count: { select: { vehicles: true } }, vehicles: { where: { verificationStatus: { in: ['PENDING', 'UNDER_REVIEW'] } }, select: { id: true } }, user: { select: { isActive: true } } },
      });
      res.json({ success: true, data: owners });
    } catch { res.status(500).json({ success: false, error: 'Failed to fetch fleet owners' }); }
  };

  getFleetOwner = async (req: Request, res: Response): Promise<void> => {
    const owner = await prisma.fleetOwner.findUnique({
      where: { id: String(req.params.id) },
      include: {
        vehicles: { orderBy: { createdAt: 'desc' } },
        user: { select: { id: true, phone: true, language: true, createdAt: true, role: true, isActive: true } },
        subscriptions: { orderBy: { endsAt: 'desc' }, take: 1 },
        jobs: { orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, title: true, status: true, createdAt: true } },
      },
    });
    if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
    res.json({ success: true, data: owner });
  };

  updateFleetOwnerStatus = async (req: Request, res: Response): Promise<void> => {
    try {
      const { status, rejectionReason } = req.body ?? {};
      if (!['UNDER_REVIEW', 'APPROVED', 'REJECTED', 'RESUBMISSION_REQUIRED'].includes(status)) {
        res.status(400).json({ success: false, error: 'Invalid status' }); return;
      }
      if ((status === 'REJECTED' || status === 'RESUBMISSION_REQUIRED') && !String(rejectionReason ?? '').trim()) {
        res.status(400).json({ success: false, error: 'Please give a reason' }); return;
      }
      const owner = await prisma.fleetOwner.update({
        where: { id: String(req.params.id) },
        data: { verificationStatus: status, rejectionReason: status === 'APPROVED' || status === 'UNDER_REVIEW' ? null : String(rejectionReason).trim() },
      });
      if (status === 'APPROVED') {
        await prisma.fleetVehicle.updateMany({ where: { ownerId: owner.id, verificationStatus: 'PENDING' }, data: { verificationStatus: 'VERIFIED' } });
      }
      await prisma.auditLog.create({
        data: { userId: req.user!.userId, action: `FLEET_${status}`, entity: 'FleetOwner', entityId: owner.id, metadata: { rejectionReason }, ipAddress: req.ip },
      });
      res.json({ success: true, data: owner });
    } catch { res.status(500).json({ success: false, error: 'Failed to update status' }); }
  };

  /* One vehicle at a time: vehicles added after the owner was approved stay PENDING until checked here */
  reviewFleetVehicle = async (req: Request, res: Response): Promise<void> => {
    try {
      const { status, reason } = req.body ?? {};
      if (!['VERIFIED', 'RESUBMISSION_REQUIRED'].includes(status)) { res.status(400).json({ success: false, error: 'Invalid status' }); return; }
      const why = String(reason ?? '').trim().slice(0, 300);
      if (status === 'RESUBMISSION_REQUIRED' && !why) { res.status(400).json({ success: false, error: 'Tell the owner what is wrong with the vehicle' }); return; }
      const v = await prisma.fleetVehicle.findUnique({ where: { id: String(req.params.id) } });
      if (!v) { res.status(404).json({ success: false, error: 'Vehicle not found' }); return; }
      const vehicle = await prisma.fleetVehicle.update({ where: { id: v.id }, data: { verificationStatus: status } });
      await notify(
        { fleetOwnerId: v.ownerId },
        status === 'VERIFIED' ? `${v.registrationNumber} verified` : `Check ${v.registrationNumber} again`,
        status === 'VERIFIED' ? 'Your vehicle details and photos have been accepted.' : `${why} Remove the vehicle and add it again with the right details.`,
        'VEHICLE', '/fleet',
      );
      await prisma.auditLog.create({
        data: { userId: req.user!.userId, action: `FLEET_VEHICLE_${status}`, entity: 'FleetVehicle', entityId: v.id, metadata: { reason: why || null, ownerId: v.ownerId }, ipAddress: req.ip },
      });
      res.json({ success: true, data: vehicle });
    } catch { res.status(500).json({ success: false, error: 'Failed to update vehicle' }); }
  };

  /* ── Payments: cash collected offline is confirmed here ── */
  getPayments = async (req: Request, res: Response): Promise<void> => {
    try {
      const { status, method } = req.query as Record<string, string>;
      const where: Prisma.PaymentWhereInput = {};
      if (['PENDING', 'SUCCESS', 'FAILED', 'CANCELLED'].includes(status)) where.status = status as Prisma.PaymentWhereInput['status'];
      if (['CASH', 'PHONEPE'].includes(method)) where.method = method;
      const payments = await prisma.payment.findMany({
        where, orderBy: { createdAt: 'desc' }, take: 200,
        include: { owner: { select: { id: true, firstName: true, lastName: true, companyName: true, mobileNumber: true } }, subscription: { select: { startsAt: true, endsAt: true } } },
      });
      res.json({ success: true, data: payments });
    } catch { res.status(500).json({ success: false, error: 'Failed to fetch payments' }); }
  };

  decidePayment = async (req: Request, res: Response): Promise<void> => {
    try {
      const decision = req.body?.decision === 'CONFIRM' ? 'CONFIRM' : req.body?.decision === 'REJECT' ? 'REJECT' : null;
      if (!decision) { res.status(400).json({ success: false, error: 'Invalid decision' }); return; }
      const payment = await prisma.payment.findUnique({ where: { id: String(req.params.id) } });
      if (!payment) { res.status(404).json({ success: false, error: 'Payment not found' }); return; }
      if (payment.method !== 'CASH') { res.status(400).json({ success: false, error: 'Only cash payments are confirmed by hand' }); return; }
      if (payment.status !== 'PENDING') { res.status(409).json({ success: false, error: 'This payment was already handled' }); return; }
      if (decision === 'CONFIRM') {
        const sub = await activatePayment(payment.id, { confirmedBy: req.user!.userId, confirmedAt: new Date() });
        notify({ fleetOwnerId: payment.ownerId }, 'Subscription active', `Cash payment received. Your subscription is active until ${sub.endsAt.toDateString()}.`, 'PAYMENT', '/fleet/subscription');
      } else {
        await prisma.payment.update({ where: { id: payment.id }, data: { status: 'CANCELLED', confirmedBy: req.user!.userId, confirmedAt: new Date() } });
        notify({ fleetOwnerId: payment.ownerId }, 'Cash payment not confirmed', 'We could not confirm your cash payment. Please contact support or pay again.', 'PAYMENT', '/fleet/subscription');
      }
      await prisma.auditLog.create({ data: { userId: req.user!.userId, action: `PAYMENT_${decision}`, entity: 'Payment', entityId: payment.id, ipAddress: req.ip } });
      res.json({ success: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ success: false, error: 'Failed to update payment' });
    }
  };

  /* ── Seed admin user (one-time setup) ── */
  seedAdmin = async (req: Request, res: Response): Promise<void> => {
    try {
      const { email, password, secret } = req.body ?? {};
      const adminSecret = process.env.ADMIN_SETUP_SECRET;
      if (!adminSecret || secret !== adminSecret) {
        res.status(403).json({ success: false, error: 'Invalid setup secret' }); return;
      }
      if (!email || !password || String(password).length < 10) {
        res.status(400).json({ success: false, error: 'Email and a password of at least 10 characters are required' }); return;
      }
      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing) { res.status(409).json({ success: false, error: 'User already exists' }); return; }

      const passwordHash = await bcrypt.hash(password, 12);
      const user = await prisma.user.create({ data: { email, passwordHash, role: 'ADMIN' } });
      res.status(201).json({ success: true, data: { id: user.id, email: user.email, role: user.role } });
    } catch { res.status(500).json({ success: false, error: 'Seed failed' }); }
  };
}
