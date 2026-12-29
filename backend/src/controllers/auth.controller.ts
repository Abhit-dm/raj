import { Prisma } from '@prisma/client';
import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { prisma } from '../lib/prisma';
import { config } from '../config';
import { generateAccessToken, generateRefreshToken, verifyRefreshToken } from '../utils/jwt';
import { adultFrom, isAdult, ROUTE_TYPES } from '../lib/access';
import { checkInvite, findReferrer, newAffiliateCode, normalizeCode } from '../lib/affiliate';

/* Indian mobile number: 10 digits starting 6-9 */
const PHONE_RE = /^[6-9]\d{9}$/;
const LANGUAGES = ['en', 'hi', 'te', 'ta', 'kn', 'ml', 'mr', 'bn', 'gu', 'pa', 'or'];
/* Display order agreed with the client (sprint 3) */
export const VEHICLE_TYPES = ['TRUCK', 'LORRY', 'TRAILER', 'TANKER', 'MINI_TRUCK', 'BUS', 'VAN', 'CRANE', 'TRACTOR', 'AMBULANCE', 'CAR', 'AUTO'];

const normalizePhone = (raw: unknown) => String(raw ?? '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');

/* Until an SMS provider is connected, OTP_TEST_MODE accepts the fixed code 1234 for every number. */
const otpIsValid = (otp: unknown) => config.otp.testMode && String(otp) === config.otp.testCode;

/* Limits per phone number, stored in the database so a restart doesn't reset them and many drivers behind one
   mobile-network IP don't block each other. */
