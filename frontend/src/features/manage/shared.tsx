/* Owner management (v0.0.5): types, hooks and the pieces shared by the owner's books, the staff app and the
   driver's "My pay & bills". Money comes from the API in paise. */
import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { AlertTriangle, Camera, ChevronLeft, ChevronRight, ImageIcon } from 'lucide-react';
import { Btn, Field, SelectField, Sheet, StatusPill } from '../../components/app/ui';
import { PhotoPicker } from '../../components/app/PhotoPicker';
import { useToast } from '../../components/ui/Toast';
import { useT, type TranslationKey } from '../../i18n';
import { apiError, fileUrl, manageService, rupees } from '../../services/api';
import { uploadDocument } from '../../services/cloudinary';
import { getPosition } from '../../lib/device';
import { vehicleEmoji } from '../../config/vehicles';
import { cn } from '../../lib/utils';

export type Actor = 'OWNER' | 'MANAGER' | 'ACCOUNTANT';
export type ManageMe = { actor: Actor; name: string; business: string; permissions: ('money' | 'fleet' | 'staff')[] };
export type PayType = 'MONTHLY' | 'PER_TRIP' | 'PER_DAY';
export const PAY_TYPES: PayType[] = ['PER_TRIP', 'MONTHLY', 'PER_DAY'];
export const CATEGORIES = ['FUEL', 'TOLL', 'REPAIR', 'FOOD', 'LOADING', 'CHALLAN', 'PARKING', 'OTHER'] as const;
export const CAT_EMOJI: Record<string, string> = { FUEL: '⛽', TOLL: '🛣️', REPAIR: '🔧', FOOD: '🍛', LOADING: '📦', CHALLAN: '🧾', PARKING: '🅿️', OTHER: '💸' };
export const PAPERS = ['INSURANCE', 'PERMIT', 'FITNESS', 'PUC', 'ROAD_TAX', 'RC'] as const;

export type Bill = {
  id: string; category: string; amountPaise: number; litres: number | null; odometerKm: number | null; kmpl: number | null;
  billNumber: string | null; vendor: string | null; note: string | null; slipUrl: string | null; spentAt: string; createdAt: string;
  paidBy: 'DRIVER' | 'OWNER'; status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'REVERSED'; flags: string[]; rejectReason: string | null; submittedBy: string;
  fleetDriver?: { id: string; name: string; phone: string } | null;
  vehicle?: { id: string; registrationNumber: string; vehicleType?: string; avgKmpl?: number | null } | null;
  trip?: { id: string; fromLocation: string; toLocation: string | null } | null;
};
export type Entry = { id: string; kind: string; amountPaise: number; note: string | null; createdAt: string; reversedBy?: { id: string } | null; reversed?: boolean };

/* "/fleet/manage" for owners, "/staff" for staff logins */
export const useManageBase = () => (useLocation().pathname.startsWith('/staff') ? '/staff' : '/fleet/manage');

export const useManageMe = () =>
  useQuery<ManageMe>({ queryKey: ['manage-me'], queryFn: () => manageService.me().then((r) => r.data.data), staleTime: 5 * 60_000 });
export const useCan = (perm: 'money' | 'fleet' | 'staff') => !!useManageMe().data?.permissions.includes(perm);

/* ₹ with Indian grouping; whole rupees unless there are paise */
export const inr = (paise: number) => `₹${rupees(Math.abs(paise))}`;
export const signedInr = (paise: number) => `${paise < 0 ? '−' : '+'}${inr(paise)}`;

/* Balance in words: positive = the owner owes the driver */
export const BalanceText = ({ paise, className, driverView }: { paise: number; className?: string; driverView?: boolean }) => {
  const t = useT();
  if (paise === 0) return <span className={cn('font-bold text-slate-500', className)}>{t('m_settled')}</span>;
  return (
    <span className={cn('font-bold', paise > 0 ? 'text-emerald-700' : 'text-amber-700', className)}>
      {driverView ? `${paise > 0 ? t('acc_owner_owes') : t('acc_advance')} ${inr(paise)}` : paise > 0 ? t('m_you_owe', { n: rupees(paise) }) : t('m_owes_you', { n: rupees(-paise) })}
    </span>
  );
};

