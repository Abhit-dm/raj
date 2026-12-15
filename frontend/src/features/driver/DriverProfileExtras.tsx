/* After-login profile details: preferred routes, driver badge, previous fleet owners */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Building2, Pencil, Plus, Trash2 } from 'lucide-react';
import { BottomAction, Btn, Chip, EmptyState, Field, OptionTile, ScreenTitle, Sheet, Spinner, TopBar } from '../../components/app/ui';
import { useToast } from '../../components/ui/Toast';
import { useT } from '../../i18n';
import { driverService, apiError } from '../../services/api';
import { ROUTE_TYPES, routeKey } from '../../config/vehicles';
import { cn } from '../../lib/utils';
import { useDriver, type Employment } from './useDriver';
import { Route, MapPinned, Globe2 } from 'lucide-react';

const ROUTE_ICON = { LOCAL: MapPinned, INTERCITY: Route, INTERSTATE: Globe2 } as const;

export const RouteTiles = ({ value, onToggle, multi = true }: { value: string[]; onToggle: (code: string) => void; multi?: boolean }) => {
  const t = useT();
  return (
    <div className={cn('grid gap-3', multi ? 'grid-cols-1' : 'grid-cols-3')}>
      {ROUTE_TYPES.map(({ code, key, subKey }) => {
        const Icon = ROUTE_ICON[code];
        return (
          <OptionTile
            key={code}
            className={multi ? 'flex-row justify-start gap-4 py-3 text-left' : 'py-4'}
            selected={value.includes(code)}
            onClick={() => onToggle(code)}
            icon={<Icon className="h-7 w-7" />}
            title={t(key)}
            sub={multi ? t(subKey) : undefined}
          />
        );
      })}
    </div>
  );
};

const useSaved = () => {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  return async (fn: () => Promise<unknown>, leave = true) => {
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ['driver-me'] });
      toast.success(t('saved'));
      if (leave) navigate('/driver', { replace: true });
      return true;
    } catch (e) {
      toast.error(apiError(e, t('something_wrong')));
      return false;
    }
  };
};

export const RoutesTask = () => {
  const t = useT();
  const { data: d } = useDriver();
  const save = useSaved();
  const [routes, setRoutes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  if (!d) return <><TopBar /><Spinner /></>;
  const value = routes ?? d.preferredRoutes;
  const toggle = (c: string) => setRoutes(value.includes(c) ? value.filter((x) => x !== c) : [...value, c]);
  return (
    <>
      <TopBar />
      <ScreenTitle title={t('task_routes')} sub={t('more_work_sub')} className="pt-1" />
      <div className="px-5"><RouteTiles value={value} onToggle={toggle} /></div>
      <BottomAction>
        <Btn disabled={value.length === 0} loading={busy} onClick={async () => { setBusy(true); await save(() => driverService.updateProfile({ preferredRoutes: value })); setBusy(false); }}>{t('save')}</Btn>
      </BottomAction>
    </>
  );
};

export const BadgeTask = () => {
  const t = useT();
  const { data: d } = useDriver();
  const save = useSaved();
  const [badge, setBadge] = useState<string | null>(null);
  const [expiry, setExpiry] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!d) return <><TopBar /><Spinner /></>;
  const badgeVal = badge ?? d.badgeNumber ?? '';
  const expiryVal = expiry ?? (d.badgeExpiry ? d.badgeExpiry.slice(0, 10) : '');
  const today = new Date().toISOString().slice(0, 10);
  const error = badgeVal && !/^[A-Z0-9/ -]{3,30}$/.test(badgeVal) ? t('something_wrong') : expiryVal && expiryVal < today ? t('doc_status_EXPIRED') : '';
  return (
    <>
      <TopBar />
      <ScreenTitle title={t('task_badge')} sub={t('more_work_sub')} className="pt-1" />
      <div className="space-y-4 px-5">
        <Field label={t('badge_no')} value={badgeVal} onChange={(e) => setBadge(e.target.value.toUpperCase())} maxLength={30} error={badgeVal && error === t('something_wrong') ? error : ''} />
        <Field label={t('badge_expiry')} type="date" min={today} value={expiryVal} onChange={(e) => setExpiry(e.target.value)} error={expiryVal && error === t('doc_status_EXPIRED') ? error : ''} />
      </div>
      <BottomAction>
        <Btn disabled={!badgeVal || !!error} loading={busy} onClick={async () => {
          setBusy(true);
          await save(() => driverService.updateProfile({ badgeNumber: badgeVal, badgeExpiry: expiryVal || null }));
          setBusy(false);
        }}>{t('save')}</Btn>
      </BottomAction>
    </>
  );
};

type EmpForm = { companyName: string; fleetSize: string; ownerPhone: string; experienceYears: string; routes: string[] };
const emptyForm: EmpForm = { companyName: '', fleetSize: '', ownerPhone: '', experienceYears: '', routes: [] };

