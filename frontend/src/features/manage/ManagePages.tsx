/* The owner's books (free): this month, bills to approve, the driver ledger, vehicles and papers, trips and staff
   logins. Owners open them under /fleet/manage, their manager / accountant under /staff. */
import { useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, formatDistanceToNow } from 'date-fns';
import {
  AlertTriangle, BadgeCheck, CalendarClock, Download, FileText, Gauge, IndianRupee, MessageCircle, Plus, Receipt, Route as RouteIcon,
  Truck, UserPlus, Users, Wallet, Wrench,
} from 'lucide-react';
import { Btn, Card, EmptyState, Field, ScreenTitle, SelectField, Sheet, Spinner, StatusPill, TopBar } from '../../components/app/ui';
import { PhotoPicker } from '../../components/app/PhotoPicker';
import { useToast } from '../../components/ui/Toast';
import { useT, type TranslationKey } from '../../i18n';
import { apiError, fileUrl, manageService } from '../../services/api';
import { uploadDocument } from '../../services/cloudinary';
import { vehicleEmoji, vehicleKey } from '../../config/vehicles';
import { cn } from '../../lib/utils';
import { openFetchedLink, openLink } from '../../lib/openLink';
import {
  BalanceText, BillDetails, BillRow, BillSheet, CAT_EMOJI, PAPERS, PAY_TYPES, MonthBar, Stat, inr, signedInr, thisMonth,
  useCan, useManageBase, useManageMe, type Bill, type Entry, type PayType,
} from './shared';

type Summary = {
  month: string;
  totals: { spent: number; freight: number; driverPay: number; profit: number; trips: number; litres: number; paidToDrivers: number; pendingBills: number; pendingPaise: number; flagged: number };
  byCategory: Record<string, number>;
  vehicles: { id: string; registrationNumber: string; vehicleType: string; trips: number; km: number; litres: number; kmpl: number | null; avgKmpl: number | null; fuel: number; toll: number; repair: number; other: number; spent: number; freight: number; driverPay: number; profit: number; flagged: number }[];
  drivers: { id: string; name: string; payType: PayType; payPaise: number; earned: number; bills: number; paid: number; balance: number }[];
};
type Overview = {
  month: string; pendingBills: number; pendingPaise: number; flaggedBills: number; owedPaise: number; advancePaise: number;
  monthSpentPaise: number; monthLitres: number; monthTrips: number; drivers: number;
  papers: { id: string; docType: string; expiryDate: string; vehicleId: string; registrationNumber: string }[];
  serviceDue: { id: string; registrationNumber: string; currentKm: number; serviceDueKm: number }[];
};
type FleetDriverRow = { id: string; name: string; phone: string; payType: PayType; payPaise: number; isActive: boolean; source: string; notes: string | null; onApp: boolean; photoUrl: string | null; balance: number; pendingBills: number; joinedOn?: string; leftOn?: string | null };
type VehicleRow = { id: string; registrationNumber: string; vehicleType: string; manufacturer: string; model: string; photo: string | null; verificationStatus: string; currentKm: number | null; serviceDueKm: number | null; avgKmpl: number | null; papers: Paper[] };
type Paper = { id: string; docType: string; number: string | null; expiryDate: string; fileUrl: string | null };
type TripRow = {
  id: string; bookingId: string | null; fromLocation: string; toLocation: string | null; startDate: string; endDate: string | null; startKm: number | null; endKm: number | null;
  freightPaise: number | null; driverPayPaise: number | null; status: 'ONGOING' | 'COMPLETED' | 'CANCELLED'; notes: string | null;
  vehicle: { id: string; registrationNumber: string; vehicleType: string } | null; fleetDriver: { id: string; name: string; payType: PayType; payPaise: number } | null; _count: { expenses: number };
};

export const useOverview = (enabled = true) =>
  useQuery<Overview>({ queryKey: ['manage-overview'], queryFn: () => manageService.overview().then((r) => r.data.data), enabled, refetchInterval: 60_000 });
const useDrivers = () => useQuery<FleetDriverRow[]>({ queryKey: ['manage-drivers'], queryFn: () => manageService.drivers().then((r) => r.data.data) });
const useVehicles = () => useQuery<VehicleRow[]>({ queryKey: ['manage-vehicles'], queryFn: () => manageService.vehicles().then((r) => r.data.data) });