const OTP_LIMITS = { sendCooldownS: 30, sendsPerHour: 5, failsPer15Min: 5 };
const otpEvents = (phone: string, kind: 'SEND' | 'FAIL', sinceMs: number) =>
  prisma.otpEvent.findMany({ where: { phone, kind, createdAt: { gte: new Date(Date.now() - sinceMs) } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
const retryIn = (from: Date, windowMs: number) => Math.max(1, Math.ceil((from.getTime() + windowMs - Date.now()) / 1000));

/* null when the number may try again, otherwise the seconds to wait */
const verifyLockedFor = async (phone: string) => {
  const fails = await otpEvents(phone, 'FAIL', 15 * 60e3);
  return fails.length >= OTP_LIMITS.failsPer15Min ? retryIn(fails[OTP_LIMITS.failsPer15Min - 1].createdAt, 15 * 60e3) : null;
};
const tooMany = (res: Response, seconds: number, error: string) => {
  res.setHeader('Retry-After', String(seconds));
  res.status(429).json({ success: false, error, code: 'OTP_LIMIT', retryAfter: seconds });
};

const USER_PROFILES = {
  driver: true, fleetOwner: true, affiliate: true,
  fleetStaff: { include: { owner: { select: { firstName: true, lastName: true, companyName: true } } } },
} satisfies Prisma.UserInclude;
type UserWithProfiles = NonNullable<Awaited<ReturnType<typeof findUserWithProfiles>>>;
const findUserWithProfiles = (where: { id: string } | { phone: string }) =>
  prisma.user.findUnique({ where, include: USER_PROFILES });

const publicUser = (user: UserWithProfiles) => ({
  id: user.id,
  email: user.email,
  phone: user.phone,
  role: user.role,
  language: user.language,
});

const driverSummary = (user: UserWithProfiles) => {
  const d = user.driver;
  if (!d) return null;
  return {
    id: d.id, registrationId: d.registrationId, fullName: d.fullName, firstName: d.firstName, lastName: d.lastName,
    mobileNumber: d.mobileNumber, registrationType: d.registrationType, vehicleTypes: d.vehicleTypes,
    verificationStatus: d.verificationStatus,
  };
};

const fleetSummary = (user: UserWithProfiles) => {
  const f = user.fleetOwner;
  if (!f) return null;
  return {
    id: f.id, fullName: `${f.firstName} ${f.lastName}`.trim(), firstName: f.firstName, lastName: f.lastName,
    mobileNumber: f.mobileNumber, verificationStatus: f.verificationStatus,
  };
};

const affiliateSummary = (user: UserWithProfiles) => {
  const a = user.affiliate;
  return a ? { id: a.id, fullName: a.fullName, code: a.code, verificationStatus: a.isActive ? 'APPROVED' : 'REJECTED' } : null;
};

/* Company staff (manager / accountant): they work on their owner's books */
const staffSummary = (user: UserWithProfiles) => {
  const st = user.fleetStaff;
  if (!st) return null;
  const business = st.owner.companyName || `${st.owner.firstName} ${st.owner.lastName}`.trim();
  return { id: st.id, fullName: st.name, firstName: st.name, mobileNumber: st.phone, verificationStatus: st.isActive ? 'APPROVED' : 'REJECTED', staffRole: st.role, business };
};

/* `profile` is the main profile (driver first); a "driver with fleet" account also gets `fleetProfile` */
const publicProfile = (user: UserWithProfiles) => driverSummary(user) ?? fleetSummary(user) ?? affiliateSummary(user) ?? staffSummary(user);

const issueSession = async (user: UserWithProfiles) => {
  const accessToken = generateAccessToken({ userId: user.id, email: user.email ?? '', role: user.role });
  const refreshToken = generateRefreshToken({ userId: user.id });
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 7);
  await prisma.refreshToken.create({ data: { token: refreshToken, userId: user.id, expiresAt } });
  return { accessToken, refreshToken, user: publicUser(user), profile: publicProfile(user), fleetProfile: fleetSummary(user) };
};

const signSignupToken = (phone: string) =>
  jwt.sign({ phone, purpose: 'signup' }, config.jwtSecret, { expiresIn: '30m' });

const readSignupToken = (token: unknown): string | null => {
  try {
    const payload = jwt.verify(String(token), config.jwtSecret) as { phone?: string; purpose?: string };
    return payload.purpose === 'signup' && payload.phone ? payload.phone : null;
  } catch {
    return null;
  }
};

/* YYYY-MM-DD from the date picker. Returns the date, or why it can't be used. */
const parseDob = (value: unknown): { dob: Date } | { error: string } => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ''));
  if (!m) return { error: 'Enter your date of birth' };
  const dob = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (Number.isNaN(dob.getTime()) || dob.getUTCDate() !== +m[3]) return { error: 'Enter a valid date of birth' };
  if (!isAdult(dob)) return { error: `You can register from ${adultFrom(dob).toISOString().slice(0, 10)}, when you turn 18` };
  if (Date.now() - dob.getTime() > 80 * 365.25 * 864e5) return { error: 'Enter a valid date of birth' };
  return { dob };
};

const cleanName = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);

export class AuthController {
  /* Step 1 of phone sign-in: "send" an OTP. Tells the app whether this number already has an account. */
  sendOtp = async (req: Request, res: Response): Promise<void> => {
    try {
      const phone = normalizePhone(req.body?.phone);
      if (!PHONE_RE.test(phone)) { res.status(400).json({ success: false, error: 'Enter a valid 10-digit mobile number' }); return; }
      if (!config.otp.testMode) {
        res.status(503).json({ success: false, error: 'SMS service is not configured yet' }); return;
      }
      const sends = await otpEvents(phone, 'SEND', 3600e3);
      if (sends[0] && Date.now() - sends[0].createdAt.getTime() < OTP_LIMITS.sendCooldownS * 1000) {
        const wait = retryIn(sends[0].createdAt, OTP_LIMITS.sendCooldownS * 1000);
        tooMany(res, wait, `Please wait ${wait} seconds before asking for a new OTP`); return;
      }
      if (sends.length >= OTP_LIMITS.sendsPerHour) {
        const wait = retryIn(sends[OTP_LIMITS.sendsPerHour - 1].createdAt, 3600e3);
        tooMany(res, wait, `Too many OTP requests for this number. Try again in ${Math.ceil(wait / 60)} minutes.`); return;
      }
      await prisma.otpEvent.create({ data: { phone, kind: 'SEND', ipAddress: req.ip } });
      const user = await prisma.user.findUnique({ where: { phone }, select: { role: true } });
      res.json({ success: true, data: { phone, isRegistered: !!user, role: user?.role ?? null, testMode: true } });
    } catch (e) {
      console.error(e);
      res.status(500).json({ success: false, error: 'Could not send OTP' });
    }
  };

