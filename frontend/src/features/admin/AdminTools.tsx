/* v0.0.4 admin tools: edit driver / fleet details, deactivate accounts, merge duplicate numbers, CSV exports,
   invoices and the audit log. */
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Ban, ChevronLeft, ChevronRight, Download, FileDown, Pencil, Power } from 'lucide-react';
import { adminService } from '../../services/adminApi';
import { apiError } from '../../services/api';
import { useToast } from '../../components/ui/Toast';
import { INDIAN_STATES, ROUTE_TYPES, VEHICLE_TYPES } from '../../config/vehicles';
import { openFetchedLink } from '../../lib/openLink';
import { cn } from '../../lib/utils';
import { AdminStatus, adminBtn, adminInput, vehicleLabel } from './AdminPages';
import { SuperOnly } from './AdminLayout';

/* ── Small shared pieces ── */

export const Dialog = ({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer: ReactNode }) => (
  <div className="fixed inset-0 z-50 grid place-items-center p-4">
    <button aria-label="Close" className="absolute inset-0 bg-black/50" onClick={onClose} />
    <div className="relative flex max-h-[90dvh] w-full max-w-xl flex-col rounded-2xl bg-white shadow-2xl">
      <h3 className="px-6 pt-6 text-[18px] font-bold text-brand-navy">{title}</h3>
      <div className="flex-1 space-y-3 overflow-y-auto px-6 py-4">{children}</div>
      <div className="flex justify-end gap-2 border-t border-slate-100 px-6 py-4">{footer}</div>
    </div>
  </div>
);

export const L = ({ label, children, className }: { label: string; children: ReactNode; className?: string }) => (
  <label className={cn('block', className)}><span className="mb-1 block text-[12.5px] font-semibold text-slate-500">{label}</span>{children}</label>
);

export const Chips = ({ options, value, onChange }: { options: { code: string; label: string }[]; value: string[]; onChange: (v: string[]) => void }) => (
  <div className="flex flex-wrap gap-1.5">
    {options.map((o) => {
      const on = value.includes(o.code);
      return (
        <button key={o.code} type="button" onClick={() => onChange(on ? value.filter((x) => x !== o.code) : [...value, o.code])}
          className={cn('rounded-full px-3 py-1.5 text-[13px] font-semibold ring-1', on ? 'bg-brand-orange text-white ring-brand-orange' : 'bg-white text-slate-600 ring-slate-200')}>
          {o.label}
        </button>
      );
    })}
  </div>
);

/* Only the fields that changed are sent, so the audit log shows exactly what the admin edited */
const changed = <T extends Record<string, unknown>>(before: T, after: T) =>
  Object.fromEntries(Object.entries(after).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(before[k])));

const saveFile = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
};

/* ── Export to Excel (CSV) ── */

type ExportProps = { kind: 'drivers' | 'fleet-owners' | 'payments'; className?: string };
/* Exports and deactivation are super-admin only; employees don't see the buttons */
export const ExportButton = (p: ExportProps) => <SuperOnly><ExportButtonInner {...p} /></SuperOnly>;
const ExportButtonInner = ({ kind, className }: ExportProps) => {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const res = await adminService.exportCsv(kind);
      saveFile(res.data as Blob, `rajworthman-${kind}-${format(new Date(), 'yyyy-MM-dd')}.csv`);
    } catch (e) { toast.error(apiError(e)); }
    finally { setBusy(false); }
  };
  return (
    <button disabled={busy} onClick={go} className={cn(adminBtn, 'bg-white text-brand-navy ring-1 ring-slate-200 hover:bg-slate-50', className)}>
      <Download className="h-4 w-4" /> {busy ? 'Exporting…' : 'Export to Excel'}
    </button>
  );
};

/* ── Invoice / receipt PDF of a successful payment ── */

export const AdminInvoiceButton = ({ paymentId, label = 'Invoice' }: { paymentId: string; label?: string }) => {
  const toast = useToast();
  return (
    <button onClick={() => openFetchedLink(() => adminService.invoiceLink(paymentId).then((r) => r.data.data.url as string)).catch((e) => toast.error(apiError(e)))}
      className="inline-flex items-center gap-1 rounded-lg bg-orange-50 px-2.5 py-1.5 text-[12.5px] font-bold text-brand-orange hover:bg-orange-100">
      <FileDown className="h-4 w-4" /> {label}
    </button>
  );
};

