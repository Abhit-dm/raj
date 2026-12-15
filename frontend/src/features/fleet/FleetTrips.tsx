/* Fleet owner side of bookings: list, and a trip screen with the driver's report photo, handover approval,
   live location on the map while the trip runs, release and rating. */
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { BadgeCheck, CheckCircle2, Route as RouteIcon, Star, Truck } from 'lucide-react';
import { Btn, EmptyState, ScreenTitle, Sheet, Spinner, TopBar } from '../../components/app/ui';
import { useToast } from '../../components/ui/Toast';
import { useT } from '../../i18n';
import { fleetService, apiError, fileUrl } from '../../services/api';
import { cn } from '../../lib/utils';
import { BookingStatusPill, ENGAGED, TripFacts, TripTimeline, type BookingStatus, type DriverBooking } from '../driver/DriverTrips';
import { CallButton, Stars } from './FleetBooking';
import { PaywallSheet } from './SubscriptionPage';

export type OwnerBooking = Omit<DriverBooking, 'owner'> & {
  driver: { id: string; name: string; photoUrl?: string | null; ratingAvg: number; ratingCount: number; experienceYears: number | null; vehicleTypes: string[]; verified: boolean; phone: string };
  subscribed: boolean;
  reportLat?: number | null; reportLng?: number | null;
  path?: { latitude: number; longitude: number; recordedAt: string }[];
};

const groupOf = (s: BookingStatus) => (s === 'REQUESTED' ? 'requests' : ENGAGED.includes(s) ? 'active' : 'past');

