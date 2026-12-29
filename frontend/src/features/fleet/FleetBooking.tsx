/* Driver profile for fleet owners, and the booking request form. Booking and full phone numbers need the subscription. */
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { BadgeCheck, Building2, Lock, Phone, Star } from 'lucide-react';
import { BottomAction, Btn, Card, Chip, Field, ScreenTitle, SelectField, Spinner, TopBar } from '../../components/app/ui';
import { useToast } from '../../components/ui/Toast';
import { useT } from '../../i18n';
import { fleetService, apiError, fileUrl, needsSubscription } from '../../services/api';
import { ROUTE_TYPES, routeKey, vehicleKey } from '../../config/vehicles';
import { cn } from '../../lib/utils';
import { PaywallSheet, useSubscription } from './SubscriptionPage';
import { useFleet } from './FleetHome';
import { PinPicker, type Pin } from '../../components/app/PinPicker';

export type DriverCard = {
  id: string; name: string; photoUrl?: string | null; vehicleTypes: string[]; preferredRoutes: string[]; currentRoute?: string | null;
  experienceYears: number | null; ratingAvg: number; ratingCount: number; isAvailable: boolean; verified: boolean;
  phone: string | null; phoneMasked: boolean; latitude: number | null; longitude: number | null; distanceKm: number | null;
  area?: string | null;
};
type Profile = DriverCard & {
  employments: { companyName: string; fleetSize?: number | null; experienceYears?: number | null; routes: string[] }[];
  recentRatings: { stars: number; comment?: string | null; createdAt: string }[];
  engaged: boolean; engagedByMe: boolean; badge: boolean;
};

export const Stars = ({ avg, count, className }: { avg: number; count: number; className?: string }) => {
  const t = useT();
  if (!count) return <span className={cn('rounded-full bg-sky-50 px-2 py-0.5 text-[11.5px] font-bold text-sky-700', className)}>{t('new_driver')}</span>;
  return <span className={cn('inline-flex items-center gap-0.5 text-[13px] font-bold text-amber-600', className)}><Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />{avg.toFixed(1)}<span className="font-normal text-slate-400">({count})</span></span>;
};

/* Call button: masked numbers open the plan instead */
export const CallButton = ({ phone, masked, onLocked, className }: { phone: string | null; masked: boolean; onLocked: () => void; className?: string }) => {
  const t = useT();
  if (!phone) return null;
  if (masked) {
    return (
      <button onClick={onLocked} className={cn('pressable flex h-10 items-center gap-1.5 rounded-xl bg-slate-100 px-3 text-[13px] font-bold text-slate-600', className)} title={t('call_locked')}>
        <Lock className="h-3.5 w-3.5" /> {phone.replace(/^X+/, (m) => '•'.repeat(Math.min(m.length, 7)))}
      </button>
    );
  }
  return (
    <a href={`tel:+91${phone}`} className={cn('pressable flex h-10 items-center gap-1.5 rounded-xl bg-emerald-500 px-4 text-[14px] font-bold text-white', className)}>
      <Phone className="h-4 w-4" /> {t('call')}
    </a>
  );
};