/* ── Deactivate / reactivate the login ── */

export const DeactivatedBadge = ({ className }: { className?: string }) => (
  <span className={cn('inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-1 text-[12px] font-bold text-red-700', className)}><Ban className="h-3.5 w-3.5" /> Deactivated</span>
);

type ActiveProps = { userId: string; isActive: boolean; onDone: () => void; className?: string };
export const AccountActiveButton = (p: ActiveProps) => <SuperOnly><AccountActiveInner {...p} /></SuperOnly>;
const AccountActiveInner = ({ userId, isActive, onDone, className }: ActiveProps) => {
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (active: boolean, why?: string) => {
    setBusy(true);
    try {
      await adminService.setAccountActive(userId, active, why);
      toast.success(active ? 'Account reactivated' : 'Account deactivated');
      setAsking(false); setReason('');
      onDone();
    } catch (e) { toast.error(apiError(e)); }
    finally { setBusy(false); }
  };
  return (
    <>
      {isActive
        ? <button disabled={busy} onClick={() => setAsking(true)} className={cn(adminBtn, 'bg-white/10 text-white hover:bg-white/20', className)}><Power className="h-4 w-4" /> Deactivate</button>
        : <button disabled={busy} onClick={() => send(true)} className={cn(adminBtn, 'bg-emerald-500 text-white', className)}><Power className="h-4 w-4" /> Reactivate</button>}
      {asking && (
        <Dialog title="Deactivate this account?" onClose={() => setAsking(false)} footer={<>
          <button onClick={() => setAsking(false)} className={cn(adminBtn, 'bg-slate-100')}>Cancel</button>
          <button disabled={!reason.trim() || busy} onClick={() => send(false, reason.trim())} className={cn(adminBtn, 'bg-red-500 text-white')}>Deactivate</button>
        </>}>
          <p className="text-[14px] text-slate-600">They are signed out on every phone and can't sign in until you reactivate the account. Nothing is deleted.</p>
          <textarea autoFocus rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (kept in the audit log)" className={cn(adminInput, 'h-auto py-3')} />
        </Dialog>
      )}
    </>
  );
};

/* ── Edit driver ── */

export type EditableDriver = {
  id: string; fullName: string; mobileNumber: string; dateOfBirth?: string | null; vehicleTypes: string[]; preferredRoutes: string[];
  firstName?: string | null; lastName?: string | null; alternateMobile?: string | null;
  address?: { doorNumber: string; street: string; village: string; district: string; state: string; pinCode: string } | null;
  drivingExperience?: { totalYears: number } | null;
};

