/* Fleet owner plan: ₹999 + 18% GST per 30 days. PhonePe online, or cash that our team confirms. */
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { BadgeCheck, BriefcaseBusiness, Building2, Check, Clock3, Crown, FileDown, IndianRupee, Loader2, MapPinned, Pencil, Phone, Smartphone, Users, Wallet } from 'lucide-react';
import { Btn, Card, Field, ScreenTitle, SelectField, Sheet, Spinner, StatusPill, TopBar } from '../../components/app/ui';
import { useToast } from '../../components/ui/Toast';
import { useT, type TranslationKey } from '../../i18n';
import { fleetService, apiError, rupees } from '../../services/api';
import { cn } from '../../lib/utils';
import { openFetchedLink } from '../../lib/openLink';

export type SubscriptionInfo = {
  plan: { baseAmount: number; gstAmount: number; totalAmount: number; gstRatePercent: number; days: number };
  active: boolean; endsAt: string | null; onlineAvailable: boolean; pendingCash: boolean;
  payments: { id: string; method: string; orderId: string; baseAmount: number; gstAmount: number; totalAmount: number; status: string; invoiceNumber: string | null; invoiceKind: 'TAX_INVOICE' | 'RECEIPT' | null; createdAt: string }[];
  billing: Billing;
  states: string[];
};

type Billing = { companyName: string | null; billingAddress: string | null; city: string | null; state: string | null; gstin: string | null };

/* Company, GSTIN and address printed on invoices */
const BillingSheet = ({ open, onClose, billing, states }: { open: boolean; onClose: () => void; billing: Billing; states: string[] }) => {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const [form, setForm] = useState({ companyName: '', gstin: '', billingAddress: '', city: '', state: '' });
  useEffect(() => {
    if (open) setForm({ companyName: billing.companyName ?? '', gstin: billing.gstin ?? '', billingAddress: billing.billingAddress ?? '', city: billing.city ?? '', state: billing.state ?? '' });
  }, [open, billing]);
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  const save = useMutation({
    mutationFn: () => fleetService.updateBilling({ ...form, gstin: form.gstin.trim().toUpperCase() }),
    onSuccess: () => { toast.success(t('billing_saved')); qc.invalidateQueries({ queryKey: ['subscription'] }); onClose(); },
    onError: (e) => toast.error(apiError(e)),
  });
  return (
    <Sheet open={open} onClose={onClose} title={t('billing_details')}>
      <p className="-mt-1 mb-3 text-[13.5px] text-slate-500">{t('billing_details_sub')}</p>
      <div className="space-y-3">
        <Field label={t('company_name')} value={form.companyName} maxLength={120} onChange={(e) => set('companyName')(e.target.value)} />
        <Field label={t('gstin_optional')} value={form.gstin} maxLength={15} autoCapitalize="characters" hint={t('gstin_hint')} onChange={(e) => set('gstin')(e.target.value.toUpperCase())} />
        <Field label={t('billing_address')} value={form.billingAddress} maxLength={300} onChange={(e) => set('billingAddress')(e.target.value)} />
        <Field label={t('city')} value={form.city} maxLength={80} onChange={(e) => set('city')(e.target.value)} />
        <SelectField label={t('state')} value={form.state} onChange={set('state')} options={states} placeholder={t('choose_state')} />
      </div>
      <Btn className="mt-4" loading={save.isPending} onClick={() => save.mutate()}>{t('save')}</Btn>
    </Sheet>
  );
};

export const useSubscription = () =>
  useQuery<SubscriptionInfo>({ queryKey: ['subscription'], queryFn: () => fleetService.subscription().then((r) => r.data.data), staleTime: 30_000 });

const FEATURES: { icon: typeof Phone; key: TranslationKey }[] = [
  { icon: BriefcaseBusiness, key: 'sub_feature_jobs' },
  { icon: Users, key: 'sub_feature_book' },
  { icon: Phone, key: 'sub_feature_call' },
  { icon: MapPinned, key: 'sub_feature_track' },
];

export const PriceTable = ({ plan }: { plan: SubscriptionInfo['plan'] }) => {
  const t = useT();
  return (
    <div className="divide-y divide-slate-100 rounded-2xl bg-slate-50 text-[14.5px]">
      <div className="flex justify-between px-4 py-3"><span className="text-slate-600">{t('plan_price')}</span><span className="font-semibold text-brand-navy">₹{rupees(plan.baseAmount)}</span></div>
      <div className="flex justify-between px-4 py-3"><span className="text-slate-600">{t('gst', { p: plan.gstRatePercent })}</span><span className="font-semibold text-brand-navy">₹{rupees(plan.gstAmount)}</span></div>
      <div className="flex justify-between px-4 py-3.5"><span className="font-bold text-brand-navy">{t('total')}</span><span className="text-[18px] font-extrabold text-brand-navy">₹{rupees(plan.totalAmount)}</span></div>
    </div>
  );
};

