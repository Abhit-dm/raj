/* Uploaded files (driver documents, licences, trip photos) are private. The database keeps the short
   "/uploads/<name>" path; every API response signs those paths with an expiry, and /uploads only serves a
   file when the signature is valid. Links stay the same for a 6-hour window so images stay cached. */
import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config';

const KEY = crypto.createHash('sha256').update(`uploads:${config.jwtSecret}`).digest();
const WINDOW_S = 6 * 3600;
const VALID_S = 24 * 3600;

const sign = (name: string, exp: number) =>
  crypto.createHmac('sha256', KEY).update(`${name}:${exp}`).digest('base64url').slice(0, 32);

/* "/uploads/abc.jpg" (optionally with an old query string or a host in front) -> signed path */
const UPLOAD_RE = /^((?:https?:\/\/[^/?#]+)?\/uploads\/)([A-Za-z0-9._-]+)(?:\?[^#]*)?$/;

export const signFileUrl = (url: string, now = Date.now()) => {
  const m = UPLOAD_RE.exec(url);
  if (!m) return url;
  const exp = Math.ceil(now / 1000 / WINDOW_S) * WINDOW_S + VALID_S;
  // Always relative: the app adds its own API address, so old links saved with http://<ip> still load over https
  return `/uploads/${m[2]}?e=${exp}&s=${sign(m[2], exp)}`;
};

export const verifyFileSignature = (name: string, e: unknown, s: unknown) => {
  const exp = Number(e);
  if (!Number.isInteger(exp) || exp * 1000 < Date.now() || typeof s !== 'string') return false;
  const want = Buffer.from(sign(name, exp));
  const got = Buffer.from(s);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
};

/* Walks a JSON payload and signs every upload path in it */
const signDeep = (v: unknown, depth = 0): unknown => {
  if (depth > 12) return v;
  if (typeof v === 'string') return v.includes('/uploads/') ? signFileUrl(v) : v;
  if (Array.isArray(v)) return v.map((x) => signDeep(x, depth + 1));
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = signDeep(x, depth + 1);
    return out;
  }
  return v;
};

/* Express middleware: sign upload paths in every res.json() */
export const signUploadsInResponses = (_req: Request, res: Response, next: NextFunction) => {
  const json = res.json.bind(res);
  res.json = (body?: unknown) => json(signDeep(body));
  next();
};

/* Express middleware in front of the static /uploads folder */
export const requireFileSignature = (req: Request, res: Response, next: NextFunction) => {
  const name = decodeURIComponent(req.path.replace(/^\//, ''));
  if (!/^[A-Za-z0-9._-]+$/.test(name) || !verifyFileSignature(name, req.query.e, req.query.s)) {
    res.status(403).json({ success: false, error: 'This file link has expired. Reload the page.' });
    return;
  }
  res.setHeader('Cache-Control', 'private, max-age=21600');
  next();
};