  /* Step 2: verify the OTP. Existing users are signed in; new numbers get a short-lived sign-up token. */
  verifyOtp = async (req: Request, res: Response): Promise<void> => {
    try {
      const phone = normalizePhone(req.body?.phone);
      if (!PHONE_RE.test(phone)) { res.status(400).json({ success: false, error: 'Enter a valid 10-digit mobile number' }); return; }
      const locked = await verifyLockedFor(phone);
      if (locked) { tooMany(res, locked, `Too many wrong OTPs. Try again in ${Math.ceil(locked / 60)} minutes.`); return; }
      if (!otpIsValid(req.body?.otp)) {
        await prisma.otpEvent.create({ data: { phone, kind: 'FAIL', ipAddress: req.ip } });
        res.status(401).json({ success: false, error: 'Incorrect OTP' }); return;
      }

      const user = await findUserWithProfiles({ phone });
      if (user) {
        if (!user.isActive || user.role === 'ADMIN' || user.role === 'EMPLOYEE') { res.status(403).json({ success: false, error: 'This account cannot sign in here' }); return; }
        if (user.role === 'FLEET_STAFF') await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
        res.json({ success: true, data: { isNewUser: false, ...(await issueSession(user)) } });
        return;
      }
      res.json({ success: true, data: { isNewUser: true, signupToken: signSignupToken(phone) } });
    } catch (e) {
      console.error(e);
      res.status(500).json({ success: false, error: 'OTP verification failed' });
    }
  };