/* "2026-12" and its neighbours */
export const thisMonth = () => format(new Date(), 'yyyy-MM');
const shift = (m: string, by: number) => { const [y, mo] = m.split('-').map(Number); return format(new Date(y, mo - 1 + by, 1), 'yyyy-MM'); };
export const MonthBar = ({ month, onChange, className }: { month: string; onChange: (m: string) => void; className?: string }) => {
  const [y, mo] = month.split('-').map(Number);
  const atNow = month >= thisMonth();
  return (
    <div className={cn('flex items-center justify-between rounded-2xl glass glass-edge px-2 py-1.5 shadow-glass-sm', className)}>
      <button aria-label="Previous month" onClick={() => onChange(shift(month, -1))} className="pressable grid h-9 w-9 place-items-center rounded-full text-brand-navy"><ChevronLeft className="h-5 w-5" /></button>
      <span className="text-[15px] font-bold text-brand-navy">{format(new Date(y, mo - 1, 1), 'MMMM yyyy')}</span>
      <button aria-label="Next month" disabled={atNow} onClick={() => onChange(shift(month, 1))} className="pressable grid h-9 w-9 place-items-center rounded-full text-brand-navy disabled:opacity-30"><ChevronRight className="h-5 w-5" /></button>
    </div>
  );
};

export const BillStatus = ({ status }: { status: Bill['status'] }) => {
  const t = useT();
  const pill = status === 'ACCEPTED' ? 'APPROVED' : status === 'REJECTED' ? 'REJECTED' : status === 'REVERSED' ? 'EXPIRED' : 'PENDING';
  return <StatusPill status={pill} label={t(`m_status_${status}` as TranslationKey)} />;
};

export const Flags = ({ flags, className }: { flags: string[]; className?: string }) => {
  const t = useT();
  if (!flags.length) return null;
  return (
    <div className={cn('space-y-1', className)}>
      {flags.map((f) => (
        <p key={f} className="flex items-center gap-1.5 rounded-lg bg-red-50 px-2 py-1 text-[12.5px] font-semibold text-red-700"><AlertTriangle className="h-3.5 w-3.5 shrink-0" />{t(`m_flag_${f}` as TranslationKey)}</p>
      ))}
    </div>
  );
};

/* One bill in a list */
export const BillRow = ({ b, onClick, showDriver = true }: { b: Bill; onClick?: () => void; showDriver?: boolean }) => {
  const t = useT();
  return (
    <button type="button" onClick={onClick} className={cn('pressable flex w-full items-center gap-3 rounded-2xl glass glass-edge p-3 text-left shadow-glass-sm', b.flags.length > 0 && b.status === 'PENDING' && 'ring-2 ring-red-300')}>
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-brand-orange/10 text-[22px]" aria-hidden>{CAT_EMOJI[b.category] ?? '💸'}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2"><span className="text-[16px] font-bold text-brand-navy">{inr(b.amountPaise)}</span><span className="truncate text-[13px] text-slate-500">{t(`cat_${b.category}` as TranslationKey)}{b.litres ? ` · ${b.litres} L` : ''}</span></span>
        <span className="block truncate text-[12.5px] text-slate-500">
          {[showDriver ? b.fleetDriver?.name : null, b.vehicle?.registrationNumber, format(new Date(b.spentAt), 'd MMM')].filter(Boolean).join(' · ')}
        </span>
        {b.flags.length > 0 && <span className="mt-0.5 flex items-center gap-1 text-[12px] font-semibold text-red-600"><AlertTriangle className="h-3.5 w-3.5" />{t(`m_flag_${b.flags[0]}` as TranslationKey)}{b.flags.length > 1 ? ` +${b.flags.length - 1}` : ''}</span>}
      </span>
      <BillStatus status={b.status} />
    </button>
  );
};