/* Everything that changes after money moves */
const useRefreshBooks = () => {
  const qc = useQueryClient();
  return () => Promise.all(['manage-overview', 'manage-summary', 'manage-bills', 'manage-drivers', 'manage-driver', 'manage-vehicle', 'manage-vehicles', 'manage-trips'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
};

const daysTo = (d: string) => Math.ceil((new Date(d).getTime() - Date.now()) / 864e5);
const payLabel = (t: ReturnType<typeof useT>, type: PayType, paise: number) => `${inr(paise)}${t(`m_per_${type}` as TranslationKey)}`;

/* ── Home: this month ── */
export const ManageHome = () => {
  const t = useT();
  const navigate = useNavigate();
  const base = useManageBase();
  const { data: me } = useManageMe();
  const canMoney = useCan('money'), canFleet = useCan('fleet'), canStaff = useCan('staff');
  const [month, setMonth] = useState(thisMonth());
  const { data: ov } = useOverview();
  const { data: s, isLoading } = useQuery<Summary>({ queryKey: ['manage-summary', month], queryFn: () => manageService.summary(month).then((r) => r.data.data) });
  const { data: drivers = [] } = useDrivers();
  const { data: vehicles = [] } = useVehicles();
  const [billOpen, setBillOpen] = useState(false);
  const refresh = useRefreshBooks();
  const isStaff = base === '/staff';

  const download = async () => {
    const res = await manageService.summaryCsv(month);
    const url = URL.createObjectURL(res.data as Blob);
    const a = document.createElement('a'); a.href = url; a.download = `rajworthman-${month}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  const share = () => {
    if (!s) return;
    const lines = [`${me?.business ?? 'RajWorthman'} · ${format(new Date(`${month}-01T00:00:00`), 'MMMM yyyy')}`,
      `${t('m_spent')}: ${inr(s.totals.spent)}`, `${t('m_freight')}: ${inr(s.totals.freight)}`, `${t('m_driver_pay')}: ${inr(s.totals.driverPay)}`, `${t('m_profit')}: ${signedInr(s.totals.profit)}`,
      `${t('m_trips')}: ${s.totals.trips} · ${t('m_litres')}: ${s.totals.litres}`,
      ...s.vehicles.filter((v) => v.spent || v.trips).map((v) => `${v.registrationNumber}: ${inr(v.spent)}${v.kmpl ? ` · ${v.kmpl} ${t('m_kmpl')}` : ''}`)];
    void openLink(`https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`);
  };

  const tiles = [
    { key: 'bills', show: true, icon: Receipt, label: t('m_bills_to_approve'), value: String(ov?.pendingBills ?? 0), sub: ov?.pendingBills ? inr(ov.pendingPaise) : '', hot: !!ov?.pendingBills, to: `${base}/bills` },
    { key: 'ledger', show: true, icon: Wallet, label: t('m_ledger'), value: ov ? inr(ov.owedPaise) : '—', sub: t('m_owe_drivers'), hot: false, to: `${base}/drivers` },
    { key: 'vehicles', show: true, icon: Truck, label: t('m_vehicles'), value: String(vehicles.length), sub: ov?.papers.length ? `${ov.papers.length} ${t('m_papers_due').toLowerCase()}` : '', hot: !!ov?.papers.length, to: `${base}/vehicles` },
    { key: 'trips', show: true, icon: RouteIcon, label: t('m_trips'), value: String(ov?.monthTrips ?? 0), sub: t('m_this_month'), hot: false, to: `${base}/trips` },
  ];

  return (
    <div className="pb-8">
      {isStaff ? (
        <div style={{ paddingTop: 'env(safe-area-inset-top)' }}><ScreenTitle title={me?.business ?? t('manage_title')} sub={me ? `${me.name} · ${t(`m_role_${me.actor}` as TranslationKey)}` : undefined} /></div>
      ) : <TopBar title={t('manage_title')} right={<span className="mr-2 rounded-full bg-emerald-100 px-2.5 py-1 text-[11.5px] font-bold text-emerald-700">{t('m_free')}</span>} />}

      <div className="space-y-4 px-4 pt-1">
        <div className="grid grid-cols-2 gap-2.5">
          {tiles.filter((x) => x.show).map((x) => (
            <button key={x.key} onClick={() => navigate(x.to)} className={cn('pressable flex items-center gap-3 rounded-2xl glass glass-edge p-3 text-left shadow-glass-sm', x.hot && 'ring-2 ring-brand-orange/50')}>
              <span className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-2xl', x.hot ? 'bg-brand-orange text-white' : 'bg-brand-orange/10 text-brand-orange')}><x.icon className="h-5 w-5" /></span>
              <span className="min-w-0">
                <span className="block truncate text-[18px] font-bold leading-tight text-brand-navy">{x.value}</span>
                <span className="block truncate text-[12px] font-semibold text-slate-500">{x.label}</span>
                {x.sub && <span className="block truncate text-[11.5px] text-slate-400">{x.sub}</span>}
              </span>
            </button>
          ))}
        </div>

        <div className="stagger grid grid-cols-4 gap-2">
          {[
            { key: 'bill', show: canMoney, emoji: '🧾', label: t('m_add_bill'), onClick: () => setBillOpen(true) },
            { key: 'trip', show: canFleet, emoji: '🛣️', label: t('m_add_trip'), onClick: () => navigate(`${base}/trips?add=1`) },
            { key: 'driver', show: canFleet, emoji: '🧑‍✈️', label: t('m_add_driver'), onClick: () => navigate(`${base}/drivers?add=1`) },
            { key: 'staff', show: canStaff, emoji: '👥', label: t('m_staff'), onClick: () => navigate(`${base}/staff`) },
          ].filter((q) => q.show).map((q) => (
            <button key={q.key} onClick={q.onClick} className="pressable glass glass-edge flex flex-col items-center gap-1.5 rounded-2xl px-1 py-3 shadow-glass-sm">
              <span className="grid h-10 w-10 place-items-center rounded-2xl bg-white text-[20px] shadow-sm" aria-hidden>{q.emoji}</span>
              <span className="line-clamp-2 text-center text-[11.5px] font-bold leading-tight text-brand-navy">{q.label}</span>
            </button>
          ))}
        </div>

        {/* Things that need doing soon */}
        {ov && (ov.papers.length > 0 || ov.serviceDue.length > 0 || ov.flaggedBills > 0) && (
          <Card className="space-y-2">
            {ov.flaggedBills > 0 && (
              <button onClick={() => navigate(`${base}/bills?flagged=1`)} className="pressable flex w-full items-center gap-2.5 text-left">
                <AlertTriangle className="h-5 w-5 shrink-0 text-red-500" /><span className="flex-1 text-[14px] font-semibold text-red-700">{t('m_flagged')}: {ov.flaggedBills}</span>
              </button>
            )}
            {ov.papers.map((p) => {
              const d = daysTo(p.expiryDate);
              return (
                <button key={p.id} onClick={() => navigate(`${base}/vehicles/${p.vehicleId}`)} className="pressable flex w-full items-center gap-2.5 text-left">
                  <CalendarClock className={cn('h-5 w-5 shrink-0', d <= 3 ? 'text-red-500' : 'text-amber-500')} />
                  <span className="flex-1 text-[14px] text-brand-navy"><b>{t(`paper_${p.docType}` as TranslationKey)}</b> · {p.registrationNumber}</span>
                  <span className={cn('text-[12.5px] font-bold', d <= 0 ? 'text-red-600' : 'text-amber-700')}>{d <= 0 ? t('m_expired', { d: format(new Date(p.expiryDate), 'd MMM') }) : t('m_days_left', { n: d })}</span>
                </button>
              );
            })}
            {ov.serviceDue.map((v) => (
              <button key={v.id} onClick={() => navigate(`${base}/vehicles/${v.id}`)} className="pressable flex w-full items-center gap-2.5 text-left">
                <Wrench className="h-5 w-5 shrink-0 text-amber-500" /><span className="flex-1 text-[14px] text-brand-navy"><b>{t('m_service_due')}</b> · {v.registrationNumber}</span>
                <span className="text-[12.5px] font-semibold text-slate-500">{v.serviceDueKm.toLocaleString('en-IN')} km</span>
              </button>
            ))}
          </Card>
        )}

        <MonthBar month={month} onChange={setMonth} />
        {isLoading || !s ? <Spinner /> : (
          <>
            <div className="grid grid-cols-2 gap-2.5">
              <Stat label={t('m_spent')} value={inr(s.totals.spent)} sub={`${s.totals.litres} L`} />
              <Stat label={t('m_freight')} value={inr(s.totals.freight)} sub={`${s.totals.trips} ${t('m_trips').toLowerCase()}`} tone="green" />
              <Stat label={t('m_driver_pay')} value={inr(s.totals.driverPay)} />
              <Stat label={t('m_profit')} value={signedInr(s.totals.profit)} tone={s.totals.profit >= 0 ? 'green' : 'red'} />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <Btn variant="outline" size="md" onClick={() => void download()}><Download className="h-4 w-4" /> {t('m_download')}</Btn>
              <Btn variant="outline" size="md" onClick={share}><MessageCircle className="h-4 w-4" /> {t('m_share_whatsapp')}</Btn>
            </div>

            {Object.keys(s.byCategory).length > 0 && (
              <Card>
                <p className="mb-2 text-[15px] font-bold text-brand-navy">{t('m_by_category')}</p>
                <div className="space-y-2">
                  {Object.entries(s.byCategory).sort((a, b) => b[1] - a[1]).map(([c, p]) => (
                    <div key={c}>
                      <div className="flex justify-between text-[13px]"><span className="font-semibold text-brand-navy">{CAT_EMOJI[c]} {t(`cat_${c}` as TranslationKey)}</span><span className="font-bold text-brand-navy">{inr(p)}</span></div>
                      <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-gradient-to-r from-brand-orange to-brand-ember" style={{ width: `${Math.max(3, Math.round((p / Math.max(s.totals.spent, 1)) * 100))}%` }} /></div>
                    </div>
                  ))}
                </div>
              </Card>
            )}

            {s.vehicles.length > 0 && (
              <section>
                <p className="mb-2 px-1 text-[13px] font-bold uppercase tracking-wide text-slate-400">{t('m_by_vehicle')}</p>
                <div className="space-y-2.5">
                  {s.vehicles.map((v) => {
                    const low = v.kmpl != null && v.avgKmpl != null && v.kmpl < v.avgKmpl * 0.75;
                    return (
                      <button key={v.id} onClick={() => navigate(`${base}/vehicles/${v.id}`)} className="pressable w-full rounded-2xl glass glass-edge p-3 text-left shadow-glass-sm">
                        <div className="flex items-center gap-2">
                          <span className="text-[20px]" aria-hidden>{vehicleEmoji(v.vehicleType)}</span>
                          <span className="flex-1 truncate text-[15px] font-bold text-brand-navy">{v.registrationNumber}</span>
                          <span className={cn('text-[14px] font-bold', v.profit >= 0 ? 'text-emerald-700' : 'text-red-600')}>{signedInr(v.profit)}</span>
                        </div>
                        <p className="mt-1 text-[12.5px] text-slate-500">
                          {v.trips} {t('m_trips').toLowerCase()} · {v.km.toLocaleString('en-IN')} km · {v.litres} L · {t('m_spent')} {inr(v.spent)}
                          {v.kmpl != null && <span className={cn('ml-1 font-semibold', low ? 'text-red-600' : 'text-brand-navy')}>· {v.kmpl} {t('m_kmpl')}{low ? ' ⚠' : ''}</span>}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {s.drivers.length > 0 && (
              <section>
                <p className="mb-2 px-1 text-[13px] font-bold uppercase tracking-wide text-slate-400">{t('m_by_driver')}</p>
                <Card className="divide-y divide-slate-100 p-0">
                  {s.drivers.map((d) => (
                    <button key={d.id} onClick={() => navigate(`${base}/drivers/${d.id}`)} className="pressable flex w-full items-center gap-3 px-4 py-3 text-left">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-bold text-brand-navy">{d.name}</span>
                        <span className="block truncate text-[12.5px] text-slate-500">{t('m_driver_pay')} {inr(d.earned)} · {t('m_entry_PAYMENT')} {inr(d.paid)}</span>
                      </span>
                      <BalanceText paise={d.balance} className="text-[13px]" />
                    </button>
                  ))}
                </Card>
              </section>
            )}
          </>
        )}
      </div>

      <BillSheet open={billOpen} onClose={() => setBillOpen(false)} driverMode={false}
        target={{ vehicles, drivers: drivers.filter((d) => d.isActive) }} send={(d) => manageService.addBill(d)} onSaved={() => void refresh()} />
    </div>
  );
};

/* ── Bills ── */
const BILL_TABS = ['PENDING', 'ACCEPTED', 'REJECTED', 'REVERSED'] as const;
export const ManageBills = () => {
  const t = useT();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const status = (params.get('status') as (typeof BILL_TABS)[number]) || 'PENDING';
  const flagged = params.get('flagged') === '1';
  const canMoney = useCan('money');
  const refresh = useRefreshBooks();
  const [open, setOpen] = useState<Bill | null>(null);
  const [why, setWhy] = useState<{ mode: 'REJECT' | 'REVERSE'; text: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const { data: drivers = [] } = useDrivers();
  const { data: vehicles = [] } = useVehicles();

  const q = useInfiniteQuery({
    queryKey: ['manage-bills', status, flagged],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => manageService.bills({ status: flagged ? undefined : status, flagged: flagged ? '1' : undefined, page: pageParam }).then((r) => r.data as { data: Bill[]; page: number; pages: number }),
    getNextPageParam: (last) => (last.page < last.pages ? last.page + 1 : undefined),
  });
  const rows = q.data?.pages.flatMap((p) => p.data) ?? [];

  const act = useMutation({
    mutationFn: async (a: { id: string; kind: 'ACCEPT' | 'REJECT' | 'REVERSE'; reason?: string }) =>
      a.kind === 'REVERSE' ? manageService.reverseBill(a.id, a.reason ?? '') : manageService.reviewBill(a.id, a.kind, a.reason),
    onSuccess: () => { setOpen(null); setWhy(null); void refresh(); toast.success(t('saved')); },
    onError: (e) => toast.error(apiError(e)),
  });

  return (
    <>
      <TopBar title={t('m_bills')} right={canMoney ? <Btn size="sm" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> {t('m_add_bill')}</Btn> : undefined} />
      <div className="px-4 pb-8">
        <div className="no-scrollbar -mx-4 mb-3 flex gap-2 overflow-x-auto px-4 py-1" data-noswipe>
          {BILL_TABS.map((s) => (
            <button key={s} onClick={() => setParams({ status: s }, { replace: true })} className={cn('pressable shrink-0 rounded-full px-4 py-2 text-[13.5px] font-bold', !flagged && status === s ? 'bg-brand-navy text-white' : 'glass text-brand-navy')}>
              {t(`m_status_${s}` as TranslationKey)}
            </button>
          ))}
          <button onClick={() => setParams({ flagged: '1' }, { replace: true })} className={cn('pressable shrink-0 rounded-full px-4 py-2 text-[13.5px] font-bold', flagged ? 'bg-red-600 text-white' : 'glass text-red-600')}>⚠ {t('m_flagged')}</button>
        </div>
        {q.isLoading ? <Spinner /> : rows.length === 0 ? <EmptyState icon={<Receipt className="h-9 w-9" />} title={t('m_empty_bills')} /> : (
          <div className="space-y-2">
            {rows.map((b) => <BillRow key={b.id} b={b} onClick={() => setOpen(b)} />)}
            {q.hasNextPage && <Btn variant="outline" size="md" className="w-full" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>{t('m_see_all')}</Btn>}
          </div>
        )}
      </div>

      <Sheet open={!!open} onClose={() => { setOpen(null); setWhy(null); }} title={open ? `${CAT_EMOJI[open.category] ?? ''} ${t(`cat_${open.category}` as TranslationKey)}` : ''}>
        {open && (
          <div className="max-h-[72vh] space-y-4 overflow-y-auto" data-noswipe>
            <BillDetails b={open} />
            {canMoney && why && (
              <div className="space-y-3">
                <Field label={why.mode === 'REJECT' ? t('m_reject_reason') : t('m_reverse_reason')} value={why.text} onChange={(e) => setWhy({ ...why, text: e.target.value })} autoFocus />
                <div className="grid grid-cols-2 gap-3">
                  <Btn variant="outline" onClick={() => setWhy(null)}>{t('cancel')}</Btn>
                  <Btn variant="danger" disabled={why.text.trim().length < 3} loading={act.isPending} onClick={() => act.mutate({ id: open.id, kind: why.mode, reason: why.text.trim() })}>{why.mode === 'REJECT' ? t('m_reject') : t('m_reverse')}</Btn>
                </div>
              </div>
            )}
            {canMoney && !why && open.status === 'PENDING' && (
              <div className="grid grid-cols-2 gap-3">
                <Btn variant="danger" onClick={() => setWhy({ mode: 'REJECT', text: '' })}>{t('m_reject')}</Btn>
                <Btn loading={act.isPending} onClick={() => act.mutate({ id: open.id, kind: 'ACCEPT' })}><BadgeCheck className="h-5 w-5" /> {t('m_accept')}</Btn>
              </div>
            )}
            {canMoney && !why && open.status === 'ACCEPTED' && <Btn variant="outline" onClick={() => setWhy({ mode: 'REVERSE', text: '' })}>{t('m_reverse')}</Btn>}
          </div>
        )}
      </Sheet>
      <BillSheet open={adding} onClose={() => setAdding(false)} driverMode={false} target={{ vehicles, drivers: drivers.filter((d) => d.isActive) }} send={(d) => manageService.addBill(d)} onSaved={() => void refresh()} />
    </>
  );
};

/* ── Drivers ── */
export const ManageDrivers = () => {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const base = useManageBase();
  const [params, setParams] = useSearchParams();
  const canFleet = useCan('fleet');
  const { data = [], isLoading } = useDrivers();
  const refresh = useRefreshBooks();
  const adding = params.get('add') === '1' && canFleet;
  const blank = () => ({ name: '', phone: '', payType: 'PER_TRIP' as PayType, pay: '', joinedOn: format(new Date(), 'yyyy-MM-dd') });
  const [form, setForm] = useState(blank);
  const add = useMutation({
    mutationFn: () => manageService.addDriver(form),
    onSuccess: () => { setParams({}, { replace: true }); setForm(blank()); void refresh(); toast.success(t('saved')); },
    onError: (e) => toast.error(apiError(e)),
  });
  const active = data.filter((d) => d.isActive), past = data.filter((d) => !d.isActive);

  return (
    <>
      <TopBar title={t('m_drivers')} right={canFleet ? <Btn size="sm" onClick={() => setParams({ add: '1' }, { replace: true })}><UserPlus className="h-4 w-4" /> {t('m_add_driver')}</Btn> : undefined} />
      <div className="space-y-4 px-4 pb-8">
        {isLoading ? <Spinner /> : data.length === 0 ? <EmptyState icon={<Users className="h-9 w-9" />} title={t('m_empty_drivers')} sub={t('m_empty_drivers_sub')} /> : (
          [{ rows: active, label: '' }, { rows: past, label: t('m_inactive') }].filter((g) => g.rows.length).map((g) => (
            <section key={g.label || 'active'}>
              {g.label && <p className="mb-2 px-1 text-[13px] font-bold uppercase tracking-wide text-slate-400">{g.label}</p>}
              <div className="space-y-2">
                {g.rows.map((d) => (
                  <button key={d.id} onClick={() => navigate(`${base}/drivers/${d.id}`)} className={cn('pressable flex w-full items-center gap-3 rounded-2xl glass glass-edge p-3 text-left shadow-glass-sm', !d.isActive && 'opacity-70')}>
                    {d.photoUrl ? <img src={fileUrl(d.photoUrl)} alt="" className="h-11 w-11 shrink-0 rounded-2xl object-cover" /> : <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-brand-navy text-[17px] font-bold text-white">{d.name.charAt(0)}</span>}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1 truncate text-[15px] font-bold text-brand-navy">{d.name}{d.onApp && <BadgeCheck className="h-4 w-4 shrink-0 text-brand-orange" />}</span>
                      <span className="block truncate text-[12.5px] text-slate-500">{t(`pay_${d.payType}` as TranslationKey)} · {payLabel(t, d.payType, d.payPaise)}{d.pendingBills ? ` · 🧾 ${d.pendingBills}` : ''}</span>
                    </span>
                    <BalanceText paise={d.balance} className="text-right text-[12.5px]" />
                  </button>
                ))}
              </div>
            </section>
          ))
        )}
      </div>
      <Sheet open={adding} onClose={() => setParams({}, { replace: true })} title={t('m_add_driver')}>
        <div className="space-y-4">
          <Field label={t('m_driver_name')} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Field label={t('mobile_number')} inputMode="numeric" maxLength={10} lead="+91" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/\D/g, '') })} />
          <PayTermsFields payType={form.payType} pay={form.pay} onChange={(payType, pay) => setForm({ ...form, payType, pay })} />
          <Field label={t('m_joined_on')} type="date" value={form.joinedOn} onChange={(e) => setForm({ ...form, joinedOn: e.target.value })} />
          <Btn loading={add.isPending} onClick={() => add.mutate()}>{t('save')}</Btn>
        </div>
      </Sheet>
    </>
  );
};

const PayTermsFields = ({ payType, pay, onChange }: { payType: PayType; pay: string; onChange: (t: PayType, p: string) => void }) => {
  const t = useT();
  return (
    <>
      <div>
        <p className="mb-1.5 text-[13px] font-semibold text-slate-600">{t('m_pay_type')}</p>
        <div className="grid grid-cols-3 gap-2">
          {PAY_TYPES.map((p) => (
            <button key={p} type="button" onClick={() => onChange(p, pay)} className={cn('pressable rounded-2xl border-2 px-2 py-3 text-[12.5px] font-bold', payType === p ? 'border-brand-orange bg-brand-orange/10 text-brand-navy' : 'border-slate-200 bg-white/70 text-slate-600')}>{t(`pay_${p}` as TranslationKey)}</button>
          ))}
        </div>
      </div>
      <Field label={`${t('m_pay_amount')} ${t(`m_per_${payType}` as TranslationKey)}`} inputMode="decimal" lead="₹" value={pay} onChange={(e) => onChange(payType, e.target.value)} />
    </>
  );
};

type DriverBook = FleetDriverRow & { entries: (Entry & { reversedBy: { id: string; createdAt: string; note: string | null } | null })[]; bills: Bill[]; trips: (TripRow & { vehicle: { registrationNumber: string } | null })[] };
export const ManageDriverAccount = () => {
  const { id = '' } = useParams();
  const t = useT();
  const toast = useToast();
  const canMoney = useCan('money'), canFleet = useCan('fleet');
  const refresh = useRefreshBooks();
  const { data: d, isLoading } = useQuery<DriverBook>({ queryKey: ['manage-driver', id], queryFn: () => manageService.driver(id).then((r) => r.data.data) });
  const [entry, setEntry] = useState<{ kind: 'ADVANCE' | 'PAYMENT' | 'ADJUSTMENT'; amount: string; note: string; direction: 'OWE_DRIVER' | 'DRIVER_OWES' } | null>(null);
  const [reverse, setReverse] = useState<{ id: string; reason: string } | null>(null);
  const [terms, setTerms] = useState<{ payType: PayType; pay: string; joinedOn: string } | null>(null);
  const [bill, setBill] = useState<Bill | null>(null);
  const [leaving, setLeaving] = useState<string | null>(null);
  // Salaries are usually paid early in the month for the month before
  const [salaryMonth, setSalaryMonth] = useState<string | null>(null);
  const [statementMonth, setStatementMonth] = useState<string | null>(null);
  const defaultSalaryMonth = () => (new Date().getDate() <= 10 ? format(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1), 'yyyy-MM') : thisMonth());
  const statementUrl = (month: string) => manageService.driverStatement(id, month).then((r) => r.data.data.url as string);
  const shareStatement = async (month: string) => {
    try {
      const url = await statementUrl(month);
      const [y, mo] = month.split('-').map(Number);
      await openLink(`https://wa.me/${/^\d{10}$/.test(d?.phone ?? '') ? `91${d!.phone}` : ''}?text=${encodeURIComponent(t('m_statement_msg', { m: format(new Date(y, mo - 1, 1), 'MMMM yyyy'), url }))}`);
    } catch (e) { toast.error(apiError(e)); }
  };

  const save = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => { setEntry(null); setReverse(null); setTerms(null); setLeaving(null); setSalaryMonth(null); void refresh(); toast.success(t('saved')); },
    onError: (e) => toast.error(apiError(e)),
  });

  if (isLoading || !d) return <><TopBar /><Spinner /></>;
  return (
    <>
      <TopBar title={d.name} />
      <div className="space-y-4 px-4 pb-8">
        <div className="rounded-3xl bg-gradient-to-br from-brand-navy to-brand-ink p-5 text-white shadow-card">
          <p className="text-[13px] text-white/60">{t('m_balance')}</p>
          <p className="text-[30px] font-bold leading-tight">{d.balance === 0 ? t('m_settled') : inr(d.balance)}</p>
          {d.balance !== 0 && <p className={cn('text-[13.5px] font-semibold', d.balance > 0 ? 'text-emerald-300' : 'text-amber-300')}>{d.balance > 0 ? t('m_owe_drivers') : t('m_advance_out')}</p>}
          <p className="mt-3 text-[13px] text-white/70">+91 {d.phone} · {t(`pay_${d.payType}` as TranslationKey)} {payLabel(t, d.payType, d.payPaise)} · {d.onApp ? t('m_on_app') : t('m_manual')}</p>
          {d.joinedOn && <p className="text-[12.5px] text-white/60">{t('m_joined', { d: format(new Date(d.joinedOn), 'd MMM yyyy') })}{d.leftOn ? ` · ${t('m_left', { d: format(new Date(d.leftOn), 'd MMM yyyy') })}` : ''}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {/^\d{10}$/.test(d.phone) && <a href={`tel:+91${d.phone}`} className="pressable rounded-full bg-white/10 px-3 py-1.5 text-[12.5px] font-semibold">{t('call')}</a>}
            {canFleet && <button onClick={() => setTerms({ payType: d.payType, pay: String(d.payPaise / 100), joinedOn: format(new Date(d.joinedOn ?? Date.now()), 'yyyy-MM-dd') })} className="pressable rounded-full bg-white/10 px-3 py-1.5 text-[12.5px] font-semibold">{t('m_edit_pay')}</button>}
            {canFleet && <button onClick={() => (d.isActive ? setLeaving(format(new Date(), 'yyyy-MM-dd')) : save.mutate(() => manageService.updateDriver(d.id, { isActive: true })))} className="pressable rounded-full bg-white/10 px-3 py-1.5 text-[12.5px] font-semibold">{d.isActive ? t('m_deactivate') : t('m_activate')}</button>}
            {canMoney && <button onClick={() => setStatementMonth(thisMonth())} className="pressable inline-flex items-center gap-1 rounded-full bg-white/10 px-3 py-1.5 text-[12.5px] font-semibold"><FileText className="h-3.5 w-3.5" /> {t('m_statement')}</button>}
          </div>
        </div>

        {canMoney && (
          <div className="grid grid-cols-3 gap-2">
            {([['ADVANCE', t('m_give_advance')], ['PAYMENT', t('m_record_payment')], ['ADJUSTMENT', t('m_adjust')]] as const).map(([k, label]) => (
              <Btn key={k} size="md" variant={k === 'PAYMENT' ? 'primary' : 'outline'} className="px-2 text-[13px]" onClick={() => setEntry({ kind: k, amount: '', note: '', direction: 'OWE_DRIVER' })}>{label}</Btn>
            ))}
          </div>
        )}
        {canMoney && d.payType === 'MONTHLY' && (
          <Btn variant="dark" size="md" className="w-full" onClick={() => setSalaryMonth(defaultSalaryMonth())}><IndianRupee className="h-4 w-4" /> {t('m_add_salaries')}</Btn>
        )}

        <section>
          <p className="mb-2 px-1 text-[13px] font-bold uppercase tracking-wide text-slate-400">{t('m_entries')}</p>
          {d.entries.length === 0 ? <Card><p className="text-center text-[14px] text-slate-500">{t('m_no_entries')}</p></Card> : (
            <Card className="divide-y divide-slate-100 p-0">
              {d.entries.map((e) => (
                <div key={e.id} className={cn('flex items-center gap-3 px-4 py-3', e.reversedBy && 'opacity-60')}>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14.5px] font-bold text-brand-navy">{t(`m_entry_${e.kind}` as TranslationKey)}{e.reversedBy ? <span className="ml-1.5 rounded bg-slate-200 px-1.5 py-0.5 text-[11px] text-slate-600">{t('m_reversed_tag')}</span> : null}</span>
                    <span className="block truncate text-[12.5px] text-slate-500">{format(new Date(e.createdAt), 'd MMM yyyy')}{e.note ? ` · ${e.note}` : ''}</span>
                  </span>
                  <span className={cn('text-[15px] font-bold', e.amountPaise >= 0 ? 'text-emerald-700' : 'text-amber-700')}>{signedInr(e.amountPaise)}</span>
                  {canMoney && !e.reversedBy && e.kind !== 'REVERSAL' && <button onClick={() => setReverse({ id: e.id, reason: '' })} className="pressable rounded-lg bg-slate-100 px-2 py-1 text-[11.5px] font-semibold text-slate-600">{t('m_reverse')}</button>}
                </div>
              ))}
            </Card>
          )}
        </section>

        {d.bills.length > 0 && (
          <section>
            <p className="mb-2 px-1 text-[13px] font-bold uppercase tracking-wide text-slate-400">{t('m_bills')}</p>
            <div className="space-y-2">{d.bills.map((b) => <BillRow key={b.id} b={b} showDriver={false} onClick={() => setBill(b)} />)}</div>
          </section>
        )}
      </div>

      <Sheet open={!!entry} onClose={() => setEntry(null)} title={entry ? t(entry.kind === 'ADVANCE' ? 'm_give_advance' : entry.kind === 'PAYMENT' ? 'm_record_payment' : 'm_adjust') : ''}>
        {entry && (
          <div className="space-y-4">
            {entry.kind === 'ADJUSTMENT' && (
              <div className="grid grid-cols-2 gap-2">
                {(['OWE_DRIVER', 'DRIVER_OWES'] as const).map((dir) => (
                  <button key={dir} onClick={() => setEntry({ ...entry, direction: dir })} className={cn('pressable rounded-2xl border-2 px-2 py-3 text-[12.5px] font-bold', entry.direction === dir ? 'border-brand-orange bg-brand-orange/10 text-brand-navy' : 'border-slate-200 bg-white/70 text-slate-600')}>{dir === 'OWE_DRIVER' ? t('m_adjust_owe') : t('m_adjust_less')}</button>
                ))}
              </div>
            )}
            <Field label={t('m_amount')} inputMode="decimal" lead="₹" value={entry.amount} onChange={(e) => setEntry({ ...entry, amount: e.target.value })} autoFocus />
            <Field label={entry.kind === 'ADJUSTMENT' ? t('m_reason') : t('m_note')} value={entry.note} onChange={(e) => setEntry({ ...entry, note: e.target.value })} />
            <Btn loading={save.isPending} onClick={() => save.mutate(() => manageService.addEntry(d.id, entry))}>{t('save')}</Btn>
          </div>
        )}
      </Sheet>
      <Sheet open={!!reverse} onClose={() => setReverse(null)} title={t('m_reverse')}>
        {reverse && (
          <div className="space-y-4">
            <Field label={t('m_reverse_reason')} value={reverse.reason} onChange={(e) => setReverse({ ...reverse, reason: e.target.value })} autoFocus />
            <Btn variant="danger" disabled={reverse.reason.trim().length < 3} loading={save.isPending} onClick={() => save.mutate(() => manageService.reverseEntry(reverse.id, reverse.reason.trim()))}>{t('m_reverse')}</Btn>
          </div>
        )}
      </Sheet>
      <Sheet open={!!terms} onClose={() => setTerms(null)} title={t('m_edit_pay')}>
        {terms && (
          <div className="space-y-4">
            <PayTermsFields payType={terms.payType} pay={terms.pay} onChange={(payType, pay) => setTerms({ ...terms, payType, pay })} />
            <Field label={t('m_joined_on')} type="date" value={terms.joinedOn} onChange={(e) => setTerms({ ...terms, joinedOn: e.target.value })} />
            <Btn loading={save.isPending} onClick={() => save.mutate(() => manageService.updateDriver(d.id, terms))}>{t('save')}</Btn>
          </div>
        )}
      </Sheet>
      <Sheet open={!!bill} onClose={() => setBill(null)}>{bill && <BillDetails b={bill} />}</Sheet>
      <Sheet open={leaving !== null} onClose={() => setLeaving(null)} title={t('m_deactivate')}>
        {leaving !== null && (
          <div className="space-y-4">
            <p className="text-[14px] text-slate-600">{t('m_left_sub')}</p>
            <Field label={t('m_left_on')} type="date" value={leaving} onChange={(e) => setLeaving(e.target.value)} />
            <Btn variant="danger" loading={save.isPending} onClick={() => save.mutate(() => manageService.updateDriver(d.id, { isActive: false, leftOn: leaving }))}>{t('m_deactivate')}</Btn>
          </div>
        )}
      </Sheet>
      <Sheet open={salaryMonth !== null} onClose={() => setSalaryMonth(null)} title={t('m_add_salaries')}>
        {salaryMonth !== null && (
          <div className="space-y-4">
            <MonthBar month={salaryMonth} onChange={setSalaryMonth} />
            <p className="text-[13.5px] text-slate-600">{t('m_salaries_sub')}</p>
            <Btn loading={save.isPending} onClick={() => save.mutate(async () => {
              const r = await manageService.runSalaries(salaryMonth);
              const x = r.data.data as { created: number; partial: number };
              toast.success(x.created ? t('m_salaries_done', { n: x.created }) + (x.partial ? ` · ${t('m_salaries_partial', { n: x.partial })}` : '') : t('m_salaries_none'));
            })}>{t('m_run_salaries', { m: format(new Date(Number(salaryMonth.slice(0, 4)), Number(salaryMonth.slice(5)) - 1, 1), 'MMM yyyy') })}</Btn>
          </div>
        )}
      </Sheet>
      <Sheet open={statementMonth !== null} onClose={() => setStatementMonth(null)} title={t('m_statement')}>
        {statementMonth !== null && (
          <div className="space-y-4">
            <MonthBar month={statementMonth} onChange={setStatementMonth} />
            <p className="text-[13.5px] text-slate-600">{t('m_statement_sub')}</p>
            <div className="grid grid-cols-2 gap-2">
              <Btn variant="outline" onClick={() => openFetchedLink(() => statementUrl(statementMonth)).catch((e) => toast.error(apiError(e)))}><FileText className="h-4 w-4" /> {t('m_open_pdf')}</Btn>
              <Btn onClick={() => shareStatement(statementMonth)}><MessageCircle className="h-4 w-4" /> {t('m_share_whatsapp')}</Btn>
            </div>
          </div>
        )}
      </Sheet>
    </>
  );
};

