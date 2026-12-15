/* Small geometry helpers for matching road alerts to a driver's route */
export type Pt = { lat: number; lng: number };

const R = 6371; // km
const rad = (d: number) => (d * Math.PI) / 180;

export const distanceKm = (a: Pt, b: Pt) => {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

/* Compass bearing a -> b, 0-360 */
export const bearing = (a: Pt, b: Pt) => {
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
};

export const angleBetween = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

/* Distance from p to the segment a-b, and how far along it p sits (0 = at a, 1 = at b). A flat projection is
   accurate enough for the few hundred km of one trip. */
export const toSegment = (p: Pt, a: Pt, b: Pt) => {
  const kx = 111.32 * Math.cos(rad(p.lat)), ky = 110.574;
  const ax = (a.lng - p.lng) * kx, ay = (a.lat - p.lat) * ky;
  const bx = (b.lng - p.lng) * kx, by = (b.lat - p.lat) * ky;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
  const cx = ax + t * dx, cy = ay + t * dy;
  return { km: Math.sqrt(cx * cx + cy * cy), t };
};

/* Roughly India (with a margin), to reject junk coordinates */
export const inIndia = (p: Pt) => p.lat >= 5 && p.lat <= 38 && p.lng >= 67 && p.lng <= 99;

export const readPoint = (lat: unknown, lng: unknown): Pt | null => {
  const p = { lat: Number(lat), lng: Number(lng) };
  return Number.isFinite(p.lat) && Number.isFinite(p.lng) && inIndia(p) ? p : null;
};