  /* Step 3 (new users): create the driver or fleet owner account with the details collected in the app. */
  signup = async (req: Request, res: Response): Promise<void> => {
    try {
      const phone = readSignupToken(req.body?.signupToken);
      if (!phone) { res.status(401).json({ success: false, error: 'Your verification expired. Please verify your number again.' }); return; }

      const role = ['DRIVER', 'FLEET_OWNER', 'DRIVER_FLEET', 'AFFILIATE'].includes(req.body?.role) ? (req.body.role as 'DRIVER' | 'FLEET_OWNER' | 'DRIVER_FLEET' | 'AFFILIATE') : null;
      const firstName = cleanName(req.body?.firstName);
      const lastName = cleanName(req.body?.lastName);
      const dobResult = parseDob(req.body?.dateOfBirth);
      const language = LANGUAGES.includes(req.body?.language) ? req.body.language : 'en';
      const permissions = typeof req.body?.permissions === 'object' && req.body.permissions ? req.body.permissions : undefined;

      if (!role) { res.status(400).json({ success: false, error: 'Choose driver, fleet owner, or driver with fleet' }); return; }
      if (firstName.length < 2 || lastName.length < 1) { res.status(400).json({ success: false, error: 'Enter your first and last name' }); return; }
      if ('error' in dobResult) { res.status(400).json({ success: false, error: dobResult.error, code: 'DOB' }); return; }
      const dob = dobResult.dob;

      if (await prisma.user.findUnique({ where: { phone } })) {
        res.status(409).json({ success: false, error: 'This number is already registered. Please log in.' }); return;
      }

      const isDriver = role === 'DRIVER' || role === 'DRIVER_FLEET';
      const isFleet = role === 'FLEET_OWNER' || role === 'DRIVER_FLEET';
      const registrationType = req.body?.registrationType === 'DRIVER_WITH_VEHICLE' ? 'DRIVER_WITH_VEHICLE' : 'DRIVER_ONLY';
      const vehicleTypes: string[] = Array.isArray(req.body?.vehicleTypes)
        ? [...new Set<string>(req.body.vehicleTypes.filter((v: unknown) => VEHICLE_TYPES.includes(String(v))))]
        : [];
      const preferredRoutes: string[] = Array.isArray(req.body?.preferredRoutes)
        ? [...new Set<string>(req.body.preferredRoutes.filter((v: unknown) => ROUTE_TYPES.includes(String(v))))]
        : [];
      if (isDriver && vehicleTypes.length === 0) { res.status(400).json({ success: false, error: 'Select at least one vehicle you can drive' }); return; }

      // Affiliates can only join through a link the super admin shared
      if (role === 'AFFILIATE') {
        const inv = await checkInvite(req.body?.inviteToken, phone);
        if (!inv.ok) { res.status(403).json({ success: false, error: inv.error, code: 'INVITE' }); return; }
        const city = typeof req.body?.city === 'string' ? req.body.city.trim().slice(0, 60) || null : null;
        const code = await newAffiliateCode();
        const created = await prisma.$transaction(async (tx) => {
          // Claim the invite first so two sign-ups can't share one link
          const claimed = await tx.affiliateInvite.updateMany({ where: { id: inv.invite.id, usedAt: null }, data: { usedAt: new Date() } });
          if (claimed.count !== 1) throw Object.assign(new Error('invite used'), { code: 'INVITE_USED' });
          const u = await tx.user.create({
            data: { phone, role, language, permissions, affiliate: { create: { code, fullName: `${firstName} ${lastName}`, city } } },
            include: USER_PROFILES,
          });
          await tx.affiliateInvite.update({ where: { id: inv.invite.id }, data: { affiliateId: u.affiliate!.id } });
          return u;
        });
        res.status(201).json({ success: true, data: await issueSession(created) });
        return;
      }

      // Optional referral code from an affiliate
      const referralCode = normalizeCode(req.body?.referralCode);
      const referrer = referralCode ? await findReferrer(referralCode) : null;
      if (referralCode && !referrer) { res.status(400).json({ success: false, error: 'This referral code is not valid. Check it or leave it empty.', code: 'REFERRAL' }); return; }

      const created = await prisma.user.create({
        data: {
          phone, role, language, permissions, referredById: referrer?.id ?? null,
          ...(isDriver ? {
            driver: {
              create: {
                firstName, lastName, fullName: `${firstName} ${lastName}`, dateOfBirth: dob,
                mobileNumber: phone, registrationType, vehicleTypes, preferredRoutes,
                registrationId: `RW-${Date.now()}`,
              },
            },
          } : {}),
          ...(isFleet ? { fleetOwner: { create: { firstName, lastName, dateOfBirth: dob, mobileNumber: phone } } } : {}),
        },
        include: USER_PROFILES,
      });
      if (created.driver) {
        await prisma.notification.create({
          data: {
            driverId: created.driver.id,
            title: 'Welcome to RajWorthman!',
            message: 'Your account is ready. Complete the remaining steps on your home screen to get verified.',
            type: 'REGISTRATION',
          },
        });
      }

      res.status(201).json({ success: true, data: await issueSession(created) });
    } catch (e) {
      if ((e as { code?: string })?.code === 'INVITE_USED') { res.status(403).json({ success: false, error: 'This invite link has already been used', code: 'INVITE' }); return; }
      if ((e as { code?: string })?.code === 'P2002') { res.status(409).json({ success: false, error: 'This number is already registered. Please log in.' }); return; }
      console.error(e);
      res.status(500).json({ success: false, error: 'Sign-up failed' });
    }
  };

  /* Sign-up screen: who a referral code belongs to */
  checkReferral = async (req: Request, res: Response): Promise<void> => {
    const ref = await findReferrer(normalizeCode(req.params.code));
    if (!ref) { res.status(404).json({ success: false, error: 'This referral code is not valid' }); return; }
    res.json({ success: true, data: { code: ref.code, name: ref.fullName } });
  };