/* ── Vehicles: km, papers, the month's numbers ── */
const paperState = (p?: Paper) => {
  if (!p) return null;
  const d = daysTo(p.expiryDate);
  return d <= 0 ? 'EXPIRED' : d <= 15 ? 'SOON' : 'OK';
};
export const ManageVehicles = () => {
  const t = useT();
  const navigate = useNavigate();
  const base = useManageBase();
  const { data = [], isLoading } = useVehicles();
  return (
    <>
      <TopBar title={t('m_vehicles')} />
      <div className="space-y-2.5 px-4 pb-8">
        {isLoading ? <Spinner /> : data.length === 0 ? <EmptyState icon={<Truck className="h-9 w-9" />} title={t('m_no_vehicles')} /> : data.map((v) => {
          const bad = v.papers.filter((p) => paperState(p) !== 'OK');
          return (
            <button key={v.id} onClick={() => navigate(`${base}/vehicles/${v.id}`)} className="pressable flex w-full items-center gap-3 rounded-2xl glass glass-edge p-3 text-left shadow-glass-sm">
              {v.photo ? <img src={fileUrl(v.photo)} alt="" className="h-14 w-14 shrink-0 rounded-2xl object-cover" /> : <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-brand-orange/10 text-[26px]">{vehicleEmoji(v.vehicleType)}</span>}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15.5px] font-bold text-brand-navy">{v.registrationNumber}</span>
                <span className="block truncate text-[12.5px] text-slate-500">{vehicleEmoji(v.vehicleType)} {t(vehicleKey(v.vehicleType))} · {v.currentKm != null ? `${v.currentKm.toLocaleString('en-IN')} km` : '—'}{v.avgKmpl ? ` · ${v.avgKmpl} ${t('m_kmpl')}` : ''}</span>
                <span className="mt-0.5 flex flex-wrap gap-1">
                  {PAPERS.map((p) => { const st = paperState(v.papers.find((x) => x.docType === p)); return st ? <span key={p} className={cn('rounded px-1.5 py-0.5 text-[10.5px] font-bold', st === 'OK' ? 'bg-emerald-50 text-emerald-700' : st === 'SOON' ? 'bg-amber-100 text-amber-800' : 'bg-red-100 text-red-700')}>{t(`paper_${p}` as TranslationKey)}</span> : null; })}
                </span>
              </span>
              {bad.length > 0 && <AlertTriangle className="h-5 w-5 shrink-0 text-amber-500" />}
            </button>
          );
        })}
      </div>
    </>
  );
};

type VehicleBook = VehicleRow & { photos: string[]; month: Summary['vehicles'][number] | null; odometer: { id: string; km: number; source: string; recordedAt: string }[]; bills: Bill[]; trips: (TripRow & { fleetDriver: { name: string } | null })[] };
export const ManageVehicle = () => {
  const { id = '' } = useParams();
  const t = useT();
  const toast = useToast();
  const canFleet = useCan('fleet'), canMoney = useCan('money');
  const refresh = useRefreshBooks();
  const [month, setMonth] = useState(thisMonth());
  const { data: v, isLoading } = useQuery<VehicleBook>({ queryKey: ['manage-vehicle', id, month], queryFn: () => manageService.vehicle(id, month).then((r) => r.data.data) });
  const { data: drivers = [] } = useDrivers();
  const [paper, setPaper] = useState<{ type: string; number: string; expiryDate: string; fileUrl: string | null } | null>(null);
  const [km, setKm] = useState<{ currentKm: string; serviceDueKm: string } | null>(null);
  const [picking, setPicking] = useState(false);
  const [billOpen, setBillOpen] = useState(false);
  const [bill, setBill] = useState<Bill | null>(null);
  const save = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => { setPaper(null); setKm(null); void refresh(); toast.success(t('saved')); },
    onError: (e) => toast.error(apiError(e)),
  });

  if (isLoading || !v) return <><TopBar /><Spinner /></>;
  const m = v.month;
  return (
    <>
      <TopBar title={v.registrationNumber} right={canMoney ? <Btn size="sm" onClick={() => setBillOpen(true)}><Plus className="h-4 w-4" /> {t('m_add_bill')}</Btn> : undefined} />
      <div className="space-y-4 px-4 pb-8">
        <div className="flex items-center gap-3 rounded-3xl glass glass-edge p-4 shadow-card">
          <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-brand-orange/10 text-[28px]">{vehicleEmoji(v.vehicleType)}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[14px] text-slate-500">{t(vehicleKey(v.vehicleType))} · {v.manufacturer} {v.model}</p>
            <p className="text-[20px] font-bold text-brand-navy"><Gauge className="mr-1 inline h-5 w-5 text-brand-orange" />{v.currentKm != null ? `${v.currentKm.toLocaleString('en-IN')} km` : '—'}</p>
            <p className="text-[12.5px] text-slate-500">{v.avgKmpl ? `${t('m_avg_kmpl')}: ${v.avgKmpl} ${t('m_kmpl')}` : ''}{v.serviceDueKm ? ` · ${t('m_service_at')} ${v.serviceDueKm.toLocaleString('en-IN')}` : ''}</p>
          </div>
          {canFleet && <Btn size="sm" variant="outline" onClick={() => setKm({ currentKm: '', serviceDueKm: v.serviceDueKm != null ? String(v.serviceDueKm) : '' })}>{t('m_update_km')}</Btn>}
        </div>

        <MonthBar month={month} onChange={setMonth} />
        {m && (
          <div className="grid grid-cols-3 gap-2">
            <Stat label={t('m_spent')} value={inr(m.spent)} />
            <Stat label="km" value={m.km.toLocaleString('en-IN')} sub={`${m.litres} L`} />
            <Stat label={t('m_kmpl')} value={m.kmpl != null ? String(m.kmpl) : '—'} tone={m.kmpl != null && m.avgKmpl != null && m.kmpl < m.avgKmpl * 0.75 ? 'red' : 'navy'} />
            <Stat label={t('cat_FUEL')} value={inr(m.fuel)} />
            <Stat label={t('cat_TOLL')} value={inr(m.toll)} />
            <Stat label={t('m_profit')} value={signedInr(m.profit)} tone={m.profit >= 0 ? 'green' : 'red'} />
          </div>
        )}

        <section>
          <p className="mb-2 px-1 text-[13px] font-bold uppercase tracking-wide text-slate-400">{t('m_papers')}</p>
          <Card className="divide-y divide-slate-100 p-0">
            {PAPERS.map((type) => {
              const p = v.papers.find((x) => x.docType === type);
              const st = paperState(p);
              return (
                <div key={type} className="flex items-center gap-3 px-4 py-3">
                  <FileText className={cn('h-5 w-5 shrink-0', st === 'EXPIRED' ? 'text-red-500' : st === 'SOON' ? 'text-amber-500' : st === 'OK' ? 'text-emerald-600' : 'text-slate-300')} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14.5px] font-bold text-brand-navy">{t(`paper_${type}` as TranslationKey)}</span>
                    <span className={cn('block text-[12.5px]', st === 'EXPIRED' ? 'text-red-600' : st === 'SOON' ? 'text-amber-700' : 'text-slate-500')}>
                      {p ? `${st === 'EXPIRED' ? t('m_expired', { d: format(new Date(p.expiryDate), 'd MMM yyyy') }) : t('m_expires', { d: format(new Date(p.expiryDate), 'd MMM yyyy') })}${p.number ? ` · ${p.number}` : ''}` : '—'}
                    </span>
                  </span>
                  {p?.fileUrl && <a href={fileUrl(p.fileUrl)} target="_blank" rel="noreferrer" className="text-[12.5px] font-semibold text-brand-orange">{t('ra_view_photo')}</a>}
                  {canFleet && <button onClick={() => setPaper({ type, number: p?.number ?? '', expiryDate: p ? format(new Date(p.expiryDate), 'yyyy-MM-dd') : '', fileUrl: p?.fileUrl ?? null })} className="pressable rounded-lg bg-brand-orange/10 px-2.5 py-1 text-[12px] font-bold text-brand-orange">{p ? t('edit') : t('m_add_paper')}</button>}
                </div>
              );
            })}
          </Card>
        </section>

        {v.bills.length > 0 && (
          <section>
            <p className="mb-2 px-1 text-[13px] font-bold uppercase tracking-wide text-slate-400">{t('m_bills')}</p>
            <div className="space-y-2">{v.bills.map((b) => <BillRow key={b.id} b={b} onClick={() => setBill(b)} />)}</div>
          </section>
        )}
      </div>

      <Sheet open={!!paper} onClose={() => setPaper(null)} title={paper ? t(`paper_${paper.type}` as TranslationKey) : ''}>
        {paper && (
          <div className="space-y-4">
            <Field label={t('m_expiry_date')} type="date" value={paper.expiryDate} onChange={(e) => setPaper({ ...paper, expiryDate: e.target.value })} />
            <Field label={t('m_paper_number')} value={paper.number} onChange={(e) => setPaper({ ...paper, number: e.target.value })} />
            <Btn variant="outline" size="md" className="w-full" onClick={() => setPicking(true)}>{paper.fileUrl ? `✓ ${t('m_retake')}` : t('m_paper_photo')}</Btn>
            <Btn disabled={!paper.expiryDate} loading={save.isPending} onClick={() => save.mutate(() => manageService.savePaper(v.id, paper.type, { number: paper.number, expiryDate: paper.expiryDate, fileUrl: paper.fileUrl }))}>{t('save')}</Btn>
            {v.papers.some((x) => x.docType === paper.type) && <Btn variant="danger" onClick={() => save.mutate(() => manageService.deletePaper(v.id, paper.type))}>{t('m_remove')}</Btn>}
          </div>
        )}
      </Sheet>
      <PhotoPicker open={picking} onClose={() => setPicking(false)} title={paper ? t(`paper_${paper.type}` as TranslationKey) : ''} onFile={(f) => {
        uploadDocument(f, 'VEHICLE_PAPER', 'vehicle-papers').then((u) => setPaper((p) => (p ? { ...p, fileUrl: u.url } : p))).catch((e: Error) => toast.error(e.message));
      }} />
      <Sheet open={!!km} onClose={() => setKm(null)} title={t('m_update_km')}>
        {km && (
          <div className="space-y-4">
            <Field label={t('m_current_km')} inputMode="numeric" value={km.currentKm} placeholder={v.currentKm != null ? String(v.currentKm) : ''} onChange={(e) => setKm({ ...km, currentKm: e.target.value.replace(/\D/g, '') })} />
            <Field label={t('m_service_at')} inputMode="numeric" value={km.serviceDueKm} onChange={(e) => setKm({ ...km, serviceDueKm: e.target.value.replace(/\D/g, '') })} />
            <Btn loading={save.isPending} onClick={() => save.mutate(() => manageService.updateVehicle(v.id, { currentKm: km.currentKm || undefined, serviceDueKm: km.serviceDueKm === '' ? null : km.serviceDueKm }))}>{t('save')}</Btn>
          </div>
        )}
      </Sheet>
      <BillSheet open={billOpen} onClose={() => setBillOpen(false)} driverMode={false} target={{ fixedVehicleId: v.id, drivers: drivers.filter((d) => d.isActive) }} send={(d) => manageService.addBill(d)} onSaved={() => void refresh()} />
      <Sheet open={!!bill} onClose={() => setBill(null)}>{bill && <BillDetails b={bill} />}</Sheet>
    </>
  );
};