export const EditDriverButton = ({ driver, onDone }: { driver: EditableDriver; onDone: () => void }) => {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const initial = () => {
    const [first, ...rest] = driver.fullName.split(' ');
    return {
      firstName: driver.firstName ?? first ?? '', lastName: driver.lastName ?? rest.join(' '),
      mobileNumber: driver.mobileNumber ?? '', alternateMobile: driver.alternateMobile ?? '',
      dateOfBirth: driver.dateOfBirth ? driver.dateOfBirth.slice(0, 10) : '',
      vehicleTypes: driver.vehicleTypes ?? [], preferredRoutes: driver.preferredRoutes ?? [],
      experienceYears: driver.drivingExperience ? String(driver.drivingExperience.totalYears) : '',
    };
  };
  const initialAddress = () => ({
    doorNumber: driver.address?.doorNumber ?? '', street: driver.address?.street ?? '', village: driver.address?.village ?? '',
    district: driver.address?.district ?? '', state: driver.address?.state ?? '', pinCode: driver.address?.pinCode ?? '',
  });
  const [form, setForm] = useState(initial);
  const [addr, setAddr] = useState(initialAddress);
  useEffect(() => { if (open) { setForm(initial()); setAddr(initialAddress()); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    const { experienceYears, dateOfBirth, ...rest } = changed(initial(), form) as Record<string, unknown>;
    const body: Record<string, unknown> = { ...rest };
    if (dateOfBirth) body.dateOfBirth = dateOfBirth;
    if (experienceYears !== undefined && experienceYears !== '') body.experienceYears = Number(experienceYears);
    const address = changed(initialAddress(), addr);
    if (Object.keys(address).length) body.address = address;
    if (Object.keys(body).length === 0) { setOpen(false); return; }
    setBusy(true);
    try {
      const res = await adminService.editDriver(driver.id, body);
      toast.success(res.data.data.changed ? 'Driver details saved' : 'Nothing changed');
      setOpen(false); onDone();
    } catch (e) { toast.error(apiError(e)); }
    finally { setBusy(false); }
  };

  const f = (k: keyof ReturnType<typeof initial>) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((s) => ({ ...s, [k]: e.target.value }));
  const a = (k: keyof ReturnType<typeof initialAddress>) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setAddr((s) => ({ ...s, [k]: e.target.value }));

  return (
    <>
      <button onClick={() => setOpen(true)} className={cn(adminBtn, 'bg-white/10 text-white hover:bg-white/20')}><Pencil className="h-4 w-4" /> Edit details</button>
      {open && (
        <Dialog title="Edit driver details" onClose={() => setOpen(false)} footer={<>
          <button onClick={() => setOpen(false)} className={cn(adminBtn, 'bg-slate-100')}>Cancel</button>
          <button disabled={busy} onClick={save} className={cn(adminBtn, 'bg-brand-orange text-white')}>{busy ? 'Saving…' : 'Save'}</button>
        </>}>
          <div className="grid gap-3 sm:grid-cols-2">
            <L label="First name"><input className={adminInput} value={form.firstName} onChange={f('firstName')} /></L>
            <L label="Last name"><input className={adminInput} value={form.lastName} onChange={f('lastName')} /></L>
            <L label="Mobile number (sign-in)"><input className={adminInput} inputMode="numeric" maxLength={10} value={form.mobileNumber} onChange={f('mobileNumber')} /></L>
            <L label="Alternate mobile"><input className={adminInput} inputMode="numeric" maxLength={10} value={form.alternateMobile} onChange={f('alternateMobile')} /></L>
            <L label="Date of birth"><input type="date" className={adminInput} value={form.dateOfBirth} onChange={f('dateOfBirth')} /></L>
            <L label="Experience (years)"><input className={adminInput} inputMode="numeric" value={form.experienceYears} onChange={f('experienceYears')} /></L>
          </div>
          <L label="Vehicle types"><Chips options={VEHICLE_TYPES.map((v) => ({ code: v.code, label: vehicleLabel(v.code) }))} value={form.vehicleTypes} onChange={(v) => setForm((s) => ({ ...s, vehicleTypes: v }))} /></L>
          <L label="Preferred routes"><Chips options={ROUTE_TYPES.map((r) => ({ code: r.code, label: r.code.charAt(0) + r.code.slice(1).toLowerCase() }))} value={form.preferredRoutes} onChange={(v) => setForm((s) => ({ ...s, preferredRoutes: v }))} /></L>
          {driver.address && (
            <div className="grid gap-3 sm:grid-cols-2">
              <L label="Door number"><input className={adminInput} value={addr.doorNumber} onChange={a('doorNumber')} /></L>
              <L label="Street"><input className={adminInput} value={addr.street} onChange={a('street')} /></L>
              <L label="Village / town"><input className={adminInput} value={addr.village} onChange={a('village')} /></L>
              <L label="District"><input className={adminInput} value={addr.district} onChange={a('district')} /></L>
              <L label="State">
                <select className={adminInput} value={addr.state} onChange={a('state')}>
                  <option value="">Choose state</option>
                  {INDIAN_STATES.map((s) => <option key={s}>{s}</option>)}
                </select>
              </L>
              <L label="PIN code"><input className={adminInput} inputMode="numeric" maxLength={6} value={addr.pinCode} onChange={a('pinCode')} /></L>
            </div>
          )}
          <p className="text-[12.5px] text-slate-400">Changing the mobile number also changes the number they sign in with. Every change is kept in the audit log.</p>
        </Dialog>
      )}
    </>
  );
};

/* ── Edit fleet owner (also billing details for GST invoices) ── */

export type EditableOwner = {
  id: string; firstName: string; lastName: string; mobileNumber: string; companyName?: string | null; city?: string | null;
  billingAddress?: string | null; state?: string | null; gstin?: string | null;
};

export const EditFleetButton = ({ owner, onDone }: { owner: EditableOwner; onDone: () => void }) => {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const initial = () => ({
    firstName: owner.firstName, lastName: owner.lastName, mobileNumber: owner.mobileNumber, companyName: owner.companyName ?? '',
    city: owner.city ?? '', billingAddress: owner.billingAddress ?? '', state: owner.state ?? '', gstin: owner.gstin ?? '',
  });
  const [form, setForm] = useState(initial);
  useEffect(() => { if (open) setForm(initial()); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const f = (k: keyof ReturnType<typeof initial>) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((s) => ({ ...s, [k]: k === 'gstin' ? e.target.value.toUpperCase() : e.target.value }));

  const save = async () => {
    const body = changed(initial(), form);
    if (Object.keys(body).length === 0) { setOpen(false); return; }
    setBusy(true);
    try {
      await adminService.editFleetOwner(owner.id, body);
      toast.success('Fleet owner details saved');
      setOpen(false); onDone();
    } catch (e) { toast.error(apiError(e)); }
    finally { setBusy(false); }
  };

  return (
    <>
      <button onClick={() => setOpen(true)} className={cn(adminBtn, 'bg-white/10 text-white hover:bg-white/20')}><Pencil className="h-4 w-4" /> Edit details</button>
      {open && (
        <Dialog title="Edit fleet owner details" onClose={() => setOpen(false)} footer={<>
          <button onClick={() => setOpen(false)} className={cn(adminBtn, 'bg-slate-100')}>Cancel</button>
          <button disabled={busy} onClick={save} className={cn(adminBtn, 'bg-brand-orange text-white')}>{busy ? 'Saving…' : 'Save'}</button>
        </>}>
          <div className="grid gap-3 sm:grid-cols-2">
            <L label="First name"><input className={adminInput} value={form.firstName} onChange={f('firstName')} /></L>
            <L label="Last name"><input className={adminInput} value={form.lastName} onChange={f('lastName')} /></L>
            <L label="Mobile number (sign-in)"><input className={adminInput} inputMode="numeric" maxLength={10} value={form.mobileNumber} onChange={f('mobileNumber')} /></L>
            <L label="Company"><input className={adminInput} value={form.companyName} onChange={f('companyName')} /></L>
            <L label="City"><input className={adminInput} value={form.city} onChange={f('city')} /></L>
            <L label="State">
              <select className={adminInput} value={form.state} onChange={f('state')}>
                <option value="">Choose state</option>
                {INDIAN_STATES.map((s) => <option key={s}>{s}</option>)}
              </select>
            </L>
            <L label="GSTIN (optional)"><input className={adminInput} maxLength={15} value={form.gstin} onChange={f('gstin')} placeholder="36ABCDE1234F1Z5" /></L>
          </div>
          <L label="Billing address"><input className={adminInput} value={form.billingAddress} onChange={f('billingAddress')} /></L>
          <p className="text-[12.5px] text-slate-400">Billing details print on new invoices only. Invoices already issued keep the details they were issued with.</p>
        </Dialog>
      )}
    </>
  );
};

/* ── Duplicate mobile numbers ── */

type DupDriver = {
  id: string; fullName: string; mobileNumber: string; verificationStatus: string; createdAt: string; registrationId: string;
  user: { id: string; email: string | null; phone: string | null; isActive: boolean }; _count: { documents: number; bookings: number };
};
type DupGroup = { mobileNumber: string; resolved: boolean; drivers: DupDriver[] };

export const AdminDuplicatesPage = () => {
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState('');
  const { data = [], isLoading } = useQuery<DupGroup[]>({ queryKey: ['admin-duplicates'], queryFn: () => adminService.getDuplicates().then((r) => r.data.data) });
  const open = data.filter((g) => !g.resolved);

  const keep = async (g: DupGroup, d: DupDriver) => {
    if (!window.confirm(`Keep ${d.fullName} (${d.registrationId}) as the account for +91 ${g.mobileNumber}? The other ${g.drivers.length - 1} account(s) will be deactivated.`)) return;
    setBusy(d.id);
    try {
      await adminService.resolveDuplicate(g.mobileNumber, d.id);
      await Promise.all([qc.invalidateQueries({ queryKey: ['admin-duplicates'] }), qc.invalidateQueries({ queryKey: ['admin-drivers'] })]);
      toast.success('Duplicate resolved');
    } catch (e) { toast.error(apiError(e)); }
    finally { setBusy(''); }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-[24px] font-bold text-brand-navy">Duplicate mobile numbers</h1>
        <p className="text-[14px] text-slate-500">Drivers who registered more than once with the same number (mostly old email sign-ups). Keep one; the others are deactivated, not deleted.</p>
      </div>
      {isLoading ? <p className="p-10 text-center text-slate-400">Loading…</p> : data.length === 0 ? (
        <p className="rounded-2xl bg-white p-10 text-center text-slate-400 ring-1 ring-slate-200">No duplicate numbers.</p>
      ) : (
        <>
          {open.length === 0 && <p className="rounded-xl bg-emerald-50 px-4 py-3 text-[14px] text-emerald-800 ring-1 ring-emerald-200">All duplicates are resolved.</p>}
          {data.map((g) => (
            <section key={g.mobileNumber} className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                <p className="font-bold text-brand-navy">+91 {g.mobileNumber} <span className="font-normal text-slate-400">· {g.drivers.length} accounts</span></p>
                {g.resolved && <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-[12px] font-bold text-emerald-700">Resolved</span>}
              </div>
              <ul className="divide-y divide-slate-100">
                {g.drivers.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <Link to={`/admin/drivers/${d.id}`} className="font-semibold text-brand-navy hover:underline">{d.fullName || '(no name)'}</Link>
                      <p className="text-[12.5px] text-slate-500">
                        {d.registrationId} · {d.user.email ?? 'no email'} · {d.user.phone === g.mobileNumber ? 'signs in with this number' : 'no OTP login'} · joined {format(new Date(d.createdAt), 'd MMM yyyy')} · {d._count.documents} docs · {d._count.bookings} bookings
                      </p>
                    </div>
                    <AdminStatus status={d.verificationStatus} />
                    {!d.user.isActive && <DeactivatedBadge />}
                    {!g.resolved && (
                      <button disabled={!!busy} onClick={() => keep(g, d)} className={cn(adminBtn, 'h-9 bg-brand-navy px-3 text-white')}>{busy === d.id ? 'Saving…' : 'Keep this one'}</button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </div>
  );
};

/* ── Audit log ── */

type AuditRow = {
  id: string; action: string; entity: string; entityId: string | null; entityName: string | null;
  metadata: unknown; ipAddress: string | null; createdAt: string; by: string;
};
type AuditPage = { rows: AuditRow[]; total: number; page: number; pages: number; entities: string[] };

const ENTITY_LINK: Record<string, (id: string) => string> = {
  Driver: (id) => `/admin/drivers/${id}`,
  FleetOwner: (id) => `/admin/fleet-owners/${id}`,
};

const describe = (m: unknown): string => {
  if (!m || typeof m !== 'object') return '';
  const o = m as Record<string, unknown>;
  const isDiff = (v: unknown) => !!v && typeof v === 'object' && 'from' in v && 'to' in v;
  const entries = Object.entries(o);
  // Edits are stored as { field: { from, to } }
  if (entries.length && entries.every(([, v]) => isDiff(v))) {
    return entries.map(([k, v]) => { const d = v as { from: unknown; to: unknown }; return `${k}: ${JSON.stringify(d.from ?? '')} → ${JSON.stringify(d.to ?? '')}`; }).join('; ');
  }
  return Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(' · ');
};

export const AdminAuditPage = () => {
  const [params, setParams] = useSearchParams();
  const entity = params.get('entity') ?? '';
  const entityId = params.get('entityId') ?? '';
  const [action, setAction] = useState(params.get('action') ?? '');
  const [query, setQuery] = useState(action);
  const page = Math.max(1, Number(params.get('page')) || 1);
  useEffect(() => { const t = setTimeout(() => setQuery(action), 300); return () => clearTimeout(t); }, [action]);

  const { data, isLoading } = useQuery<AuditPage>({
    queryKey: ['admin-audit', entity, entityId, query, page],
    queryFn: () => adminService.getAudit({ entity: entity || undefined, entityId: entityId || undefined, action: query || undefined, page }).then((r) => r.data.data),
  });
  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    if (k !== 'page') next.delete('page');
    setParams(next);
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-[24px] font-bold text-brand-navy">Audit log</h1>
        <p className="text-[14px] text-slate-500">{data ? `${data.total} entries` : '…'} · every sign-in, approval, edit, payment and export</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <select value={entity} onChange={(e) => setParam('entity', e.target.value)} className={cn(adminInput, 'w-auto min-w-[180px]')}>
          <option value="">Everything</option>
          {data?.entities.map((e) => <option key={e} value={e}>{e}</option>)}
        </select>
        <input value={action} onChange={(e) => setAction(e.target.value)} placeholder="Action, e.g. LOGIN or EDITED" className={cn(adminInput, 'w-auto flex-1')} />
        {entityId && <button onClick={() => setParam('entityId', '')} className={cn(adminBtn, 'bg-slate-200 text-brand-navy')}>Clear record filter</button>}
      </div>
      <div className="overflow-x-auto rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
        {isLoading ? <p className="p-10 text-center text-slate-400">Loading…</p> : !data || data.rows.length === 0 ? <p className="p-10 text-center text-slate-400">Nothing logged yet.</p> : (
          <table className="w-full min-w-[760px] text-left text-[13.5px]">
            <thead className="bg-slate-50 text-[12px] uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-2.5">When</th><th className="px-4 py-2.5">Action</th><th className="px-4 py-2.5">Record</th><th className="px-4 py-2.5">Details</th><th className="px-4 py-2.5">By</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 align-top">
              {data.rows.map((r) => {
                const link = r.entityId && ENTITY_LINK[r.entity]?.(r.entityId);
                const name = r.entityName ?? r.entityId?.slice(0, 8) ?? '';
                return (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap px-4 py-2.5 text-slate-500">{format(new Date(r.createdAt), 'd MMM yyyy, HH:mm')}</td>
                    <td className="px-4 py-2.5 font-semibold text-brand-navy">{r.action}</td>
                    <td className="px-4 py-2.5">
                      <span className="text-slate-400">{r.entity}</span>{' '}
                      {link ? <Link to={link} className="font-medium text-brand-orange hover:underline">{name}</Link> : <span className="font-medium">{name}</span>}
                      {r.entityId && <button onClick={() => setParam('entityId', r.entityId!)} title="Show only this record" className="ml-1 text-slate-300 hover:text-slate-500">⌕</button>}
                    </td>
                    <td className="max-w-[360px] break-words px-4 py-2.5 text-slate-600">{describe(r.metadata)}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-slate-500">{r.by}{r.ipAddress ? <span className="block text-[11.5px] text-slate-400">{r.ipAddress}</span> : null}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {data && data.pages > 1 && (
        <div className="flex items-center justify-center gap-3">
          <button disabled={page <= 1} onClick={() => setParam('page', String(page - 1))} className={cn(adminBtn, 'bg-white ring-1 ring-slate-200')}><ChevronLeft className="h-4 w-4" /></button>
          <span className="text-[14px] text-slate-500">Page {data.page} of {data.pages}</span>
          <button disabled={page >= data.pages} onClick={() => setParam('page', String(page + 1))} className={cn(adminBtn, 'bg-white ring-1 ring-slate-200')}><ChevronRight className="h-4 w-4" /></button>
        </div>
      )}
    </div>
  );
};

