/* Job posts: fleet owners post (needs a subscription), drivers browse and apply (free),
   owners accept an applicant (free), which engages that driver through a booking. */
import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { VEHICLE_TYPES } from './auth.controller';
import { linkBookedDriver } from '../lib/manage';
import {
  ROUTE_TYPES, activeBookingForDriver, getDriverByUser, getOwnerByUser, hasActiveSubscription, maskPhone, notify, str,
} from '../lib/access';

const PAY_TYPES = ['PER_TRIP', 'PER_DAY', 'PER_MONTH'];

const parseJob = (b: Record<string, unknown> | undefined) => {
  const title = str(b?.title, 80);
  const vehicleType = String(b?.vehicleType ?? '');
  const routeType = String(b?.routeType ?? '');
  const fromLocation = str(b?.fromLocation, 120);
  const toLocation = str(b?.toLocation, 120) || null;
  const startDate = new Date(String(b?.startDate ?? ''));
  const durationDays = b?.durationDays === undefined || b?.durationDays === '' || b?.durationDays === null ? null : Number(b.durationDays);
  const payAmount = Number(b?.payAmount);
  const payType = String(b?.payType ?? '');
  const driversNeeded = b?.driversNeeded === undefined || b?.driversNeeded === '' ? 1 : Number(b.driversNeeded);
  const description = str(b?.description, 1000) || null;

  if (title.length < 4) return { error: 'Enter a job title (at least 4 letters)' } as const;
  if (!VEHICLE_TYPES.includes(vehicleType)) return { error: 'Choose a vehicle type' } as const;
  if (!ROUTE_TYPES.includes(routeType)) return { error: 'Choose a route type' } as const;
  if (fromLocation.length < 2) return { error: 'Enter the starting location' } as const;
  if (routeType !== 'LOCAL' && !toLocation) return { error: 'Enter the destination' } as const;
  if (Number.isNaN(startDate.getTime())) return { error: 'Choose a start date' } as const;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  if (startDate < today) return { error: 'The start date is in the past' } as const;
  if (durationDays !== null && (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 365)) return { error: 'Enter a valid duration (1 to 365 days)' } as const;
  if (!Number.isInteger(payAmount) || payAmount < 100 || payAmount > 10_000_000) return { error: 'Enter the pay in rupees' } as const;
  if (!PAY_TYPES.includes(payType)) return { error: 'Choose how the pay is counted' } as const;
  if (!Number.isInteger(driversNeeded) || driversNeeded < 1 || driversNeeded > 100) return { error: 'Enter how many drivers you need (1 to 100)' } as const;
  return { title, vehicleType, routeType, fromLocation, toLocation, startDate, durationDays, payAmount, payType, driversNeeded, description };
};

const ownerLabel = (o: { firstName: string; lastName: string; companyName: string | null }) => o.companyName || `${o.firstName} ${o.lastName}`.trim();

export class JobController {
  /* ── Fleet owner ── */
  create = async (req: Request, res: Response): Promise<void> => {
    try {
      const owner = await getOwnerByUser(req.user!.userId);
      if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
      if (!(await hasActiveSubscription(owner.id))) {
        res.status(402).json({ success: false, error: 'Posting jobs needs an active subscription', code: 'SUBSCRIPTION_REQUIRED' }); return;
      }
      const parsed = parseJob(req.body);
      if ('error' in parsed) { res.status(400).json({ success: false, error: parsed.error }); return; }
      const job = await prisma.jobPost.create({ data: { ...parsed, ownerId: owner.id } });
      res.status(201).json({ success: true, data: job });
    } catch (e) {
      console.error(e);
      res.status(500).json({ success: false, error: 'Could not post the job' });
    }
  };