/* Full bill: photo, details and checks */
export const BillDetails = ({ b }: { b: Bill }) => {
  const t = useT();
  return (
    <div className="space-y-3">
      {b.slipUrl ? (
        <a href={fileUrl(b.slipUrl)} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-2xl bg-slate-100">
          {/\.pdf($|\?)/i.test(b.slipUrl) ? <span className="flex h-24 items-center justify-center gap-2 text-brand-navy"><ImageIcon className="h-5 w-5" /> PDF</span> : <img src={fileUrl(b.slipUrl)} alt="" className="max-h-72 w-full object-contain" />}
        </a>
      ) : null}
      <div className="flex items-center justify-between">
        <p className="text-[24px] font-bold text-brand-navy">{inr(b.amountPaise)}</p>
        <BillStatus status={b.status} />
      </div>
      <Flags flags={b.flags} />
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[13.5px]">
        <Fact k={t('cat_' + b.category as TranslationKey)} v={`${CAT_EMOJI[b.category] ?? ''} ${format(new Date(b.spentAt), 'd MMM yyyy, h:mm a')}`} />
        <Fact k={t('m_paid_by')} v={b.paidBy === 'DRIVER' ? t('m_paid_driver') : t('m_paid_owner_short')} />
        {b.fleetDriver && <Fact k={t('m_driver')} v={b.fleetDriver.name} />}
        {b.vehicle && <Fact k={t('m_vehicle')} v={`${vehicleEmoji(b.vehicle.vehicleType ?? '')} ${b.vehicle.registrationNumber}`} />}
        {b.litres != null && <Fact k={t('m_litres')} v={`${b.litres} L`} />}
        {b.odometerKm != null && <Fact k={t('m_odometer')} v={`${b.odometerKm.toLocaleString('en-IN')} km`} />}
        {b.kmpl != null && <Fact k={t('m_kmpl')} v={`${b.kmpl}${b.vehicle?.avgKmpl ? ` (${t('m_avg_kmpl')} ${b.vehicle.avgKmpl})` : ''}`} />}
        {b.billNumber && <Fact k={t('m_bill_no')} v={b.billNumber} />}
        {b.vendor && <Fact k={t('m_vendor')} v={b.vendor} />}
        {b.trip && <Fact k={t('m_trips')} v={[b.trip.fromLocation, b.trip.toLocation].filter(Boolean).join(' → ')} />}
      </dl>
      {b.note && <p className="rounded-xl bg-slate-50 p-3 text-[13.5px] text-slate-600">{b.note}</p>}
      {b.rejectReason && <p className="rounded-xl bg-red-50 p-3 text-[13.5px] text-red-700">{b.rejectReason}</p>}
    </div>
  );
};
const Fact = ({ k, v }: { k: string; v: string }) => (
  <div className="min-w-0"><dt className="text-[11.5px] font-semibold uppercase tracking-wide text-slate-400">{k}</dt><dd className="truncate font-semibold text-brand-navy">{v}</dd></div>
);

