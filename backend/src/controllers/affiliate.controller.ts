/* v0.0.4: affiliates. Super admin: invite links, list, downline. Affiliate (partner app): own code and downline. */
import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { cleanPhone, isPhone, str } from '../lib/access';
import { INVITE_DAYS, inviteLink, newInviteToken, publicBase, referralLink } from '../lib/affiliate';

const bad = (res: Response, error: string, status = 400) => { res.status(status).json({ success: false, error }); };

/* One row per referred user, with where they are in their journey */
const downlineSelect = {
  id: true, phone: true, role: true, isActive: true, createdAt: true,
  driver: { select: { id: true, fullName: true, verificationStatus: true, isAvailable: true, locationUpdatedAt: true, currentRoute: true, address: { select: { district: true, state: true } }, _count: { select: { bookings: { where: { status: 'COMPLETED' as const } } } } } },
  fleetOwner: { select: { id: true, firstName: true, lastName: true, companyName: true, verificationStatus: true, city: true, subscriptions: { select: { endsAt: true }, orderBy: { endsAt: 'desc' as const }, take: 1 } } },
} satisfies Prisma.UserSelect;
type DownlineUser = Prisma.UserGetPayload<{ select: typeof downlineSelect }>;

const ACTIVE_TRIP = ['ACCEPTED', 'REPORTED', 'HANDOVER_APPROVED', 'IN_TRIP'] as const;

const downlineView = (u: DownlineUser, onTrip: Set<string>, now = new Date()) => {
  const d = u.driver, f = u.fleetOwner;
  const subscribedUntil = f?.subscriptions[0]?.endsAt ?? null;
  // One stage per user, so the affiliate knows who to follow up with
  const status = !u.isActive ? 'DEACTIVATED'
    : d ? d.verificationStatus
    : f ? f.verificationStatus : 'REGISTERED';
  return {
    id: u.id, role: u.role, joinedAt: u.createdAt, phone: u.phone, status,
    name: d?.fullName || (f ? (f.companyName || `${f.firstName} ${f.lastName}`) : '') || 'New user',
    place: d?.address ? [d.address.district, d.address.state].filter(Boolean).join(', ') : f?.city ?? null,
    driver: d ? {
      online: d.isAvailable && !!d.locationUpdatedAt && now.getTime() - d.locationUpdatedAt.getTime() < 30 * 60e3,
      lastSeenAt: d.locationUpdatedAt, onTrip: onTrip.has(d.id), tripsDone: d._count.bookings, drivingNow: d.currentRoute,
    } : null,
    fleet: f ? { subscribed: !!subscribedUntil && subscribedUntil > now, subscribedUntil } : null,
  };
};

const loadDownline = async (affiliateId: string) => {
  const users = await prisma.user.findMany({ where: { referredById: affiliateId }, orderBy: { createdAt: 'desc' }, select: downlineSelect });
  const driverIds = users.map((u) => u.driver?.id).filter((x): x is string => !!x);
  const trips = driverIds.length
    ? await prisma.booking.findMany({ where: { driverId: { in: driverIds }, status: { in: [...ACTIVE_TRIP] } }, select: { driverId: true } })
    : [];
  const onTrip = new Set(trips.map((t) => t.driverId));
  return users.map((u) => downlineView(u, onTrip));
};

const summarize = (rows: ReturnType<typeof downlineView>[]) => ({
  total: rows.length,
  drivers: rows.filter((r) => r.driver).length,
  fleetOwners: rows.filter((r) => r.fleet).length,
  approved: rows.filter((r) => r.status === 'APPROVED').length,
  subscribed: rows.filter((r) => r.fleet?.subscribed).length,
  onTrip: rows.filter((r) => r.driver?.onTrip).length,
  thisMonth: rows.filter((r) => r.joinedAt >= new Date(new Date().getFullYear(), new Date().getMonth(), 1)).length,
});

export class AffiliateController {
  /* ── Super admin ── */
  list = async (_req: Request, res: Response): Promise<void> => {
    const affiliates = await prisma.affiliate.findMany({
      orderBy: { createdAt: 'desc' },
      include: { user: { select: { id: true, phone: true, isActive: true } }, _count: { select: { referrals: true } } },
    });
    const approved = await prisma.user.groupBy({
      by: ['referredById'],
      where: { referredById: { in: affiliates.map((a) => a.id) }, OR: [{ driver: { verificationStatus: 'APPROVED' } }, { fleetOwner: { verificationStatus: 'APPROVED' } }] },
      _count: { _all: true },
    });
    const approvedBy = new Map(approved.map((a) => [a.referredById, a._count._all]));
    res.json({
      success: true,
      data: affiliates.map((a) => ({
        id: a.id, code: a.code, fullName: a.fullName, city: a.city, phone: a.user.phone, userId: a.user.id,
        isActive: a.isActive && a.user.isActive, createdAt: a.createdAt, referrals: a._count.referrals, approved: approvedBy.get(a.id) ?? 0,
      })),
    });
  };

