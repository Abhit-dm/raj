/* v0.0.4: affiliates. The super admin creates an invite link for each affiliate (one use, 7 days). The affiliate
   then gets a referral code; drivers and fleet owners who sign up with it join the affiliate's downline. */
import crypto from 'crypto';
import { prisma } from './prisma';

export const INVITE_DAYS = 7;
// No 0/O/1/I/L so a code can be read out over the phone
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const newInviteToken = () => crypto.randomBytes(24).toString('base64url');

export const newAffiliateCode = async () => {
  for (let i = 0; i < 10; i++) {
    const code = 'RW' + Array.from(crypto.randomBytes(6), (b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
    if (!(await prisma.affiliate.findUnique({ where: { code } }))) return code;
  }
  throw new Error('Could not create a unique affiliate code');
};

export const normalizeCode = (raw: unknown) => String(raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);

/* The invite behind a link, or why it can't be used */
export const checkInvite = async (token: unknown, phone?: string) => {
  const t = String(token ?? '');
  if (!t || t.length > 64) return { ok: false as const, error: 'This invite link is not valid' };
  const invite = await prisma.affiliateInvite.findUnique({ where: { token: t } });
  if (!invite || invite.revokedAt) return { ok: false as const, error: 'This invite link is not valid' };
  if (invite.usedAt) return { ok: false as const, error: 'This invite link has already been used' };
  if (invite.expiresAt < new Date()) return { ok: false as const, error: 'This invite link has expired. Ask for a new one.' };
  if (phone && invite.phone && invite.phone !== phone) return { ok: false as const, error: 'This invite link is for a different mobile number' };
  return { ok: true as const, invite };
};

export const findReferrer = (code: string) =>
  code ? prisma.affiliate.findFirst({ where: { code, isActive: true, user: { isActive: true } }, select: { id: true, fullName: true, code: true } }) : Promise.resolve(null);

export const inviteLink = (base: string, token: string) => `${base.replace(/\/$/, '')}/partner/join/${token}`;
export const referralLink = (base: string, code: string) => `${base.replace(/\/$/, '')}/join?ref=${code}`;

/* PUBLIC_APP_URL, or the address the request came in on */
export const publicBase = (req: { protocol: string; get(name: string): string | undefined }) =>
  process.env.PUBLIC_APP_URL || `${req.protocol}://${req.get('host')}`;
