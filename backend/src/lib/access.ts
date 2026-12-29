/* Role, subscription and privacy helpers shared by the controllers. */
import { prisma } from './prisma';
import { pushConfigured, pushToUser } from './push';

export const DRIVER_ROLES = ['DRIVER', 'DRIVER_FLEET'];
export const FLEET_ROLES = ['FLEET_OWNER', 'DRIVER_FLEET'];
export const ROUTE_TYPES = ['LOCAL', 'INTERCITY', 'INTERSTATE'];

/* ₹999 a month + 18% GST, all in paise */
export const PLAN = {
  code: 'MONTHLY',
  days: 30,
  basePaise: 99900,
  gstRate: 0.18,
  get gstPaise() { return Math.round(this.basePaise * this.gstRate); },
  get totalPaise() { return this.basePaise + this.gstPaise; },
};

export const getDriverByUser = (userId: string) => prisma.driver.findUnique({ where: { userId } });
export const getOwnerByUser = (userId: string) => prisma.fleetOwner.findUnique({ where: { userId } });

/* The owner's current paid period, if any */
export const activeSubscription = (ownerId: string) =>
  prisma.subscription.findFirst({
    where: { ownerId, startsAt: { lte: new Date() }, endsAt: { gt: new Date() } },
    orderBy: { endsAt: 'desc' },
  });

export const hasActiveSubscription = async (ownerId: string) => !!(await activeSubscription(ownerId));

/* "98XXXXX543": only the last 3 digits are shown to owners without a subscription */
export const maskPhone = (phone?: string | null) => (phone ? `${'X'.repeat(Math.max(phone.length - 3, 0))}${phone.slice(-3)}` : null);

/* Bookings that tie a driver to one owner; while one exists the driver is hidden from other owners */
export const ENGAGED_STATUSES = ['ACCEPTED', 'REPORTED', 'HANDOVER_APPROVED', 'IN_TRIP'] as const;
export const OPEN_STATUSES = ['REQUESTED', ...ENGAGED_STATUSES] as const;

export const activeBookingForDriver = (driverId: string) =>
  prisma.booking.findFirst({ where: { driverId, status: { in: [...ENGAGED_STATUSES] } } });

/* Files must be ones our own upload endpoint stored (or the configured Cloudinary account). */
const CLOUDINARY = process.env.CLOUDINARY_CLOUD_NAME ? `https://res.cloudinary.com/${process.env.CLOUDINARY_CLOUD_NAME}/` : null;
export const isOwnFileUrl = (url: unknown): url is string => {
  if (typeof url !== 'string' || url.length > 500) return false;
  if (/^\/uploads\/[A-Za-z0-9._-]+$/.test(normalizeFileUrl(url))) return true;
  return !!CLOUDINARY && url.startsWith(CLOUDINARY);
};
/* Store the short /uploads/... form (no host, no signature) so links keep working if the server address changes.
   The app sends back the signed absolute links it was given. */
export const normalizeFileUrl = (url: string) =>
  /^(?:https?:\/\/[^/?#]+)?\/uploads\//.test(url)
    ? url.replace(/^https?:\/\/[^/?#]+(?=\/uploads\/)/, '').replace(/[?#].*$/, '')
    : url;

/* In-app alert, also sent to the user's phones as a push notification when Firebase is set up */
export const notify = async (to: { driverId?: string; fleetOwnerId?: string }, title: string, message: string, type: 'JOB' | 'BOOKING' | 'PAYMENT' | 'APPROVAL' | 'REJECTION' | 'DOCUMENT' | 'REGISTRATION' | 'SYSTEM' | 'ROAD_ALERT' | 'VEHICLE', link?: string) => {
  try {
    await prisma.notification.create({ data: { ...to, title, message, type, link } });
    if (!pushConfigured()) return;
    const owner = to.driverId
      ? await prisma.driver.findUnique({ where: { id: to.driverId }, select: { userId: true } })
      : to.fleetOwnerId ? await prisma.fleetOwner.findUnique({ where: { id: to.fleetOwnerId }, select: { userId: true } }) : null;
    if (owner) void pushToUser(owner.userId, title, message, link);
  } catch (e) {
    console.error('notify failed', e);
  }
};

/* Exact age check: a person becomes 18 on their 18th birthday */
export const adultFrom = (dob: Date) => new Date(Date.UTC(dob.getUTCFullYear() + 18, dob.getUTCMonth(), dob.getUTCDate()));
export const isAdult = (dob: Date, today = new Date()) => {
  const t = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
  return adultFrom(dob) <= t;
};

export const str = (v: unknown, max = 120) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');
export const isPhone = (v: string) => /^[6-9]\d{9}$/.test(v);
export const cleanPhone = (raw: unknown) => String(raw ?? '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