/* ── Trips ── */
export const ManageTrips = () => {
  const t = useT();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const canFleet = useCan('fleet'), canMoney = useCan('money');
  const refresh = useRefreshBooks();
  const [month, setMonth] = useState(thisMonth());
  const { data = [], isLoading } = useQuery<TripRow[]>({ queryKey: ['manage-trips', month], queryFn: () => manageService.trips({ month }).then((r) => r.data.data) });
  const { data: drivers = [] } = useDrivers();
  const { data: vehicles = [] } = useVehicles();
  const adding = params.get('add') === '1' && canFleet;
  const blank = { vehicleId: '', fleetDriverId: '', fromLocation: '', toLocation: '', startDate: format(new Date(), 'yyyy-MM-dd'), startKm: '', freight: '', driverPay: '' };
  const [form, setForm] = useState(blank);
  const [open, setOpen] = useState<TripRow | null>(null);
  const [finish, setFinish] = useState({ endKm: '', freight: '' });
  const save = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => { setParams({}, { replace: true }); setForm(blank); setOpen(null); void refresh(); toast.success(t('saved')); },
    onError: (e) => toast.error(apiError(e)),
  });
  const set = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const sorted = useMemo(() => [...data].sort((a, b) => (a.status === 'ONGOING' ? -1 : 0) - (b.status === 'ONGOING' ? -1 : 0)), [data]);

  return (
    <>
      <TopBar title={t('m_trips')} right={canFleet ? <Btn size="sm" onClick={() => setParams({ add: '1' }, { replace: true })}><Plus className="h-4 w-4" /> {t('m_add_trip')}</Btn> : undefined} />
      <div className="space-y-3 px-4 pb-8">
        <MonthBar month={month} onChange={setMonth} />
        {isLoading ? <Spinner /> : sorted.length === 0 ? <EmptyState icon={<RouteIcon className="h-9 w-9" />} title={t('m_empty_trips')} /> : sorted.map((x) => (
          <button key={x.id} onClick={() => { setOpen(x); setFinish({ endKm: '', freight: x.freightPaise != null ? String(x.freightPaise / 100) : '' }); }} className={cn('pressable w-full rounded-2xl glass glass-edge p-3 text-left shadow-glass-sm', x.status === 'ONGOING' && 'ring-2 ring-brand-orange/40')}>
            <div className="flex items-center gap-2">
              <span className="flex-1 truncate text-[15px] font-bold text-brand-navy">{[x.fromLocation, x.toLocation].filter(Boolean).join(' → ')}</span>
              <StatusPill status={x.status === 'COMPLETED' ? 'APPROVED' : x.status === 'CANCELLED' ? 'EXPIRED' : 'UNDER_REVIEW'} label={t(`m_trip_${x.status}` as TranslationKey)} />
            </div>
            <p className="mt-1 truncate text-[12.5px] text-slate-500">
              {format(new Date(x.startDate), 'd MMM')} · {x.vehicle?.registrationNumber ?? '—'} · {x.fleetDriver?.name ?? '—'}{x.bookingId ? ` · ${t('m_from_app')}` : ''}
              {x.freightPaise != null ? ` · ${t('m_freight')} ${inr(x.freightPaise)}` : ''}
            </p>
          </button>
        ))}
      </div>

      <Sheet open={adding} onClose={() => setParams({}, { replace: true })} title={t('m_add_trip')}>
        <div className="max-h-[70vh] space-y-4 overflow-y-auto" data-noswipe>
          <SelectField label={t('m_vehicle')} placeholder={t('m_choose_vehicle')} value={form.vehicleId} onChange={(v) => setForm({ ...form, vehicleId: v })} options={vehicles.map((v) => ({ value: v.id, label: `${vehicleEmoji(v.vehicleType)} ${v.registrationNumber}` }))} />
          <SelectField label={t('m_driver')} placeholder={t('m_choose_driver')} value={form.fleetDriverId} onChange={(v) => setForm({ ...form, fleetDriverId: v })} options={drivers.filter((d) => d.isActive).map((d) => ({ value: d.id, label: `${d.name} · ${payLabel(t, d.payType, d.payPaise)}` }))} />
          <Field label={t('m_from')} value={form.fromLocation} onChange={set('fromLocation')} />
          <Field label={t('m_to')} value={form.toLocation} onChange={set('toLocation')} />
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('m_start_date')} type="date" value={form.startDate} onChange={set('startDate')} />
            <Field label={t('m_start_km')} inputMode="numeric" value={form.startKm} onChange={set('startKm')} />
          </div>
          <Field label={t('m_freight_label')} inputMode="decimal" lead="₹" value={form.freight} onChange={set('freight')} />
          <Field label={t('m_trip_pay')} hint={t('m_trip_pay_hint')} inputMode="decimal" lead="₹" value={form.driverPay} onChange={set('driverPay')} />
          <Btn loading={save.isPending} onClick={() => save.mutate(() => manageService.addTrip(form))}>{t('save')}</Btn>
        </div>
      </Sheet>

      <Sheet open={!!open} onClose={() => setOpen(null)} title={open ? [open.fromLocation, open.toLocation].filter(Boolean).join(' → ') : ''}>
        {open && (
          <div className="space-y-4">
            <p className="text-[13.5px] text-slate-600">
              {format(new Date(open.startDate), 'd MMM yyyy')}{open.endDate ? ` – ${format(new Date(open.endDate), 'd MMM yyyy')}` : ''} · {open.vehicle?.registrationNumber ?? '—'} · {open.fleetDriver?.name ?? '—'}
              {open.startKm != null ? ` · ${open.startKm.toLocaleString('en-IN')}${open.endKm != null ? `–${open.endKm.toLocaleString('en-IN')}` : ''} km` : ''}
            </p>
            {open.status === 'ONGOING' && canFleet && !open.bookingId && (
              <>
                <Field label={t('m_end_km')} inputMode="numeric" value={finish.endKm} onChange={(e) => setFinish({ ...finish, endKm: e.target.value.replace(/\D/g, '') })} />
                <Field label={t('m_freight_label')} inputMode="decimal" lead="₹" value={finish.freight} onChange={(e) => setFinish({ ...finish, freight: e.target.value })} />
                <div className="grid grid-cols-2 gap-3">
                  <Btn variant="danger" onClick={() => save.mutate(() => manageService.updateTrip(open.id, { action: 'CANCEL' }))}>{t('m_cancel_trip')}</Btn>
                  <Btn loading={save.isPending} onClick={() => save.mutate(() => manageService.updateTrip(open.id, { action: 'COMPLETE', endKm: finish.endKm || undefined, freight: finish.freight || undefined }))}>{t('m_complete_trip')}</Btn>
                </div>
              </>
            )}
            {canMoney && (open.status !== 'ONGOING' || open.bookingId) && open.status !== 'CANCELLED' && (
              <div className="flex items-end gap-2">
                <Field className="flex-1" label={t('m_freight_label')} inputMode="decimal" lead="₹" value={finish.freight} onChange={(e) => setFinish({ ...finish, freight: e.target.value })} />
                <Btn size="md" className="mb-0.5 h-14" loading={save.isPending} onClick={() => save.mutate(() => manageService.updateTrip(open.id, { action: 'FREIGHT', freight: finish.freight }))}>{t('save')}</Btn>
              </div>
            )}
          </div>
        )}
      </Sheet>
    </>
  );
};