/* Add a bill. Drivers must attach a photo; the owner's side may skip it. `send` posts to the right API. */
export type BillFormTarget = { vehicles?: { id: string; registrationNumber: string; vehicleType?: string }[]; drivers?: { id: string; name: string }[]; fixedVehicleId?: string | null };
export const BillSheet = ({ open, onClose, driverMode, target, send, onSaved }: {
  open: boolean; onClose: () => void; driverMode: boolean; target: BillFormTarget;
  send: (data: Record<string, unknown>) => Promise<unknown>; onSaved?: () => void;
}) => {
  const t = useT();
  const toast = useToast();
  const [category, setCategory] = useState<string>('FUEL');
  const [form, setForm] = useState({ amount: '', litres: '', odometerKm: '', billNumber: '', vendor: '', note: '', vehicleId: '', fleetDriverId: '', spentAt: format(new Date(), "yyyy-MM-dd'T'HH:mm") });
  const [paidBy, setPaidBy] = useState<'DRIVER' | 'OWNER'>('DRIVER');
  const [slip, setSlip] = useState<{ url: string; preview: string } | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const reset = () => {
    setForm({ amount: '', litres: '', odometerKm: '', billNumber: '', vendor: '', note: '', vehicleId: '', fleetDriverId: '', spentAt: format(new Date(), "yyyy-MM-dd'T'HH:mm") });
    setSlip(null); setCategory('FUEL'); setPaidBy('DRIVER');
  };

  const pick = async (file: File) => {
    setBusy(true);
    try {
      const up = await uploadDocument(file, 'BILL', 'bills');
      setSlip({ url: up.url, preview: URL.createObjectURL(file) });
    } catch (e) { toast.error((e as Error).message || t('something_wrong')); }
    finally { setBusy(false); }
  };

  const save = async () => {
    if (driverMode && !slip) { toast.error(t('m_slip_photo')); return; }
    setBusy(true);
    try {
      const pos = driverMode ? await getPosition().catch(() => null) : null;
      await send({
        category, amount: form.amount, litres: category === 'FUEL' ? form.litres : undefined, odometerKm: form.odometerKm || undefined,
        billNumber: form.billNumber || undefined, vendor: form.vendor || undefined, note: form.note || undefined,
        spentAt: form.spentAt ? new Date(form.spentAt).toISOString() : undefined, slipUrl: slip?.url, paidBy,
        vehicleId: target.fixedVehicleId ?? (form.vehicleId || undefined), fleetDriverId: form.fleetDriverId || undefined,
        latitude: pos?.lat, longitude: pos?.lng,
      });
      toast.success(driverMode ? t('m_bill_sent') : t('m_bill_saved'));
      reset(); onClose(); onSaved?.();
    } catch (e) { toast.error(apiError(e)); }
    finally { setBusy(false); }
  };

  return (
    <>
      <Sheet open={open} onClose={onClose} title={t('m_add_bill')}>
        <div className="max-h-[70vh] space-y-4 overflow-y-auto pb-1" data-noswipe>
          <div className="grid grid-cols-4 gap-2">
            {CATEGORIES.map((c) => (
              <button key={c} type="button" onClick={() => setCategory(c)}
                className={cn('pressable flex flex-col items-center gap-1 rounded-2xl border-2 px-1 py-2', category === c ? 'border-brand-orange bg-brand-orange/10' : 'border-slate-200 bg-white/70')}>
                <span className="text-[22px]" aria-hidden>{CAT_EMOJI[c]}</span>
                <span className="text-center text-[11px] font-bold leading-tight text-brand-navy">{t(`cat_${c}` as TranslationKey)}</span>
              </button>
            ))}
          </div>

          <button type="button" onClick={() => setPicking(true)} disabled={busy}
            className={cn('pressable flex w-full items-center gap-3 overflow-hidden rounded-2xl border-2 border-dashed p-3 text-left', slip ? 'border-emerald-300 bg-emerald-50' : 'border-brand-orange/40 bg-white/70')}>
            {slip ? <img src={slip.preview} alt="" className="h-14 w-14 shrink-0 rounded-xl object-cover" /> : <span className="grid h-14 w-14 shrink-0 place-items-center rounded-xl bg-brand-orange/10 text-brand-orange"><Camera className="h-6 w-6" /></span>}
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-bold text-brand-navy">{t('m_slip_photo')}{driverMode ? ' *' : ''}</span>
              <span className="block text-[12.5px] text-slate-500">{slip ? t('m_retake') : t('take_photo')}</span>
            </span>
          </button>

          <Field label={t('m_amount')} inputMode="decimal" value={form.amount} onChange={set('amount')} lead="₹" />
          {category === 'FUEL' && <Field label={t('m_litres_label')} inputMode="decimal" value={form.litres} onChange={set('litres')} />}
          <Field label={t('m_odometer')} inputMode="numeric" value={form.odometerKm} onChange={set('odometerKm')} />

          {!target.fixedVehicleId && target.vehicles && target.vehicles.length > 0 && (
            <SelectField label={t('m_vehicle')} placeholder={t('m_choose_vehicle')} value={form.vehicleId} onChange={(v) => setForm((f) => ({ ...f, vehicleId: v }))}
              options={target.vehicles.map((v) => ({ value: v.id, label: `${vehicleEmoji(v.vehicleType ?? '')} ${v.registrationNumber}` }))} />
          )}
          {!driverMode && target.drivers && (
            <SelectField label={t('m_driver')} placeholder={t('m_no_driver')} value={form.fleetDriverId} onChange={(v) => setForm((f) => ({ ...f, fleetDriverId: v }))}
              options={target.drivers.map((d) => ({ value: d.id, label: d.name }))} />
          )}

          {(driverMode || form.fleetDriverId) && (
            <div>
              <p className="mb-1.5 text-[13px] font-semibold text-slate-600">{t('m_paid_by')}</p>
              <div className="grid grid-cols-2 gap-2">
                {(['DRIVER', 'OWNER'] as const).map((p) => (
                  <button key={p} type="button" onClick={() => setPaidBy(p)} className={cn('pressable rounded-2xl border-2 px-3 py-3 text-[13px] font-bold', paidBy === p ? 'border-brand-orange bg-brand-orange/10 text-brand-navy' : 'border-slate-200 bg-white/70 text-slate-600')}>
                    {p === 'DRIVER' ? (driverMode ? t('m_paid_me') : t('m_paid_driver')) : driverMode ? t('m_paid_owner') : t('m_paid_owner_short')}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <Field label={t('m_bill_no')} value={form.billNumber} onChange={set('billNumber')} />
            <Field label={t('m_vendor')} value={form.vendor} onChange={set('vendor')} />
          </div>
          <Field label={t('m_bill_date')} type="datetime-local" value={form.spentAt} onChange={set('spentAt')} />
          <Field label={t('m_note')} value={form.note} onChange={set('note')} />
          <Btn loading={busy} onClick={() => void save()}>{driverMode ? t('m_send_bill') : t('m_save_bill')}</Btn>
        </div>
      </Sheet>
      <PhotoPicker open={picking} onClose={() => setPicking(false)} title={t('m_slip_photo')} onFile={(f) => void pick(f)} />
    </>
  );
};

/* Small number tile */
export const Stat = ({ label, value, tone = 'navy', sub }: { label: string; value: string; tone?: 'navy' | 'green' | 'amber' | 'red'; sub?: string }) => (
  <div className="rounded-2xl glass glass-edge p-3 shadow-glass-sm">
    <p className="truncate text-[11.5px] font-semibold uppercase tracking-wide text-slate-400">{label}</p>
    <p className={cn('truncate text-[18px] font-bold', { navy: 'text-brand-navy', green: 'text-emerald-700', amber: 'text-amber-700', red: 'text-red-600' }[tone])}>{value}</p>
    {sub && <p className="truncate text-[12px] text-slate-500">{sub}</p>}
  </div>
);