export const FleetDriverProfile = () => {
  const { id = '' } = useParams();
  const t = useT();
  const navigate = useNavigate();
  const [paywall, setPaywall] = useState(false);
  const { data: sub } = useSubscription();
  const { data: d, isLoading } = useQuery<Profile>({ queryKey: ['driver-profile', id], queryFn: () => fleetService.driverProfile(id).then((r) => r.data.data) });
  if (isLoading || !d) return <><TopBar /><Spinner /></>;

  return (
    <>
      <TopBar />
      <div className="space-y-4 px-4 pb-4">
        <div className="flex items-center gap-4 rounded-3xl glass glass-edge p-4 shadow-card">
          {d.photoUrl ? <img src={fileUrl(d.photoUrl)} alt="" className="h-20 w-20 rounded-3xl object-cover" />
            : <span className="grid h-20 w-20 place-items-center rounded-3xl bg-brand-navy text-[30px] font-bold text-white">{d.name.charAt(0)}</span>}
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-[20px] font-bold text-brand-navy">{d.name}{d.verified && <BadgeCheck className="h-5 w-5 text-brand-orange" />}</p>
            <Stars avg={d.ratingAvg} count={d.ratingCount} />
            <p className="mt-1 text-[13px] text-slate-500">
              {d.experienceYears != null ? t('years_exp', { n: d.experienceYears }) : ''}{d.badge ? ` · ${t('task_badge')} ✓` : ''}
            </p>
          </div>
        </div>

        {d.engaged && (
          <p className={cn('rounded-2xl px-4 py-3 text-[14px] font-semibold', d.engagedByMe ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800')}>
            {d.engagedByMe ? t('engaged_by_you') : t('engaged_now')}
          </p>
        )}

        <Card>
          <p className="mb-2 text-[13px] font-semibold text-slate-500">{t('fleet_title')}</p>
          <div className="flex flex-wrap gap-1.5">{d.vehicleTypes.map((v) => <span key={v} className="rounded-full bg-brand-navy/5 px-3 py-1.5 text-[13px] font-semibold text-brand-navy">{t(vehicleKey(v))}</span>)}</div>
          {d.preferredRoutes.length > 0 && (
            <>
              <p className="mb-2 mt-4 text-[13px] font-semibold text-slate-500">{t('task_routes')}</p>
              <div className="flex flex-wrap gap-1.5">{d.preferredRoutes.map((r) => <span key={r} className="rounded-full bg-brand-orange/10 px-3 py-1.5 text-[13px] font-semibold text-brand-orange">{t(routeKey(r))}</span>)}</div>
            </>
          )}
        </Card>

        {d.employments.length > 0 && (
          <Card>
            <p className="mb-2 text-[13px] font-semibold text-slate-500">{t('worked_with')}</p>
            <div className="space-y-2.5">
              {d.employments.map((e, i) => (
                <div key={i} className="flex items-start gap-3">
                  <Building2 className="mt-0.5 h-5 w-5 shrink-0 text-brand-orange" />
                  <div>
                    <p className="text-[14.5px] font-semibold text-brand-navy">{e.companyName}</p>
                    <p className="text-[12.5px] text-slate-500">{[e.fleetSize ? `${e.fleetSize} ${t('vehicles_short')}` : '', e.experienceYears != null ? `${e.experienceYears} ${t('years_short')}` : '', ...e.routes.map((r) => t(routeKey(r)))].filter(Boolean).join(' · ')}</p>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )}

        {d.recentRatings.length > 0 && (
          <Card>
            <p className="mb-2 text-[13px] font-semibold text-slate-500">{t('reviews')}</p>
            <div className="space-y-3">
              {d.recentRatings.map((r, i) => (
                <div key={i}>
                  <p className="text-[15px] text-amber-400">{'★'.repeat(r.stars)}<span className="text-slate-200">{'★'.repeat(5 - r.stars)}</span> <span className="text-[12px] text-slate-400">{format(new Date(r.createdAt), 'd MMM yyyy')}</span></p>
                  {r.comment && <p className="text-[13.5px] text-slate-600">{r.comment}</p>}
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>
      <BottomAction className="grid grid-cols-[auto_1fr] gap-3">
        <CallButton phone={d.phone} masked={d.phoneMasked} onLocked={() => setPaywall(true)} className="h-14 rounded-2xl" />
        <Btn disabled={d.engaged || !d.verified} onClick={() => (sub?.active ? navigate(`/fleet/drivers/${d.id}/book`) : setPaywall(true))}>{t('book_driver')}</Btn>
      </BottomAction>
      <PaywallSheet open={paywall} onClose={() => setPaywall(false)} />
    </>
  );
};

export const FleetBookDriver = () => {
  const { id = '' } = useParams();
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data: fleet } = useFleet();
  const { data: d } = useQuery<Profile>({ queryKey: ['driver-profile', id], queryFn: () => fleetService.driverProfile(id).then((r) => r.data.data) });
  const [form, setForm] = useState({ routeType: '', pickupLocation: '', dropLocation: '', startDate: new Date().toISOString().slice(0, 10), vehicleId: '', notes: '', payAmount: '' });
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [paywall, setPaywall] = useState(false);
  const [dropPin, setDropPin] = useState<Pin | null>(null);

  const errors = {
    routeType: !form.routeType ? t('required') : '',
    pickupLocation: form.pickupLocation.trim().length < 2 ? t('required') : '',
    dropLocation: form.routeType && form.routeType !== 'LOCAL' && !form.dropLocation.trim() ? t('required') : '',
    startDate: !form.startDate || form.startDate < new Date().toISOString().slice(0, 10) ? t('required') : '',
    payAmount: !/^\d+$/.test(form.payAmount) || Number(form.payAmount) < 100 || Number(form.payAmount) > 1000000 ? t('book_pay_needed') : '',
  };
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const send = async () => {
    setTouched(true);
    if (Object.values(errors).some(Boolean)) return;
    setBusy(true);
    try {
      const res = await fleetService.book({ driverId: id, ...form, payAmount: Number(form.payAmount), vehicleId: form.vehicleId || undefined, dropLocation: form.dropLocation || undefined, notes: form.notes || undefined, ...(dropPin && form.routeType !== 'LOCAL' ? { dropLat: dropPin.lat, dropLng: dropPin.lng } : {}) });
      qc.invalidateQueries({ queryKey: ['fleet-trips'] });
      toast.success(t('request_sent'));
      navigate(`/fleet/trips/${res.data.data.id}`, { replace: true });
    } catch (e) {
      if (needsSubscription(e)) setPaywall(true);
      else toast.error(apiError(e, t('something_wrong')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <TopBar />
      <ScreenTitle title={t('book_title', { name: d?.name ?? '' })} className="pt-1" />
      <div className="space-y-4 px-5 pb-4">
        <div>
          <p className="mb-2 text-[13px] font-semibold text-slate-600">{t('route_type')}</p>
          <div className="flex flex-wrap gap-2">{ROUTE_TYPES.map(({ code, key }) => <Chip key={code} selected={form.routeType === code} onClick={() => set('routeType', code)}>{t(key)}</Chip>)}</div>
          {touched && errors.routeType && <p className="mt-1.5 text-[13px] text-red-500">{errors.routeType}</p>}
        </div>
        <Field label={t('pickup')} value={form.pickupLocation} onChange={(e) => set('pickupLocation', e.target.value)} error={touched ? errors.pickupLocation : ''} />
        <Field label={t('drop')} value={form.dropLocation} onChange={(e) => set('dropLocation', e.target.value)} error={touched ? errors.dropLocation : ''} />
        {form.routeType && form.routeType !== 'LOCAL' && <PinPicker value={dropPin} onChange={setDropPin} label={t('drop_pin')} hint={t('drop_pin_hint')} />}
        <Field label={t('start_date')} type="date" min={new Date().toISOString().slice(0, 10)} value={form.startDate} onChange={(e) => set('startDate', e.target.value)} error={touched ? errors.startDate : ''} />
        <Field label={t('book_pay')} hint={t('book_pay_hint')} inputMode="numeric" lead="₹" value={form.payAmount} onChange={(e) => set('payAmount', e.target.value.replace(/\D/g, '').slice(0, 7))} error={touched ? errors.payAmount : ''} />
        {fleet && fleet.vehicles.length > 0 && (
          <SelectField label={t('choose_vehicle')} value={form.vehicleId} onChange={(v) => set('vehicleId', v)}
            options={fleet.vehicles.map((v) => ({ value: v.id, label: `${v.registrationNumber} · ${t(vehicleKey(v.vehicleType))}` }))} />
        )}
        <div>
          <label className="mb-1.5 block text-[13px] font-semibold text-slate-600">{t('notes')}</label>
          <textarea rows={3} value={form.notes} onChange={(e) => set('notes', e.target.value.slice(0, 500))} className="w-full rounded-2xl border-2 border-slate-200 bg-white p-3 text-[15px] text-brand-navy outline-none focus:border-brand-orange" />
        </div>
      </div>
      <BottomAction><Btn loading={busy} onClick={send}>{t('send_request')}</Btn></BottomAction>
      <PaywallSheet open={paywall} onClose={() => setPaywall(false)} />
    </>
  );
};