/* Shown when an owner tries a paid action without a plan */
export const PaywallSheet = ({ open, onClose }: { open: boolean; onClose: () => void }) => {
  const t = useT();
  const navigate = useNavigate();
  const { data } = useSubscription();
  return (
    <Sheet open={open} onClose={onClose}>
      <div className="flex flex-col items-center text-center">
        <span className="grid h-16 w-16 place-items-center rounded-3xl bg-gradient-to-br from-brand-orange to-brand-ember text-white shadow-gold"><Crown className="h-8 w-8" /></span>
        <h2 className="mt-3 text-[20px] font-bold text-brand-navy">{t('sub_required')}</h2>
        <p className="mt-1 text-[14px] text-slate-500">{t('sub_required_sub', { a: data ? rupees(data.plan.baseAmount) : '999' })}</p>
      </div>
      <ul className="my-4 space-y-2">
        {FEATURES.map(({ icon: Icon, key }) => (
          <li key={key} className="flex items-center gap-3 text-[14.5px] text-brand-navy"><Icon className="h-5 w-5 text-brand-orange" />{t(key)}</li>
        ))}
      </ul>
      <Btn onClick={() => { onClose(); navigate('/fleet/subscription'); }}>{t('see_plan')}</Btn>
    </Sheet>
  );
};

