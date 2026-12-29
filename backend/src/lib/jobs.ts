/* Background jobs, run inside the API process every 10 minutes (and a minute after start-up).
   One API process runs on the server (PM2 fork mode), so an in-process guard is enough to stop overlapping runs. */
import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import fs from 'fs/promises';
import path from 'path';
import { notify } from './access';
import { paperReminders } from './manage';
import { config } from '../config';

const EVERY_MS = 10 * 60e3;
export const REQUEST_TTL_H = 24;
export const REMINDER_DAYS = 3;
export const TRIP_POINTS_KEEP_DAYS = 90;

const fmt = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

/* Booking requests nobody answered within 24 hours are cancelled, and both sides are told */
export const expireStaleRequests = async () => {
  const stale = await prisma.booking.findMany({
    where: { status: 'REQUESTED', createdAt: { lt: new Date(Date.now() - REQUEST_TTL_H * 3600e3) } },
    select: { id: true, ownerId: true, driverId: true, driver: { select: { fullName: true } } },
  });
  for (const b of stale) {
    // Only the job that flips the status sends the alerts (an owner may be cancelling at the same moment)
    const { count } = await prisma.booking.updateMany({ where: { id: b.id, status: 'REQUESTED' }, data: { status: 'CANCELLED', declineReason: 'No response within 24 hours' } });
    if (!count) continue;
    await notify({ fleetOwnerId: b.ownerId }, 'Booking request expired', `${b.driver.fullName} did not reply within ${REQUEST_TTL_H} hours. You can book another driver.`, 'BOOKING', `/fleet/trips/${b.id}`);
    await notify({ driverId: b.driverId }, 'Booking request expired', `A booking request expired because it was not answered within ${REQUEST_TTL_H} hours.`, 'BOOKING', `/driver/trips/${b.id}`);
  }
  return stale.length;
};

/* "Your plan ends in 3 days" once per paid period, unless a renewal is already queued after it */
export const planReminders = async (now = new Date()) => {
  const ending = await prisma.subscription.findMany({
    where: { reminderSentAt: null, endsAt: { gt: now, lte: new Date(now.getTime() + REMINDER_DAYS * 864e5) } },
    select: { id: true, ownerId: true, endsAt: true },
  });
  let sent = 0;
  for (const s of ending) {
    const renewed = await prisma.subscription.count({ where: { ownerId: s.ownerId, endsAt: { gt: s.endsAt } } });
    await prisma.subscription.update({ where: { id: s.id }, data: { reminderSentAt: now } });
    if (renewed) continue;
    await notify({ fleetOwnerId: s.ownerId }, 'Your plan ends soon', `Your RajWorthman plan ends on ${fmt(s.endsAt)}. Renew now to keep posting jobs, booking drivers and calling them.`, 'PAYMENT', '/fleet/subscription');
    sent++;
  }
  return sent;
};

/* "Your plan has ended" once, when the last paid period runs out (periods that ended over a week ago are skipped) */
export const planExpiries = async (now = new Date()) => {
  const ended = await prisma.subscription.findMany({
    where: { expiryNotifiedAt: null, endsAt: { lte: now } },
    select: { id: true, ownerId: true, endsAt: true },
  });
  let sent = 0;
  for (const s of ended) {
    await prisma.subscription.update({ where: { id: s.id }, data: { expiryNotifiedAt: now } });
    if (now.getTime() - s.endsAt.getTime() > 7 * 864e5) continue;
    const stillActive = await prisma.subscription.count({ where: { ownerId: s.ownerId, endsAt: { gt: now } } });
    if (stillActive) continue;
    await notify({ fleetOwnerId: s.ownerId }, 'Your plan has ended', 'Posting jobs, booking drivers and full phone numbers are locked until you renew.', 'PAYMENT', '/fleet/subscription');
    sent++;
  }
  return sent;
};

/* Deletes road alerts and their photo files (a photo is only removed when no other alert uses it) */
export const removeRoadAlerts = async (where: Prisma.RoadAlertWhereInput) => {
  const rows = await prisma.roadAlert.findMany({ where, select: { id: true, photoUrl: true } });
  if (!rows.length) return { count: 0 };
  const res = await prisma.roadAlert.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
  await deleteUploads(rows.map((r) => r.photoUrl));
  return res;
};
export const deleteUploads = async (urls: (string | null)[]) => {
  const dir = path.resolve(process.cwd(), config.uploadDir);
  for (const url of new Set(urls)) {
    const m = url ? /^\/uploads\/([A-Za-z0-9._-]+)$/.exec(url) : null;
    if (!m) continue;
    if (await prisma.roadAlert.count({ where: { photoUrl: url! } })) continue;
    await fs.unlink(path.join(dir, m[1])).catch(() => {});
  }
};

/* Old data that is no longer needed */
export const ROAD_ALERTS_KEEP_DAYS = 30;
export const cleanup = async (now = new Date()) => {
  const [points, otp, tokens, alerts] = await Promise.all([
    prisma.tripLocation.deleteMany({ where: { recordedAt: { lt: new Date(now.getTime() - TRIP_POINTS_KEEP_DAYS * 864e5) }, booking: { status: { not: 'IN_TRIP' } } } }),
    prisma.otpEvent.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 2 * 864e5) } } }),
    prisma.refreshToken.deleteMany({ where: { OR: [{ expiresAt: { lt: now } }, { isRevoked: true, createdAt: { lt: new Date(now.getTime() - 7 * 864e5) } }] } }),
    // Road alerts (not places) are kept 30 days after they end, for the admin's review, then removed with their photos
    removeRoadAlerts({ isPlace: false, expiresAt: { lt: new Date(now.getTime() - ROAD_ALERTS_KEEP_DAYS * 864e5) } }),
  ]);
  return { tripPoints: points.count, otpEvents: otp.count, refreshTokens: tokens.count, roadAlerts: alerts.count };
};

let running = false;
export const runJobs = async () => {
  if (running) return null;
  running = true;
  try {
    const result = {
      expiredRequests: await expireStaleRequests(),
      reminders: await planReminders(),
      expiries: await planExpiries(),
      papers: await paperReminders(),
      cleaned: await cleanup(),
    };
    const busy = result.expiredRequests || result.reminders || result.expiries || result.papers || Object.values(result.cleaned).some(Boolean);
    if (busy) console.log(`[jobs] ${new Date().toISOString()} ${JSON.stringify(result)}`);
    return result;
  } catch (e) {
    console.error('[jobs] failed', e);
    return null;
  } finally {
    running = false;
  }
};

export const startJobs = () => {
  if (process.env.DISABLE_JOBS === 'true') return;
  setTimeout(() => void runJobs(), 60e3).unref();
  setInterval(() => void runJobs(), EVERY_MS).unref();
};
