/* Driver side of a booking: request → accept → report at vehicle (photo + location) → owner approves → trip (live location) → end */
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, formatDistanceToNow } from 'date-fns';
import { BadgeCheck, CalendarDays, Camera, CheckCircle2, Hourglass, IndianRupee, MapPin, Navigation, Phone, Receipt, Route as RouteIcon, Truck, Wallet, X } from 'lucide-react';
import { Btn, EmptyState, ScreenTitle, Sheet, Spinner, StatusPill, TopBar } from '../../components/app/ui';
import { PhotoPicker } from '../../components/app/PhotoPicker';
import { useToast } from '../../components/ui/Toast';
import { useT, type TranslationKey } from '../../i18n';
import { driverService, apiError, fileUrl } from '../../services/api';
import { uploadDocument } from '../../services/cloudinary';
import { getPosition } from '../../lib/device';
import { routeKey, vehicleKey } from '../../config/vehicles';
import { cn } from '../../lib/utils';
import { BillSheet } from '../manage/shared';

export type BookingStatus = 'REQUESTED' | 'DECLINED' | 'CANCELLED' | 'ACCEPTED' | 'REPORTED' | 'HANDOVER_APPROVED' | 'IN_TRIP' | 'COMPLETED';
type BookingBase = {
  id: string; status: BookingStatus; routeType: string; pickupLocation: string; dropLocation?: string | null; startDate: string;
  payAmount?: number | null; payType?: string | null;
  notes?: string | null; declineReason?: string | null; reportPhotoUrl?: string | null; reportedAt?: string | null;
  handoverApprovedAt?: string | null; startedAt?: string | null; completedAt?: string | null; completedBy?: string | null;
  lastLat?: number | null; lastLng?: number | null; lastLocationAt?: string | null; createdAt: string;
  vehicle: { id: string; registrationNumber: string; vehicleType: string; manufacturer: string; model: string; photo: string | null } | null;
  job: { id: string; title: string } | null; rating: { stars: number; comment?: string | null } | null;
};
export type DriverBooking = BookingBase & { owner: { id: string; name: string; city?: string | null; verified: boolean; phone: string } };

export const ENGAGED: BookingStatus[] = ['ACCEPTED', 'REPORTED', 'HANDOVER_APPROVED', 'IN_TRIP'];

export const statusPillKey = (s: BookingStatus) =>
  s === 'COMPLETED' ? 'APPROVED' : s === 'DECLINED' || s === 'CANCELLED' ? 'REJECTED' : s === 'REQUESTED' ? 'PENDING' : s === 'IN_TRIP' ? 'UNDER_REVIEW' : 'SUBMITTED';

export const BookingStatusPill = ({ status }: { status: BookingStatus }) => {
  const t = useT();
  return <StatusPill status={statusPillKey(status)} label={t(`booking_status_${status}` as TranslationKey)} />;
};