  /* Affiliate join page: is this invite link usable? */
  checkInvite = async (req: Request, res: Response): Promise<void> => {
    const inv = await checkInvite(req.params.token);
    if (!inv.ok) { res.status(404).json({ success: false, error: inv.error }); return; }
    const p = inv.invite.phone;
    res.json({ success: true, data: { name: inv.invite.name, phoneHint: p ? `******${p.slice(-4)}` : null, expiresAt: inv.invite.expiresAt } });
  };

  /* Email + password login, kept for accounts created before phone sign-in (sprint 1). */
  login = async (req: Request, res: Response): Promise<void> => {
    try {
      const { email, password } = req.body ?? {};
      if (!email || !password) { res.status(400).json({ success: false, error: 'Email and password required' }); return; }
      const user = await prisma.user.findUnique({ where: { email }, include: USER_PROFILES });
      if (!user || !user.isActive || !user.passwordHash || user.role === 'ADMIN' || user.role === 'EMPLOYEE') {
        res.status(401).json({ success: false, error: 'Invalid credentials' }); return;
      }
      if (!(await bcrypt.compare(password, user.passwordHash))) {
        res.status(401).json({ success: false, error: 'Invalid credentials' }); return;
      }
      res.json({ success: true, data: await issueSession(user) });
    } catch (error) {
      console.error(error);
      res.status(500).json({ success: false, error: 'Login failed' });
    }
  };

  refresh = async (req: Request, res: Response): Promise<void> => {
    try {
      const { refreshToken } = req.body ?? {};
      if (!refreshToken) { res.status(400).json({ success: false, error: 'Refresh token required' }); return; }

      const stored = await prisma.refreshToken.findUnique({ where: { token: refreshToken } });
      if (!stored || stored.isRevoked || stored.expiresAt < new Date()) {
        res.status(401).json({ success: false, error: 'Invalid refresh token' }); return;
      }

      const payload = verifyRefreshToken(refreshToken);
      const user = await prisma.user.findUnique({ where: { id: payload.userId } });
      if (!user || !user.isActive) { res.status(401).json({ success: false, error: 'User not found' }); return; }

      await prisma.refreshToken.update({ where: { id: stored.id }, data: { isRevoked: true } });
      const newRefreshToken = generateRefreshToken({ userId: user.id });
      const newAccessToken = generateAccessToken({ userId: user.id, email: user.email ?? '', role: user.role });

      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 7);
      await prisma.refreshToken.create({ data: { token: newRefreshToken, userId: user.id, expiresAt } });

      res.json({ success: true, data: { accessToken: newAccessToken, refreshToken: newRefreshToken } });
    } catch {
      res.status(401).json({ success: false, error: 'Token refresh failed' });
    }
  };

  logout = async (req: Request, res: Response): Promise<void> => {
    try {
      const { refreshToken } = req.body ?? {};
      if (refreshToken) {
        await prisma.refreshToken.updateMany({ where: { token: refreshToken, userId: req.user!.userId }, data: { isRevoked: true } });
      }
      res.json({ success: true, message: 'Logged out successfully' });
    } catch {
      res.status(500).json({ success: false, error: 'Logout failed' });
    }
  };

  me = async (req: Request, res: Response): Promise<void> => {
    try {
      const user = await findUserWithProfiles({ id: req.user!.userId });
      if (!user) { res.status(404).json({ success: false, error: 'User not found' }); return; }
      res.json({ success: true, data: { user: publicUser(user), profile: publicProfile(user), fleetProfile: fleetSummary(user) } });
    } catch {
      res.status(500).json({ success: false, error: 'Failed to fetch user' });
    }
  };

  setLanguage = async (req: Request, res: Response): Promise<void> => {
    const language = req.body?.language;
    if (!LANGUAGES.includes(language)) { res.status(400).json({ success: false, error: 'Unsupported language' }); return; }
    await prisma.user.update({ where: { id: req.user!.userId }, data: { language } });
    res.json({ success: true, data: { language } });
  };
}