/* ── Company mode: staff logins (owner only) ── */
type StaffRow = { id: string; name: string; phone: string; role: 'MANAGER' | 'ACCOUNTANT'; isActive: boolean; lastLoginAt: string | null };
export const ManageStaff = () => {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const { data = [], isLoading } = useQuery<StaffRow[]>({ queryKey: ['manage-staff'], queryFn: () => manageService.staff().then((r) => r.data.data) });
  const [form, setForm] = useState<{ name: string; phone: string; role: 'MANAGER' | 'ACCOUNTANT' } | null>(null);
  const save = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => { setForm(null); void qc.invalidateQueries({ queryKey: ['manage-staff'] }); toast.success(t('saved')); },
    onError: (e) => toast.error(apiError(e)),
  });
  return (
    <>
      <TopBar title={t('m_staff')} right={<Btn size="sm" onClick={() => setForm({ name: '', phone: '', role: 'MANAGER' })}><UserPlus className="h-4 w-4" /> {t('m_add_staff')}</Btn>} />
      <div className="space-y-3 px-4 pb-8">
        <p className="px-1 text-[13.5px] text-slate-500">{t('m_staff_sub')}</p>
        {isLoading ? <Spinner /> : data.map((s) => (
          <Card key={s.id} className={cn('flex items-center gap-3', !s.isActive && 'opacity-60')}>
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-brand-navy text-[17px] font-bold text-white">{s.name.charAt(0)}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-bold text-brand-navy">{s.name} <span className="text-[12px] font-semibold text-brand-orange">{t(`m_role_${s.role}` as TranslationKey)}</span></p>
              <p className="truncate text-[12.5px] text-slate-500">+91 {s.phone} · {s.lastLoginAt ? t('m_last_login', { d: formatDistanceToNow(new Date(s.lastLoginAt), { addSuffix: true }) }) : t('m_never')}</p>
            </div>
            <div className="flex flex-col gap-1">
              <button onClick={() => save.mutate(() => manageService.updateStaff(s.id, { role: s.role === 'MANAGER' ? 'ACCOUNTANT' : 'MANAGER' }))} className="pressable rounded-lg bg-slate-100 px-2 py-1 text-[11.5px] font-semibold text-slate-600">{t(`m_role_${s.role === 'MANAGER' ? 'ACCOUNTANT' : 'MANAGER'}` as TranslationKey)}</button>
              <button onClick={() => save.mutate(() => manageService.updateStaff(s.id, { isActive: !s.isActive }))} className={cn('pressable rounded-lg px-2 py-1 text-[11.5px] font-semibold', s.isActive ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-700')}>{s.isActive ? t('m_switch_off') : t('m_switch_on')}</button>
            </div>
          </Card>
        ))}
      </div>
      <Sheet open={!!form} onClose={() => setForm(null)} title={t('m_add_staff')}>
        {form && (
          <div className="space-y-4">
            <Field label={t('m_staff_name')} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <Field label={t('mobile_number')} inputMode="numeric" maxLength={10} lead="+91" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/\D/g, '') })} />
            <div className="space-y-2">
              {(['MANAGER', 'ACCOUNTANT'] as const).map((r) => (
                <button key={r} onClick={() => setForm({ ...form, role: r })} className={cn('pressable w-full rounded-2xl border-2 p-3 text-left', form.role === r ? 'border-brand-orange bg-brand-orange/10' : 'border-slate-200 bg-white/70')}>
                  <p className="text-[15px] font-bold text-brand-navy">{t(`m_role_${r}` as TranslationKey)}</p>
                  <p className="text-[12.5px] text-slate-500">{t(`m_role_${r}_sub` as TranslationKey)}</p>
                </button>
              ))}
            </div>
            <Btn loading={save.isPending} onClick={() => save.mutate(() => manageService.addStaff(form))}>{t('save')}</Btn>
          </div>
        )}
      </Sheet>
    </>
  );
};