/* The 5 steps, shown as a vertical timeline on both sides */
export const TripTimeline = ({ b }: { b: BookingBase }) => {
  const t = useT();
  const steps: { key: TranslationKey; at?: string | null; done: boolean }[] = [
    { key: 'booking_status_ACCEPTED', at: null, done: ENGAGED.includes(b.status) || b.status === 'COMPLETED' },
    { key: 'booking_status_REPORTED', at: b.reportedAt, done: !!b.reportedAt },
    { key: 'booking_status_HANDOVER_APPROVED', at: b.handoverApprovedAt, done: !!b.handoverApprovedAt },
    { key: 'booking_status_IN_TRIP', at: b.startedAt, done: !!b.startedAt },
    { key: 'booking_status_COMPLETED', at: b.completedAt, done: b.status === 'COMPLETED' },
  ];
  return (
    <ol className="space-y-0">
      {steps.map((s, i) => (
        <li key={s.key} className="flex gap-3">
          <div className="flex flex-col items-center">
            <span className={cn('grid h-6 w-6 place-items-center rounded-full', s.done ? 'bg-emerald-500 text-white' : 'border-2 border-slate-300 bg-white')}>
              {s.done && <CheckCircle2 className="h-4 w-4" />}
            </span>
            {i < steps.length - 1 && <span className={cn('w-0.5 flex-1', s.done ? 'bg-emerald-400' : 'bg-slate-200')} style={{ minHeight: 18 }} />}
          </div>
          <div className="pb-3">
            <p className={cn('text-[14px] font-semibold', s.done ? 'text-brand-navy' : 'text-slate-400')}>{t(s.key)}</p>
            {s.at && <p className="text-[12px] text-slate-400">{format(new Date(s.at), 'd MMM, h:mm a')}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
};

export const TripFacts = ({ b }: { b: BookingBase }) => {
  const t = useT();
  return (
    <div className="space-y-2.5 text-[14px] text-slate-700">
      {b.job && <p className="font-bold text-brand-navy">{b.job.title}</p>}
      <p className="flex items-start gap-2.5"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brand-orange" /><span><b>{t('pickup')}:</b> {b.pickupLocation}</span></p>
      {b.dropLocation && <p className="flex items-start gap-2.5"><Navigation className="mt-0.5 h-4 w-4 shrink-0 text-brand-orange" /><span><b>{t('drop')}:</b> {b.dropLocation}</span></p>}
      <p className="flex items-center gap-2.5"><CalendarDays className="h-4 w-4 shrink-0 text-brand-orange" />{format(new Date(b.startDate), 'EEE, d MMM yyyy')}</p>
      <p className="flex items-center gap-2.5"><RouteIcon className="h-4 w-4 shrink-0 text-brand-orange" />{t(routeKey(b.routeType))}</p>
      {b.payAmount != null && (
        <p className="flex items-center gap-2.5 font-bold text-emerald-700"><IndianRupee className="h-4 w-4 shrink-0 text-brand-orange" />{t('trip_pay_label')}: ₹{b.payAmount.toLocaleString('en-IN')} {t(b.payType === 'PER_DAY' ? 'm_per_PER_DAY' : b.payType === 'PER_MONTH' ? 'm_per_MONTHLY' : 'm_per_PER_TRIP')}</p>
      )}
      {b.vehicle && (
        <p className="flex items-center gap-2.5"><Truck className="h-4 w-4 shrink-0 text-brand-orange" />{b.vehicle.registrationNumber} · {t(vehicleKey(b.vehicle.vehicleType))} · {b.vehicle.manufacturer} {b.vehicle.model}</p>
      )}
      {b.notes && b.notes !== b.job?.title && <p className="rounded-xl bg-slate-50 p-3 text-[13.5px] text-slate-600">{b.notes}</p>}
    </div>
  );
};

const groupOf = (s: BookingStatus) => (s === 'REQUESTED' ? 'requests' : ENGAGED.includes(s) ? 'active' : 'past');

export const DriverTrips = () => {
  const t = useT();
  const navigate = useNavigate();
  const { data = [], isLoading } = useQuery<DriverBooking[]>({
    queryKey: ['driver-trips'],
    queryFn: () => driverService.bookings().then((r) => r.data.data),
    refetchInterval: 30_000,
  });
  const groups = (['active', 'requests', 'past'] as const).map((g) => ({ g, items: data.filter((b) => groupOf(b.status) === g) }));
  const label = { active: t('trips_active'), requests: t('trips_requests'), past: t('trips_past') };

  return (
    <div className="pb-6" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
      <ScreenTitle title={t('nav_trips')} />
      {isLoading ? <Spinner /> : data.length === 0 ? (
        <EmptyState icon={<RouteIcon className="h-9 w-9" />} title={t('no_trips')} />
      ) : (
        <div className="space-y-5 px-4">
          {groups.filter((x) => x.items.length).map(({ g, items }) => (
            <section key={g}>
              <p className="mb-2 px-1 text-[13px] font-bold uppercase tracking-wide text-slate-400">{label[g]}</p>
              <div className="space-y-2.5">
                {items.map((b) => (
                  <button key={b.id} onClick={() => navigate(`/driver/trips/${b.id}`)} className={cn('pressable flex w-full items-center gap-3 rounded-3xl glass glass-edge p-4 text-left shadow-card', g === 'active' && 'ring-2 ring-brand-orange')}>
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-brand-orange/10 text-brand-orange"><Truck className="h-5 w-5" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-bold text-brand-navy">{b.job?.title ?? b.owner.name}</span>
                      <span className="block truncate text-[13px] text-slate-500">{b.owner.name} · {b.pickupLocation}</span>
                      <span className="block text-[12px] text-slate-400">{format(new Date(b.startDate), 'd MMM')}</span>
                    </span>
                    <BookingStatusPill status={b.status} />
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
};

/* While the trip runs and this screen is open: send the location every ~15 s and keep the screen awake */
const useLiveTracking = (bookingId: string, active: boolean) => {
  const [lastSent, setLastSent] = useState<Date | null>(null);
  const [error, setError] = useState(false);
  const latest = useRef<GeolocationPosition | null>(null);

  useEffect(() => {
    if (!active || !navigator.geolocation) return;
    const watch = navigator.geolocation.watchPosition(
      (p) => { latest.current = p; setError(false); },
      () => setError(true),
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000 },
    );
    const send = async () => {
      const p = latest.current;
      if (!p) return;
      try {
        await driverService.ping(bookingId, p.coords.latitude, p.coords.longitude, p.coords.speed != null ? Math.round(p.coords.speed * 3.6) : null);
        setLastSent(new Date());
      } catch { /* retried on the next tick */ }
    };
    const timer = window.setInterval(send, 15_000);
    const first = window.setTimeout(send, 2_000);

    // Keep the screen on during the trip (supported on Android Chrome / WebView)
    let lock: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
    nav.wakeLock?.request('screen').then((l) => { lock = l; }).catch(() => {});

    return () => {
      navigator.geolocation.clearWatch(watch);
      window.clearInterval(timer);
      window.clearTimeout(first);
      void lock?.release().catch(() => {});
    };
  }, [active, bookingId]);
  return { lastSent, error };
};

export const DriverTripDetail = () => {
  const { id = '' } = useParams();
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const [picking, setPicking] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [busyReport, setBusyReport] = useState(false);
  const [billOpen, setBillOpen] = useState(false);
  const navigate = useNavigate();

  const { data: b, isLoading } = useQuery<DriverBooking>({
    queryKey: ['driver-trip', id],
    queryFn: () => driverService.booking(id).then((r) => r.data.data),
    refetchInterval: (q) => (q.state.data?.status === 'REPORTED' || q.state.data?.status === 'REQUESTED' ? 10_000 : 30_000),
  });
  const tracking = useLiveTracking(id, b?.status === 'IN_TRIP');

  const act = useMutation({
    mutationFn: (data: Parameters<typeof driverService.bookingAction>[1]) => driverService.bookingAction(id, data),
    onSuccess: (res) => {
      qc.setQueryData(['driver-trip', id], res.data.data);
      qc.invalidateQueries({ queryKey: ['driver-trips'] });
      qc.invalidateQueries({ queryKey: ['driver-me'] });
    },
    onError: (e) => toast.error(apiError(e)),
  });

  const report = async (file: File) => {
    setBusyReport(true);
    try {
      const [pos, photo] = await Promise.all([getPosition(), uploadDocument(file, 'VEHICLE_PHOTO', 'trips')]);
      await act.mutateAsync({ action: 'REPORT', latitude: pos.lat, longitude: pos.lng, photoUrl: photo.url });
    } catch (e) {
      toast.error((e as GeolocationPositionError)?.code ? t('location_needed') : apiError(e, (e as Error).message || t('something_wrong')));
    } finally {
      setBusyReport(false);
    }
  };

  const start = async () => {
    const pos = await getPosition().catch(() => null);
    if (!pos) { toast.error(t('location_needed')); return; }
    act.mutate({ action: 'START', latitude: pos.lat, longitude: pos.lng });
  };

  if (isLoading || !b) return <><TopBar /><Spinner /></>;
  const engaged = ENGAGED.includes(b.status);

  return (
    <>
      <TopBar title={b.job?.title ?? t('nav_trips')} right={<BookingStatusPill status={b.status} />} />
      <div className="space-y-4 px-4 pb-8">
        {/* Owner */}
        <div className="flex items-center gap-3 rounded-3xl glass glass-edge p-4 shadow-card">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-brand-navy text-[18px] font-bold text-white">{b.owner.name.charAt(0)}</span>
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1 text-[12px] font-semibold uppercase tracking-wide text-slate-400">{t('owner_label')}</p>
            <p className="flex items-center gap-1 truncate text-[16px] font-bold text-brand-navy">{b.owner.name} {b.owner.verified && <BadgeCheck className="h-4 w-4 text-brand-orange" />}</p>
            <p className="text-[13px] text-slate-500">+91 {b.owner.phone}</p>
          </div>
          {(engaged || b.status === 'COMPLETED') && /^\d{10}$/.test(b.owner.phone) && (
            <a href={`tel:+91${b.owner.phone}`} className="pressable grid h-11 w-11 place-items-center rounded-full bg-emerald-500 text-white" aria-label={t('call')}><Phone className="h-5 w-5" /></a>
          )}
        </div>

        <div className="rounded-3xl glass glass-edge p-4 shadow-card"><TripFacts b={b} /></div>

        {/* What the driver does next */}
        {b.status === 'REQUESTED' && (
          <div className="grid grid-cols-2 gap-3">
            <Btn variant="outline" onClick={() => setDeclining(true)}><X className="h-5 w-5" /> {t('decline')}</Btn>
            <Btn loading={act.isPending} onClick={() => act.mutate({ action: 'ACCEPT' })}><CheckCircle2 className="h-5 w-5" /> {t('accept')}</Btn>
          </div>
        )}
        {b.status === 'ACCEPTED' && (
          <div className="rounded-3xl bg-brand-sand p-4 ring-1 ring-brand-orange/20">
            <p className="text-[15px] font-bold text-brand-navy">{t('report_at_vehicle')}</p>
            <p className="mb-3 mt-0.5 text-[13.5px] text-slate-600">{t('report_sub')}</p>
            <Btn loading={busyReport} onClick={() => setPicking(true)}><Camera className="h-5 w-5" /> {t('take_photo')}</Btn>
          </div>
        )}
        {b.status === 'REPORTED' && (
          <div className="flex items-center gap-3 rounded-3xl bg-sky-50 p-4 ring-1 ring-sky-200">
            <Hourglass className="h-6 w-6 shrink-0 animate-pulse text-sky-600" />
            <p className="text-[14px] font-semibold text-sky-900">{t('waiting_handover')}</p>
          </div>
        )}
        {b.status === 'HANDOVER_APPROVED' && <Btn loading={act.isPending} onClick={start}><Navigation className="h-5 w-5" /> {t('start_trip')}</Btn>}
        {b.status === 'IN_TRIP' && (
          <>
            <div className={cn('rounded-3xl p-4 ring-1', tracking.error ? 'bg-red-50 ring-red-200' : 'bg-emerald-50 ring-emerald-200')}>
              <p className={cn('flex items-center gap-2 text-[15px] font-bold', tracking.error ? 'text-red-700' : 'text-emerald-800')}>
                <span className={cn('h-2.5 w-2.5 rounded-full', tracking.error ? 'bg-red-500' : 'animate-pulse bg-emerald-500')} />
                {tracking.error ? t('location_needed') : t('live_sharing')}
              </p>
              <p className="mt-1 text-[13px] text-slate-600">{t('live_sharing_sub')}</p>
              {tracking.lastSent && <p className="mt-1 text-[12px] text-slate-400">{t('last_update', { t: formatDistanceToNow(tracking.lastSent, { addSuffix: true }) })}</p>}
            </div>
            <Btn variant="dark" onClick={() => setConfirmEnd(true)}>{t('end_trip')}</Btn>
          </>
        )}
        {/* Bills from the road: fuel, toll, repair... go to the owner with a photo */}
        {(engaged || (b.status === 'COMPLETED' && b.completedAt && Date.now() - new Date(b.completedAt).getTime() < 3 * 864e5)) && (
          <div className="grid grid-cols-2 gap-3">
            <Btn variant="outline" onClick={() => setBillOpen(true)}><Receipt className="h-5 w-5" /> {t('m_add_bill')}</Btn>
            <Btn variant="outline" onClick={() => navigate('/driver/account')}><Wallet className="h-5 w-5" /> {t('my_account')}</Btn>
          </div>
        )}
        {(b.status === 'DECLINED' || b.status === 'CANCELLED') && b.declineReason && (
          <p className="rounded-2xl bg-slate-100 p-3 text-[13.5px] text-slate-600">{b.declineReason}</p>
        )}

        {b.reportPhotoUrl && <img src={fileUrl(b.reportPhotoUrl)} alt="" className="h-48 w-full rounded-3xl object-cover shadow-card" />}

        {(engaged || b.status === 'COMPLETED') && <div className="rounded-3xl glass glass-edge p-4 shadow-card"><TripTimeline b={b} /></div>}

        {b.rating && (
          <div className="rounded-3xl glass glass-edge p-4 shadow-card">
            <p className="text-[22px] text-amber-400">{'★'.repeat(b.rating.stars)}<span className="text-slate-200">{'★'.repeat(5 - b.rating.stars)}</span></p>
            {b.rating.comment && <p className="mt-1 text-[14px] text-slate-600">“{b.rating.comment}”</p>}
          </div>
        )}
      </div>

      <PhotoPicker open={picking} onClose={() => setPicking(false)} allowPdf={false} title={t('report_at_vehicle')} onFile={(f) => void report(f)} />
      <BillSheet open={billOpen} onClose={() => setBillOpen(false)} driverMode target={{ fixedVehicleId: b.vehicle?.id ?? null }}
        send={(d) => driverService.addBill({ ...d, bookingId: b.id })} onSaved={() => void qc.invalidateQueries({ queryKey: ['driver-accounts'] })} />

      <Sheet open={confirmEnd} onClose={() => setConfirmEnd(false)} title={t('confirm_end')}>
        <div className="grid grid-cols-2 gap-3">
          <Btn variant="outline" onClick={() => setConfirmEnd(false)}>{t('cancel')}</Btn>
          <Btn loading={act.isPending} onClick={() => { act.mutate({ action: 'END' }); setConfirmEnd(false); }}>{t('end_trip')}</Btn>
        </div>
      </Sheet>

      <Sheet open={declining} onClose={() => setDeclining(false)} title={t('decline')}>
        <div className="grid grid-cols-2 gap-3">
          <Btn variant="outline" onClick={() => setDeclining(false)}>{t('cancel')}</Btn>
          <Btn variant="danger" loading={act.isPending} onClick={() => { act.mutate({ action: 'DECLINE' }); setDeclining(false); }}>{t('decline')}</Btn>
        </div>
      </Sheet>
    </>
  );
};
