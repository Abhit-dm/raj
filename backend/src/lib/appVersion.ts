/* v0.0.6: which Android app version is out, so older apps can ask the user to update.
   "latest" is the newest RajWorthman-v<x.y.z>.apk in downloads/ (the deploy puts each released APK there);
   "minSupported" (MIN_APP_VERSION) is the oldest app that still works with this server. */
import fs from 'fs';
import path from 'path';
import type { Request, Response } from 'express';

// v0.0.5 added the driver pay to bookings: older apps can no longer book drivers
const MIN_DEFAULT = '0.0.5';
const parse = (v: string) => v.split('.').map((n) => Number(n) || 0);
export const compareVersions = (a: string, b: string) => {
  const x = parse(a), y = parse(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
};

let cache: { at: number; latest: string | null; bytes: number | null } | null = null;
const latestApk = () => {
  if (cache && Date.now() - cache.at < 5 * 60e3) return cache;
  let latest: string | null = null, bytes: number | null = null;
  try {
    const dir = path.join(process.cwd(), 'downloads');
    for (const f of fs.readdirSync(dir)) {
      const m = /^RajWorthman-v(\d+\.\d+\.\d+)\.apk$/.exec(f);
      if (m && (!latest || compareVersions(m[1], latest) > 0)) { latest = m[1]; bytes = fs.statSync(path.join(dir, f)).size; }
    }
  } catch { /* no downloads folder (local development) */ }
  cache = { at: Date.now(), latest, bytes };
  return cache;
};

/* GET /api/app/version (public) */
export const appVersion = (_req: Request, res: Response) => {
  const { latest, bytes } = latestApk();
  const min = process.env.MIN_APP_VERSION || MIN_DEFAULT;
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json({
    success: true,
    data: {
      latest: latest ?? min, minSupported: min, apkUrl: '/downloads/RajWorthman-latest.apk',
      sizeMb: bytes ? Math.round((bytes / 1048576) * 10) / 10 : null,
    },
  });
};