export const EmploymentTask = () => {
  const t = useT();
  const { data: d } = useDriver();
  const save = useSaved();
  const [editing, setEditing] = useState<{ id: string | null; form: EmpForm } | null>(null);
  const [removing, setRemoving] = useState<Employment | null>(null);
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  if (!d) return <><TopBar /><Spinner /></>;

  const f = editing?.form;
  const errors = f ? {
    companyName: f.companyName.trim().length < 2 ? t('required') : '',
    ownerPhone: f.ownerPhone && !/^[6-9]\d{9}$/.test(f.ownerPhone) ? t('invalid_phone') : '',
    fleetSize: f.fleetSize && !(Number(f.fleetSize) >= 1) ? t('something_wrong') : '',
    experienceYears: f.experienceYears && !(Number(f.experienceYears) >= 0 && Number(f.experienceYears) <= 60) ? t('something_wrong') : '',
  } : {};
  const set = (k: keyof EmpForm, v: EmpForm[keyof EmpForm]) => setEditing((e) => (e ? { ...e, form: { ...e.form, [k]: v } } : e));

  const submit = async () => {
    setTouched(true);
    if (!editing || Object.values(errors).some(Boolean)) return;
    const body = {
      companyName: editing.form.companyName, ownerPhone: editing.form.ownerPhone || null, routes: editing.form.routes,
      fleetSize: editing.form.fleetSize ? Number(editing.form.fleetSize) : null,
      experienceYears: editing.form.experienceYears ? Number(editing.form.experienceYears) : null,
    };
    setBusy(true);
    const ok = await save(() => (editing.id ? driverService.updateEmployment(editing.id, body) : driverService.addEmployment(body)), false);
    setBusy(false);
    if (ok) { setEditing(null); setTouched(false); }
  };

  return (
    <>
      <TopBar />
      <ScreenTitle title={t('task_employment')} sub={t('more_work_sub')} className="pt-1" />
      <div className="space-y-3 px-4 pb-4">
        {d.employments.length === 0 ? (
          <EmptyState icon={<Building2 className="h-9 w-9" />} title={t('emp_empty')} />
        ) : d.employments.map((e) => (
          <div key={e.id} className="flex items-start gap-3 rounded-3xl glass glass-edge p-4 shadow-card">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-brand-orange/10 text-brand-orange"><Building2 className="h-5 w-5" /></span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-bold text-brand-navy">{e.companyName}</p>
              <p className="text-[13px] text-slate-500">
                {[e.fleetSize ? `${e.fleetSize} ${t('vehicles_short')}` : '', e.experienceYears != null ? `${e.experienceYears} ${t('years_short')}` : '', e.ownerPhone ? `+91 ${e.ownerPhone}` : ''].filter(Boolean).join(' · ')}
              </p>
              {e.routes.length > 0 && <p className="mt-1 text-[12.5px] font-semibold text-brand-orange">{e.routes.map((r) => t(routeKey(r))).join(' · ')}</p>}
            </div>
            <button aria-label={t('edit')} className="pressable grid h-9 w-9 place-items-center rounded-full bg-slate-100" onClick={() => setEditing({ id: e.id, form: { companyName: e.companyName, fleetSize: e.fleetSize ? String(e.fleetSize) : '', ownerPhone: e.ownerPhone ?? '', experienceYears: e.experienceYears != null ? String(e.experienceYears) : '', routes: e.routes } })}>
              <Pencil className="h-4 w-4" />
            </button>
            <button aria-label={t('remove')} className="pressable grid h-9 w-9 place-items-center rounded-full bg-red-50 text-red-500" onClick={() => setRemoving(e)}>
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
      <BottomAction><Btn onClick={() => { setTouched(false); setEditing({ id: null, form: emptyForm }); }}><Plus className="h-5 w-5" /> {t('emp_add')}</Btn></BottomAction>

      <Sheet open={!!editing} onClose={() => setEditing(null)} title={t('task_employment')}>
        {f && (
          <div className="max-h-[70vh] space-y-4 overflow-y-auto pb-1 no-scrollbar">
            <Field label={t('emp_company')} value={f.companyName} onChange={(e) => set('companyName', e.target.value)} error={touched ? errors.companyName : ''} />
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('emp_fleet_size')} inputMode="numeric" value={f.fleetSize} onChange={(e) => set('fleetSize', e.target.value.replace(/\D/g, ''))} error={touched ? errors.fleetSize : ''} />
              <Field label={t('emp_experience')} inputMode="decimal" value={f.experienceYears} onChange={(e) => set('experienceYears', e.target.value.replace(/[^\d.]/g, ''))} error={touched ? errors.experienceYears : ''} />
            </div>
            <Field label={t('emp_owner_phone')} lead="+91" inputMode="numeric" maxLength={10} value={f.ownerPhone} onChange={(e) => set('ownerPhone', e.target.value.replace(/\D/g, ''))} error={touched ? errors.ownerPhone : ''} />
            <div>
              <p className="mb-2 text-[13px] font-semibold text-slate-600">{t('emp_routes')}</p>
              <div className="flex flex-wrap gap-2">
                {ROUTE_TYPES.map(({ code, key }) => (
                  <Chip key={code} selected={f.routes.includes(code)} onClick={() => set('routes', f.routes.includes(code) ? f.routes.filter((r) => r !== code) : [...f.routes, code])}>{t(key)}</Chip>
                ))}
              </div>
            </div>
            <Btn onClick={submit} loading={busy}>{t('save')}</Btn>
          </div>
        )}
      </Sheet>

      <Sheet open={!!removing} onClose={() => setRemoving(null)} title={t('delete_confirm')}>
        <p className="mb-5 text-[15px] text-slate-600">{removing?.companyName}</p>
        <div className="grid grid-cols-2 gap-3">
          <Btn variant="outline" onClick={() => setRemoving(null)}>{t('cancel')}</Btn>
          <Btn variant="danger" loading={busy} onClick={async () => {
            if (!removing) return;
            setBusy(true); await save(() => driverService.deleteEmployment(removing.id), false); setBusy(false); setRemoving(null);
          }}>{t('remove')}</Btn>
        </div>
      </Sheet>
    </>
  );
};