  mine = async (req: Request, res: Response): Promise<void> => {
    const owner = await getOwnerByUser(req.user!.userId);
    if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
    const jobs = await prisma.jobPost.findMany({
      where: { ownerId: owner.id },
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { applications: { where: { status: 'APPLIED' } } } }, applications: { where: { status: 'ACCEPTED' }, select: { id: true } } },
      take: 100,
    });
    res.json({
      success: true,
      data: jobs.map(({ _count, applications, ...j }) => ({ ...j, pendingApplicants: _count.applications, hired: applications.length })),
    });
  };

  setStatus = async (req: Request, res: Response): Promise<void> => {
    const owner = await getOwnerByUser(req.user!.userId);
    if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
    const status = req.body?.status === 'OPEN' ? 'OPEN' : req.body?.status === 'CLOSED' ? 'CLOSED' : null;
    if (!status) { res.status(400).json({ success: false, error: 'Invalid status' }); return; }
    if (status === 'OPEN' && !(await hasActiveSubscription(owner.id))) {
      res.status(402).json({ success: false, error: 'Re-opening a job needs an active subscription', code: 'SUBSCRIPTION_REQUIRED' }); return;
    }
    const r = await prisma.jobPost.updateMany({ where: { id: String(req.params.id), ownerId: owner.id }, data: { status } });
    if (r.count === 0) { res.status(404).json({ success: false, error: 'Job not found' }); return; }
    res.json({ success: true, data: { status } });
  };

  applicants = async (req: Request, res: Response): Promise<void> => {
    const owner = await getOwnerByUser(req.user!.userId);
    if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
    const job = await prisma.jobPost.findFirst({ where: { id: String(req.params.id), ownerId: owner.id } });
    if (!job) { res.status(404).json({ success: false, error: 'Job not found' }); return; }
    const subscribed = await hasActiveSubscription(owner.id);
    const apps = await prisma.jobApplication.findMany({
      where: { jobId: job.id, status: { not: 'WITHDRAWN' } },
      orderBy: { createdAt: 'asc' },
      include: { driver: { include: { drivingExperience: { select: { totalYears: true } } } } },
    });
    res.json({
      success: true,
      data: {
        job,
        subscribed,
        applicants: apps.map((a) => ({
          id: a.id, status: a.status, note: a.note, appliedAt: a.createdAt,
          driver: {
            id: a.driver.id, name: a.driver.fullName, photoUrl: a.driver.profilePhotoUrl,
            verified: a.driver.verificationStatus === 'APPROVED', ratingAvg: a.driver.ratingAvg, ratingCount: a.driver.ratingCount,
            experienceYears: a.driver.drivingExperience?.totalYears ?? null, vehicleTypes: a.driver.vehicleTypes,
            preferredRoutes: a.driver.preferredRoutes,
            phone: subscribed ? a.driver.mobileNumber : maskPhone(a.driver.mobileNumber),
          },
        })),
      },
    });
  };

  /* Accepting an applicant is free and engages the driver through a booking that is already accepted */
  decideApplicant = async (req: Request, res: Response): Promise<void> => {
    try {
      const owner = await getOwnerByUser(req.user!.userId);
      if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
      const decision = req.body?.decision === 'ACCEPT' ? 'ACCEPT' : req.body?.decision === 'REJECT' ? 'REJECT' : null;
      if (!decision) { res.status(400).json({ success: false, error: 'Invalid decision' }); return; }
      const app = await prisma.jobApplication.findFirst({
        where: { id: String(req.params.appId), job: { ownerId: owner.id } },
        include: { job: true, driver: true },
      });
      if (!app) { res.status(404).json({ success: false, error: 'Application not found' }); return; }
      if (app.status !== 'APPLIED') { res.status(409).json({ success: false, error: 'This application was already handled' }); return; }

      if (decision === 'REJECT') {
        await prisma.jobApplication.update({ where: { id: app.id }, data: { status: 'REJECTED' } });
        notify({ driverId: app.driverId }, 'Application not selected', `Your application for "${app.job.title}" was not selected this time.`, 'JOB', '/driver/jobs');
        res.json({ success: true, data: { status: 'REJECTED' } });
        return;
      }

      if (app.driver.verificationStatus !== 'APPROVED') { res.status(409).json({ success: false, error: 'This driver is not verified yet' }); return; }
      if (await activeBookingForDriver(app.driverId)) { res.status(409).json({ success: false, error: 'This driver is already engaged on another job' }); return; }
      const hired = await prisma.jobApplication.count({ where: { jobId: app.jobId, status: 'ACCEPTED' } });
      if (hired >= app.job.driversNeeded) { res.status(409).json({ success: false, error: 'You have already hired all the drivers this job needs' }); return; }

      const booking = await prisma.$transaction(async (tx) => {
        await tx.jobApplication.update({ where: { id: app.id }, data: { status: 'ACCEPTED' } });
        const b = await tx.booking.create({
          data: {
            ownerId: owner.id, driverId: app.driverId, jobId: app.jobId, routeType: app.job.routeType,
            pickupLocation: app.job.fromLocation, dropLocation: app.job.toLocation, startDate: app.job.startDate,
            notes: app.job.title, status: 'ACCEPTED', payAmount: app.job.payAmount, payType: app.job.payType,
          },
        });
        if (hired + 1 >= app.job.driversNeeded) await tx.jobPost.update({ where: { id: app.jobId }, data: { status: 'CLOSED' } });
        return b;
      });
      await linkBookedDriver(booking.id); // the hired driver joins the owner's driver list with the job's pay
      notify({ driverId: app.driverId }, 'You are hired!', `${ownerLabel(owner)} accepted you for "${app.job.title}". Open the trip to see details.`, 'JOB', `/driver/trips/${booking.id}`);
      res.json({ success: true, data: { status: 'ACCEPTED', bookingId: booking.id } });
    } catch (e) {
      console.error(e);
      res.status(500).json({ success: false, error: 'Could not update the application' });
    }
  };

  /* ── Driver ── */
  openJobs = async (req: Request, res: Response): Promise<void> => {
    const driver = await getDriverByUser(req.user!.userId);
    if (!driver) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
    const where: Prisma.JobPostWhereInput = { status: 'OPEN', startDate: { gte: new Date(Date.now() - 864e5) } };
    const vt = String(req.query.vehicleType ?? '');
    const rt = String(req.query.routeType ?? '');
    if (VEHICLE_TYPES.includes(vt)) where.vehicleType = vt;
    if (ROUTE_TYPES.includes(rt)) where.routeType = rt;
    if (req.query.mine === '1') where.vehicleType = { in: driver.vehicleTypes };
    // A driver never sees jobs from their own fleet (driver-with-fleet accounts)
    const ownFleet = await getOwnerByUser(req.user!.userId);
    if (ownFleet) where.ownerId = { not: ownFleet.id };
    const jobs = await prisma.jobPost.findMany({
      where, orderBy: { createdAt: 'desc' }, take: 100,
      include: {
        owner: { select: { firstName: true, lastName: true, companyName: true, city: true, verificationStatus: true } },
        applications: { where: { driverId: driver.id }, select: { status: true } },
      },
    });
    res.json({
      success: true,
      data: jobs.map(({ owner, applications, ...j }) => ({
        ...j,
        ownerName: ownerLabel(owner), ownerCity: owner.city, ownerVerified: owner.verificationStatus === 'APPROVED',
        myApplication: applications[0]?.status ?? null,
      })),
    });
  };

  apply = async (req: Request, res: Response): Promise<void> => {
    try {
      const driver = await getDriverByUser(req.user!.userId);
      if (!driver) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
      if (driver.verificationStatus !== 'APPROVED') {
        res.status(409).json({ success: false, error: 'Get your profile verified before applying for jobs', code: 'NOT_VERIFIED' }); return;
      }
      const job = await prisma.jobPost.findUnique({ where: { id: String(req.params.id) }, include: { owner: true } });
      if (!job || job.status !== 'OPEN') { res.status(404).json({ success: false, error: 'This job is no longer open' }); return; }
      if (job.owner.userId === req.user!.userId) { res.status(400).json({ success: false, error: 'You cannot apply to your own job' }); return; }
      const note = str(req.body?.note, 300) || null;
      const existing = await prisma.jobApplication.findUnique({ where: { jobId_driverId: { jobId: job.id, driverId: driver.id } } });
      if (existing && existing.status !== 'WITHDRAWN') { res.status(409).json({ success: false, error: 'You already applied for this job' }); return; }
      const app = existing
        ? await prisma.jobApplication.update({ where: { id: existing.id }, data: { status: 'APPLIED', note } })
        : await prisma.jobApplication.create({ data: { jobId: job.id, driverId: driver.id, note } });
      notify({ fleetOwnerId: job.ownerId }, 'New applicant', `${driver.fullName} applied for "${job.title}".`, 'JOB', `/fleet/jobs/${job.id}`);
      res.status(201).json({ success: true, data: app });
    } catch (e) {
      console.error(e);
      res.status(500).json({ success: false, error: 'Could not apply' });
    }
  };

  withdraw = async (req: Request, res: Response): Promise<void> => {
    const driver = await getDriverByUser(req.user!.userId);
    if (!driver) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
    const r = await prisma.jobApplication.updateMany({ where: { jobId: String(req.params.id), driverId: driver.id, status: 'APPLIED' }, data: { status: 'WITHDRAWN' } });
    if (r.count === 0) { res.status(404).json({ success: false, error: 'No pending application to withdraw' }); return; }
    res.json({ success: true });
  };

  myApplications = async (req: Request, res: Response): Promise<void> => {
    const driver = await getDriverByUser(req.user!.userId);
    if (!driver) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
    const apps = await prisma.jobApplication.findMany({
      where: { driverId: driver.id, status: { not: 'WITHDRAWN' } }, orderBy: { updatedAt: 'desc' }, take: 100,
      include: { job: { include: { owner: { select: { firstName: true, lastName: true, companyName: true } } } } },
    });
    res.json({
      success: true,
      data: apps.map((a) => ({ id: a.id, status: a.status, appliedAt: a.createdAt, job: { ...a.job, owner: undefined, ownerName: ownerLabel(a.job.owner) } })),
    });
  };
}