export const FleetTrips = () => {
  const t = useT();
  const navigate = useNavigate();
  const { data = [], isLoading } = useQuery<OwnerBooking[]>({
    queryKey: ['fleet-trips'],
    queryFn: () => fleetService.bookings().then((r) => r.data.data),
    refetchInterval: 30_000,
  });
  const label = { active: t('trips_active'), requests: t('trips_requests'), past: t('trips_past') };
  return (
    <div className="pb-6" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
      <ScreenTitle title={t('nav_trips')} />
      {isLoading ? <Spinner /> : data.length === 0 ? (
        <EmptyState icon={<RouteIcon className="h-9 w-9" />} title={t('no_trips')} />
      ) : (
        <div className="space-y-5 px-4">
          {(['active', 'requests', 'past'] as const).map((g) => {
            const items = data.filter((b) => groupOf(b.status) === g);
            if (!items.length) return null;
            return (
              <section key={g}>
                <p className="mb-2 px-1 text-[13px] font-bold uppercase tracking-wide text-slate-400">{label[g]}</p>
                <div className="space-y-2.5">
                  {items.map((b) => (
                    <button key={b.id} onClick={() => navigate(`/fleet/trips/${b.id}`)} className={cn('pressable flex w-full items-center gap-3 rounded-3xl glass glass-edge p-4 text-left shadow-card', b.status === 'REPORTED' && 'ring-2 ring-brand-orange')}>
                      {b.driver.photoUrl ? <img src={fileUrl(b.driver.photoUrl)} alt="" className="h-11 w-11 shrink-0 rounded-2xl object-cover" />
                        : <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-brand-navy font-bold text-white">{b.driver.name.charAt(0)}</span>}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-bold text-brand-navy">{b.driver.name}</span>
                        <span className="block truncate text-[13px] text-slate-500">{b.job?.title ?? b.pickupLocation}</span>
                      </span>
                      <BookingStatusPill status={b.status} />
                    </button>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};

const truckIcon = L.divIcon({
  className: '', iconSize: [40, 40], iconAnchor: [20, 20],
  html: '<div style="width:40px;height:40px;border-radius:50%;background:#E8650A;border:3px solid #fff;box-shadow:0 4px 12px rgba(0,0,0,.35);display:grid;place-items:center"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/></svg></div>',
});
const reportIcon = L.divIcon({
  className: '', iconSize: [18, 18], iconAnchor: [9, 9],
  html: '<div style="width:18px;height:18px;border-radius:50%;background:#0A1A33;border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.3)"></div>',
});

/* Map with the report point, the trip path and the latest position */
const TripMap = ({ b }: { b: OwnerBooking }) => {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const fitted = useRef(false);

  useEffect(() => {
    if (!el.current || map.current) return;
    map.current = L.map(el.current, { zoomControl: false }).setView([20.59, 78.96], 5);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    return () => { map.current?.remove(); map.current = null; fitted.current = false; };
  }, []);

  useEffect(() => {
    if (!map.current || !layer.current) return;
    layer.current.clearLayers();
    const pts: L.LatLngExpression[] = (b.path ?? []).map((p) => [p.latitude, p.longitude]);
    if (b.reportLat != null && b.reportLng != null) L.marker([b.reportLat, b.reportLng], { icon: reportIcon }).addTo(layer.current);
    if (pts.length > 1) L.polyline(pts, { color: '#E8650A', weight: 5, opacity: 0.85 }).addTo(layer.current);
    const last = b.lastLat != null && b.lastLng != null ? ([b.lastLat, b.lastLng] as [number, number]) : null;
    if (last) L.marker(last, { icon: truckIcon }).addTo(layer.current);
    const all = [...pts, ...(last ? [last] : []), ...(b.reportLat != null ? [[b.reportLat, b.reportLng!] as [number, number]] : [])];
    if (all.length && !fitted.current) {
      // The container may still be laying out: measure again before zooming to the route
      const m = map.current;
      requestAnimationFrame(() => {
        if (map.current !== m) return; // left the screen before the frame ran
        m.invalidateSize();
        m.fitBounds(L.latLngBounds(all as L.LatLngTuple[]).pad(0.3), { maxZoom: 15 });
      });
      fitted.current = true;
    } else if (last && b.status === 'IN_TRIP') {
      map.current.panTo(last, { animate: true });
    }
  }, [b]);

  return <div ref={el} className="h-64 w-full overflow-hidden rounded-3xl shadow-card" />;
};

export const FleetTripDetail = () => {
  const { id = '' } = useParams();
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState<'CANCEL' | 'RELEASE' | null>(null);
  const [rateOpen, setRateOpen] = useState(false);
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  const [paywall, setPaywall] = useState(false);

  const { data: b, isLoading } = useQuery<OwnerBooking>({
    queryKey: ['fleet-trip', id],
    queryFn: () => fleetService.booking(id).then((r) => r.data.data),
    refetchInterval: (q) => (q.state.data?.status === 'IN_TRIP' ? 10_000 : q.state.data && ENGAGED.includes(q.state.data.status) ? 15_000 : q.state.data?.status === 'REQUESTED' ? 20_000 : false),
  });

  const act = useMutation({
    mutationFn: (action: 'CANCEL' | 'APPROVE_HANDOVER' | 'RELEASE') => fleetService.bookingAction(id, action),
    onSuccess: (res) => {
      qc.setQueryData(['fleet-trip', id], (old: OwnerBooking | undefined) => ({ ...old, ...res.data.data }));
      qc.invalidateQueries({ queryKey: ['fleet-trips'] });
      setConfirm(null);
    },
    onError: (e) => toast.error(apiError(e)),
  });
  const rate = useMutation({
    mutationFn: () => fleetService.rate(id, stars, comment || undefined),
    onSuccess: () => { toast.success(t('thanks_rating')); setRateOpen(false); qc.invalidateQueries({ queryKey: ['fleet-trip', id] }); },
    onError: (e) => toast.error(apiError(e)),
  });

  if (isLoading || !b) return <><TopBar /><Spinner /></>;
  const showMap = b.reportLat != null || b.lastLat != null;

  return (
    <>
      <TopBar title={b.driver.name} right={<BookingStatusPill status={b.status} />} />
      <div className="space-y-4 px-4 pb-8">
        <div className="flex items-center gap-3 rounded-3xl glass glass-edge p-4 shadow-card">
          {b.driver.photoUrl ? <img src={fileUrl(b.driver.photoUrl)} alt="" className="h-14 w-14 rounded-2xl object-cover" />
            : <span className="grid h-14 w-14 place-items-center rounded-2xl bg-brand-navy text-[20px] font-bold text-white">{b.driver.name.charAt(0)}</span>}
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1 text-[16px] font-bold text-brand-navy">{b.driver.name}{b.driver.verified && <BadgeCheck className="h-4 w-4 text-brand-orange" />}</p>
            <Stars avg={b.driver.ratingAvg} count={b.driver.ratingCount} />
          </div>
          <CallButton phone={b.driver.phone} masked={!b.subscribed} onLocked={() => setPaywall(true)} />
        </div>

        {showMap && (
          <section className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <p className="flex items-center gap-2 text-[15px] font-bold text-brand-navy">
                {b.status === 'IN_TRIP' && <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-emerald-500" />}
                {t('live_location')}
              </p>
              {b.lastLocationAt && <span className="text-[12px] text-slate-400">{t('last_update', { t: formatDistanceToNow(new Date(b.lastLocationAt), { addSuffix: true }) })}</span>}
            </div>
            <TripMap b={b} />
          </section>
        )}

        {b.status === 'REPORTED' && (
          <div className="overflow-hidden rounded-3xl glass glass-edge shadow-card ring-2 ring-brand-orange">
            {b.reportPhotoUrl && <img src={fileUrl(b.reportPhotoUrl)} alt="" className="h-52 w-full object-cover" />}
            <div className="p-4">
              <p className="text-[15px] font-bold text-brand-navy">{t('driver_reported')}</p>
              {b.reportedAt && <p className="text-[12.5px] text-slate-500">{formatDistanceToNow(new Date(b.reportedAt), { addSuffix: true })}</p>}
              <Btn className="mt-3" loading={act.isPending} onClick={() => act.mutate('APPROVE_HANDOVER')}><CheckCircle2 className="h-5 w-5" /> {t('approve_handover')}</Btn>
            </div>
          </div>
        )}
        {b.status !== 'REPORTED' && b.reportPhotoUrl && <img src={fileUrl(b.reportPhotoUrl)} alt="" className="h-40 w-full rounded-3xl object-cover shadow-card" />}

        <div className="rounded-3xl glass glass-edge p-4 shadow-card"><TripFacts b={b} /></div>
        {(ENGAGED.includes(b.status) || b.status === 'COMPLETED') && <div className="rounded-3xl glass glass-edge p-4 shadow-card"><TripTimeline b={b} /></div>}

        {b.status === 'COMPLETED' && b.startedAt && !b.rating && (
          <Btn onClick={() => setRateOpen(true)}><Star className="h-5 w-5" /> {t('rate_driver')}</Btn>
        )}
        {b.rating && (
          <div className="rounded-3xl glass glass-edge p-4 shadow-card">
            <p className="text-[22px] text-amber-400">{'★'.repeat(b.rating.stars)}<span className="text-slate-200">{'★'.repeat(5 - b.rating.stars)}</span></p>
            {b.rating.comment && <p className="mt-1 text-[14px] text-slate-600">“{b.rating.comment}”</p>}
          </div>
        )}
        {(b.status === 'DECLINED' || b.status === 'CANCELLED') && b.declineReason && <p className="rounded-2xl bg-slate-100 p-3 text-[13.5px] text-slate-600">{b.declineReason}</p>}

        {ENGAGED.includes(b.status) && <Btn variant="dark" onClick={() => setConfirm('RELEASE')}><Truck className="h-5 w-5" /> {t('release_driver')}</Btn>}
        {['REQUESTED', 'ACCEPTED', 'REPORTED'].includes(b.status) && <Btn variant="danger" size="md" className="w-full" onClick={() => setConfirm('CANCEL')}>{t('cancel_booking')}</Btn>}
      </div>

      <Sheet open={!!confirm} onClose={() => setConfirm(null)} title={confirm === 'RELEASE' ? t('release_driver') : t('cancel_booking')}>
        <p className="mb-5 text-[15px] text-slate-600">{t('delete_confirm')}</p>
        <div className="grid grid-cols-2 gap-3">
          <Btn variant="outline" onClick={() => setConfirm(null)}>{t('back')}</Btn>
          <Btn variant={confirm === 'CANCEL' ? 'danger' : 'primary'} loading={act.isPending} onClick={() => confirm && act.mutate(confirm)}>{confirm === 'RELEASE' ? t('release_driver') : t('cancel_booking')}</Btn>
        </div>
      </Sheet>

      <Sheet open={rateOpen} onClose={() => setRateOpen(false)} title={t('rate_driver')}>
        <div className="mb-4 flex justify-center gap-2">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} aria-label={`${n}`} onClick={() => setStars(n)} className="pressable">
              <Star className={cn('h-11 w-11', n <= stars ? 'fill-amber-400 text-amber-400' : 'text-slate-300')} />
            </button>
          ))}
        </div>
        <textarea rows={3} placeholder={t('rating_comment')} value={comment} onChange={(e) => setComment(e.target.value.slice(0, 300))}
          className="w-full rounded-2xl border-2 border-slate-200 p-3 text-[15px] outline-none focus:border-brand-orange" />
        <Btn className="mt-4" disabled={!stars} loading={rate.isPending} onClick={() => rate.mutate()}>{t('submit')}</Btn>
      </Sheet>
      <PaywallSheet open={paywall} onClose={() => setPaywall(false)} />
    </>
  );
};