export const SubscriptionPage = () => {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { data, isLoading } = useSubscription();
  const [choosing, setChoosing] = useState(false);
  const [editingBilling, setEditingBilling] = useState(false);
  const orderId = params.get('order');

  // Back from PhonePe: confirm the order with the server
  const { data: orderState } = useQuery({
    queryKey: ['order', orderId],
    queryFn: () => fleetService.orderStatus(orderId!).then((r) => r.data.data.status as string),
    enabled: !!orderId,
    refetchInterval: (q) => (q.state.data === 'PENDING' ? 4000 : false),
  });
  useEffect(() => {
    if (!orderState || orderState === 'PENDING') return;
    qc.invalidateQueries({ queryKey: ['subscription'] });
    qc.invalidateQueries({ queryKey: ['fleet-me'] });
    if (orderState === 'SUCCESS') toast.success(t('pay_status_SUCCESS'));
    else toast.error(t('pay_status_FAILED'));
    setParams({}, { replace: true });
  }, [orderState, qc, toast, t, setParams]);

  const checkout = useMutation({
    mutationFn: (method: 'PHONEPE' | 'CASH') => fleetService.checkout(method),
    onSuccess: (res) => {
      setChoosing(false);
      if (res.data.data.redirectUrl) { window.location.href = res.data.data.redirectUrl; return; }
      qc.invalidateQueries({ queryKey: ['subscription'] });
    },
    onError: (e) => toast.error(apiError(e)),
  });

  if (isLoading || !data) return <><TopBar /><Spinner /></>;
  const pendingCash = data.payments.find((p) => p.method === 'CASH' && p.status === 'PENDING');

  return (
    <>
      <TopBar />
      <ScreenTitle title={t('subscription')} className="pt-1" />
      <div className="space-y-4 px-4 pb-8">
        {orderId && orderState === 'PENDING' && (
          <Card className="flex items-center gap-3"><Loader2 className="h-5 w-5 animate-spin text-brand-orange" /><span className="text-[14px] font-semibold">{t('checking_payment')}</span></Card>
        )}

        {/* Plan card */}
        <div className="overflow-hidden rounded-3xl bg-gradient-to-br from-brand-navy via-brand-deep to-brand-ink p-5 text-white shadow-card">
          <div className="flex items-start justify-between">
            <div>
              <p className="flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-wide text-orange-300"><Crown className="h-4 w-4" /> {t('sub_title')}</p>
              <p className="mt-2 text-[34px] font-extrabold leading-none">₹{rupees(data.plan.baseAmount)}<span className="text-[15px] font-semibold text-white/60"> / {data.plan.days} days + GST</span></p>
            </div>
            {data.active && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-1 text-[12px] font-bold text-emerald-300 ring-1 ring-emerald-400/40"><BadgeCheck className="h-3.5 w-3.5" /> {t('status_APPROVED')}</span>}
          </div>
          <p className="mt-2 text-[13.5px] text-white/70">{t('sub_sub')}</p>
          <ul className="mt-4 grid grid-cols-1 gap-2">
            {FEATURES.map(({ key }) => (
              <li key={key} className="flex items-center gap-2.5 text-[14px]"><span className="grid h-6 w-6 place-items-center rounded-full bg-white/10"><Check className="h-3.5 w-3.5 text-orange-300" strokeWidth={3} /></span>{t(key)}</li>
            ))}
          </ul>
          <p className={cn('mt-4 rounded-2xl px-3 py-2 text-[13.5px] font-semibold', data.active ? 'bg-emerald-500/15 text-emerald-200' : 'bg-white/10 text-white/80')}>
            {data.active && data.endsAt ? t('sub_active', { d: format(new Date(data.endsAt), 'd MMM yyyy') }) : t('sub_inactive')}
          </p>
        </div>

        <PriceTable plan={data.plan} />

        {pendingCash ? (
          <Card className="flex gap-3 ring-1 ring-amber-200">
            <Clock3 className="mt-0.5 h-6 w-6 shrink-0 text-amber-600" />
            <div>
              <p className="text-[15px] font-bold text-amber-900">{t('cash_pending')}</p>
              <p className="mt-0.5 text-[13.5px] text-amber-800">{t('cash_pending_sub', { a: rupees(pendingCash.totalAmount) })}</p>
              <p className="mt-1 text-[12px] text-slate-400">#{pendingCash.orderId}</p>
            </div>
          </Card>
        ) : (
          <Btn onClick={() => setChoosing(true)}><IndianRupee className="h-5 w-5" /> {data.active ? t('renew') : t('subscribe')} · ₹{rupees(data.plan.totalAmount)}</Btn>
        )}

        <Card className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-500"><Building2 className="h-5 w-5" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-bold text-brand-navy">{t('billing_details')}</p>
            {data.billing.companyName || data.billing.state ? (
              <p className="mt-0.5 text-[13px] text-slate-500">
                {[data.billing.companyName, data.billing.gstin, [data.billing.city, data.billing.state].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}
              </p>
            ) : <p className="mt-0.5 text-[13px] text-slate-500">{t('billing_missing')}</p>}
          </div>
          <button type="button" aria-label={t('edit')} onClick={() => setEditingBilling(true)} className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-brand-orange active:bg-orange-50"><Pencil className="h-5 w-5" /></button>
        </Card>

        {data.payments.length > 0 && (
          <section className="overflow-hidden rounded-3xl glass glass-edge shadow-card">
            <p className="px-4 pb-2 pt-4 text-[16px] font-bold text-brand-navy">{t('payment_history')}</p>
            <div className="divide-y divide-slate-100">
              {data.payments.map((p) => (
                <div key={p.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-500">{p.method === 'CASH' ? <Wallet className="h-5 w-5" /> : <Smartphone className="h-5 w-5" />}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[14.5px] font-semibold text-brand-navy">₹{rupees(p.totalAmount)} · {p.method === 'CASH' ? t('pay_cash') : 'PhonePe'}</p>
                    <p className="truncate text-[12px] text-slate-400">{format(new Date(p.createdAt), 'd MMM yyyy')} · {p.invoiceNumber ? `${t('invoice')} ${p.invoiceNumber}` : `#${p.orderId}`}</p>
                  </div>
                  {p.invoiceKind ? (
                    <button type="button"
                      onClick={() => openFetchedLink(() => fleetService.invoiceLink(p.id).then((r) => r.data.data.url as string), { download: true }).catch((e) => toast.error(apiError(e)))}
                      className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-orange-50 px-2.5 py-2 text-[12.5px] font-bold text-brand-orange active:bg-orange-100">
                      <FileDown className="h-4 w-4" /> {p.invoiceKind === 'TAX_INVOICE' ? t('invoice') : t('receipt')}
                    </button>
                  ) : (
                    <StatusPill status={p.status === 'PENDING' ? 'PENDING' : 'REJECTED'} label={t(`pay_status_${p.status}` as TranslationKey)} />
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      <BillingSheet open={editingBilling} onClose={() => setEditingBilling(false)} billing={data.billing} states={data.states} />

      <Sheet open={choosing} onClose={() => setChoosing(false)} title={data.active ? t('renew') : t('subscribe')}>
        <PriceTable plan={data.plan} />
        <div className="mt-4 space-y-2.5">
          <Btn disabled={!data.onlineAvailable} loading={checkout.isPending && checkout.variables === 'PHONEPE'} onClick={() => checkout.mutate('PHONEPE')}>
            <Smartphone className="h-5 w-5" /> {data.onlineAvailable ? t('pay_online') : t('online_unavailable')}
          </Btn>
          <Btn variant="outline" loading={checkout.isPending && checkout.variables === 'CASH'} onClick={() => checkout.mutate('CASH')}>
            <Wallet className="h-5 w-5" /> {t('pay_cash')}
          </Btn>
        </div>
      </Sheet>
    </>
  );
};