  get = async (req: Request, res: Response): Promise<void> => {
    const a = await prisma.affiliate.findUnique({ where: { id: String(req.params.id) }, include: { user: { select: { id: true, phone: true, isActive: true } } } });
    if (!a) { bad(res, 'Affiliate not found', 404); return; }
    const rows = await loadDownline(a.id);
    res.json({
      success: true,
      data: {
        affiliate: { id: a.id, code: a.code, fullName: a.fullName, city: a.city, phone: a.user.phone, userId: a.user.id, isActive: a.isActive && a.user.isActive, createdAt: a.createdAt, link: referralLink(publicBase(req), a.code) },
        summary: summarize(rows), downline: rows,
      },
    });
  };

  setActive = async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    const isActive = req.body?.isActive === true;
    const a = await prisma.affiliate.findUnique({ where: { id } });
    if (!a) { bad(res, 'Affiliate not found', 404); return; }
    await prisma.affiliate.update({ where: { id }, data: { isActive } });
    await prisma.auditLog.create({ data: { userId: req.staff!.id, action: isActive ? 'AFFILIATE_ENABLED' : 'AFFILIATE_DISABLED', entity: 'Affiliate', entityId: id, ipAddress: req.ip } });
    res.json({ success: true, data: { isActive } });
  };

  invites = async (req: Request, res: Response): Promise<void> => {
    const invites = await prisma.affiliateInvite.findMany({ orderBy: { createdAt: 'desc' }, take: 100, include: { affiliate: { select: { id: true, fullName: true, code: true } } } });
    const base = publicBase(req);
    const now = new Date();
    res.json({
      success: true,
      data: invites.map((i) => ({
        id: i.id, name: i.name, phone: i.phone, createdAt: i.createdAt, expiresAt: i.expiresAt, usedAt: i.usedAt, affiliate: i.affiliate,
        status: i.revokedAt ? 'REVOKED' : i.usedAt ? 'USED' : i.expiresAt < now ? 'EXPIRED' : 'OPEN',
        // The link is only shown while it can still be used
        link: !i.revokedAt && !i.usedAt && i.expiresAt >= now ? inviteLink(base, i.token) : null,
      })),
    });
  };

  createInvite = async (req: Request, res: Response): Promise<void> => {
    const name = str(req.body?.name, 60) || null;
    const phoneRaw = cleanPhone(req.body?.phone);
    if (phoneRaw && !isPhone(phoneRaw)) { bad(res, 'Enter a valid 10-digit mobile number, or leave it empty'); return; }
    if (phoneRaw && await prisma.user.findUnique({ where: { phone: phoneRaw } })) { bad(res, 'This number already has an account', 409); return; }
    const invite = await prisma.affiliateInvite.create({
      data: { token: newInviteToken(), name, phone: phoneRaw || null, createdById: req.staff!.id, expiresAt: new Date(Date.now() + INVITE_DAYS * 86400e3) },
    });
    await prisma.auditLog.create({ data: { userId: req.staff!.id, action: 'AFFILIATE_INVITE_CREATED', entity: 'AffiliateInvite', entityId: invite.id, metadata: { name, phone: phoneRaw || null }, ipAddress: req.ip } });
    res.status(201).json({ success: true, data: { id: invite.id, link: inviteLink(publicBase(req), invite.token), expiresAt: invite.expiresAt } });
  };

  revokeInvite = async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    const r = await prisma.affiliateInvite.updateMany({ where: { id, usedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!r.count) { bad(res, 'This invite is already used or revoked', 409); return; }
    await prisma.auditLog.create({ data: { userId: req.staff!.id, action: 'AFFILIATE_INVITE_REVOKED', entity: 'AffiliateInvite', entityId: id, ipAddress: req.ip } });
    res.json({ success: true });
  };

  /* ── Affiliate's own app ── */
  private mine = (req: Request) => prisma.affiliate.findUnique({ where: { userId: req.user!.userId } });

  me = async (req: Request, res: Response): Promise<void> => {
    const a = await this.mine(req);
    if (!a) { bad(res, 'Affiliate profile not found', 404); return; }
    const rows = await loadDownline(a.id);
    res.json({
      success: true,
      data: {
        id: a.id, code: a.code, fullName: a.fullName, city: a.city, isActive: a.isActive, createdAt: a.createdAt,
        link: referralLink(publicBase(req), a.code), summary: summarize(rows), recent: rows.slice(0, 5),
      },
    });
  };

  downline = async (req: Request, res: Response): Promise<void> => {
    const a = await this.mine(req);
    if (!a) { bad(res, 'Affiliate profile not found', 404); return; }
    const rows = await loadDownline(a.id);
    res.json({ success: true, data: { summary: summarize(rows), downline: rows } });
  };
}
