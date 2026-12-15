/* v0.0.4: employee logins and the small tasks the super admin hands out to them */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { format, formatDistanceToNow } from 'date-fns';
import { CalendarClock, ExternalLink, KeyRound, Pencil, Plus, Power, UserCog } from 'lucide-react';
import { adminService } from '../../services/adminApi';
import { apiError } from '../../services/api';
import { useToast } from '../../components/ui/Toast';
import { cn } from '../../lib/utils';
import { adminBtn, adminInput } from './AdminPages';
import { Chips, Dialog, L } from './AdminTools';
import { useAdminMe, type StaffSection } from './AdminLayout';

type Employee = { id: string; email: string; name: string | null; sections: StaffSection[]; isActive: boolean; lastLoginAt: string | null; createdAt: string; openTasks: number };
type Task = {
  id: string; title: string; details: string | null; link: string | null; priority: 'LOW' | 'NORMAL' | 'HIGH';
  status: 'OPEN' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED'; dueAt: string | null; note: string | null; completedAt: string | null;
  createdAt: string; assignedTo: { id: string; name: string | null }; createdBy: string;
};

export const SECTION_OPTIONS: { code: StaffSection; label: string }[] = [
  { code: 'drivers', label: 'Drivers' },
  { code: 'fleet', label: 'Fleet owners' },
  { code: 'payments', label: 'Payments' },
  { code: 'alerts', label: 'Road alerts' },
];
const sectionLabel = (s: string) => SECTION_OPTIONS.find((o) => o.code === s)?.label ?? s;

const STATUS_STYLE: Record<Task['status'], string> = {
  OPEN: 'bg-sky-50 text-sky-700', IN_PROGRESS: 'bg-amber-50 text-amber-700', DONE: 'bg-emerald-50 text-emerald-700', CANCELLED: 'bg-slate-100 text-slate-500',
};
const STATUS_LABEL: Record<Task['status'], string> = { OPEN: 'To do', IN_PROGRESS: 'In progress', DONE: 'Done', CANCELLED: 'Cancelled' };
const PRIORITY_STYLE: Record<Task['priority'], string> = { HIGH: 'bg-red-50 text-red-600', NORMAL: 'bg-slate-100 text-slate-600', LOW: 'bg-slate-50 text-slate-400' };

const PageHead = ({ title, sub, action }: { title: string; sub: string; action?: React.ReactNode }) => (
  <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
    <div>
      <h1 className="font-display text-[24px] font-bold text-brand-navy">{title}</h1>
      <p className="text-[14px] text-slate-500">{sub}</p>
    </div>
    {action}
  </div>
);

const useEmployees = (enabled = true) =>
  useQuery<Employee[]>({ queryKey: ['admin-employees'], queryFn: () => adminService.getEmployees().then((r) => r.data.data), enabled });

/* ── Employees (super admin) ── */

export const AdminEmployeesPage = () => {
  const { data = [], isLoading } = useEmployees();
  const [editing, setEditing] = useState<Employee | 'new' | null>(null);
  return (
    <div>
      <PageHead title="Employees" sub="Staff logins for the admin panel. Each employee sees only the sections you tick, plus their own tasks."
        action={<button onClick={() => setEditing('new')} className={cn(adminBtn, 'bg-brand-orange text-white shadow-gold')}><Plus className="h-4 w-4" /> Add employee</button>} />
      {isLoading ? <p className="text-slate-500">Loading…</p> : data.length === 0 ? (
        <div className="rounded-2xl bg-white p-10 text-center shadow-sm">
          <UserCog className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-3 font-semibold text-brand-navy">No employees yet</p>
          <p className="text-[14px] text-slate-500">Add one to share verification or payment work.</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl bg-white shadow-sm">
          <table className="w-full text-left text-[14px]">
            <thead className="bg-slate-50 text-[12px] uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-3">Employee</th><th className="px-4 py-3">Sections</th><th className="hidden px-4 py-3 md:table-cell">Open tasks</th><th className="hidden px-4 py-3 md:table-cell">Last sign-in</th><th className="px-4 py-3" /></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.map((e) => (
                <tr key={e.id} className={cn(!e.isActive && 'opacity-50')}>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-brand-navy">{e.name} {!e.isActive && <span className="ml-1 rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-bold text-red-600">Deactivated</span>}</p>
                    <p className="text-[12.5px] text-slate-500">{e.email}</p>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">{e.sections.length ? e.sections.map((s) => <span key={s} className="rounded-full bg-brand-navy/5 px-2 py-0.5 text-[12px] font-semibold text-brand-navy">{sectionLabel(s)}</span>) : <span className="text-[12.5px] text-slate-400">Tasks only</span>}</div>
                  </td>
                  <td className="hidden px-4 py-3 md:table-cell"><Link to={`/admin/tasks?assignedTo=${e.id}`} className="font-semibold text-brand-orange">{e.openTasks}</Link></td>
                  <td className="hidden px-4 py-3 text-slate-500 md:table-cell">{e.lastLoginAt ? formatDistanceToNow(new Date(e.lastLoginAt), { addSuffix: true }) : 'Never'}</td>
                  <td className="px-4 py-3 text-right"><button onClick={() => setEditing(e)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Edit"><Pencil className="h-4 w-4" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <EmployeeDialog employee={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
};

const EmployeeDialog = ({ employee, onClose }: { employee: Employee | null; onClose: () => void }) => {
  const toast = useToast();
  const qc = useQueryClient();
  const [name, setName] = useState(employee?.name ?? '');
  const [email, setEmail] = useState(employee?.email ?? '');
  const [password, setPassword] = useState('');
  const [sections, setSections] = useState<string[]>(employee?.sections ?? []);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(done);
      qc.invalidateQueries({ queryKey: ['admin-employees'] });
      qc.invalidateQueries({ queryKey: ['admin-stats'] });
      onClose();
    } catch (e) { toast.error(apiError(e)); } finally { setBusy(false); }
  };
  const save = () => run(
    () => employee
      ? adminService.updateEmployee(employee.id, { name, sections, ...(password ? { password } : {}) })
      : adminService.createEmployee({ name, email, password, sections }),
    employee ? 'Employee updated' : 'Employee added. Share the email and password with them.',
  );
  const toggleActive = () => employee && run(() => adminService.updateEmployee(employee.id, { isActive: !employee.isActive }), employee.isActive ? 'Employee deactivated and signed out' : 'Employee reactivated');

  return (
    <Dialog title={employee ? `Edit ${employee.name ?? 'employee'}` : 'Add employee'} onClose={onClose} footer={<>
      {employee && (
        <button onClick={toggleActive} disabled={busy} className={cn(adminBtn, 'mr-auto', employee.isActive ? 'text-red-600 hover:bg-red-50' : 'text-emerald-700 hover:bg-emerald-50')}>
          <Power className="h-4 w-4" /> {employee.isActive ? 'Deactivate' : 'Reactivate'}
        </button>
      )}
      <button onClick={onClose} className={cn(adminBtn, 'bg-slate-100 text-slate-700')}>Cancel</button>
      <button onClick={save} disabled={busy} className={cn(adminBtn, 'bg-brand-orange text-white')}>{busy ? 'Saving…' : 'Save'}</button>
    </>}>
      <L label="Name"><input value={name} onChange={(e) => setName(e.target.value)} className={adminInput} /></L>
      <L label="Email (used to sign in)"><input type="email" value={email} disabled={!!employee} onChange={(e) => setEmail(e.target.value)} className={cn(adminInput, employee && 'bg-slate-50 text-slate-500')} /></L>
      <L label={employee ? 'New password (leave empty to keep)' : 'Password'}>
        <div className="relative">
          <input type="text" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={cn(adminInput, 'pr-10')} placeholder="At least 8 characters, letters and numbers" />
          <KeyRound className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-300" />
        </div>
      </L>
      <L label="Sections they can open">
        <Chips options={SECTION_OPTIONS} value={sections} onChange={setSections} />
      </L>
      <p className="rounded-xl bg-slate-50 px-3 py-2 text-[12.5px] text-slate-500">
        Employees can never export data, deactivate accounts, see the audit log, or manage affiliates and other employees.
      </p>
    </Dialog>
  );
};

/* ── Tasks ── */

export const AdminTasksPage = () => {
  const { data: me } = useAdminMe();
  const isSuper = !!me?.isSuper;
  const [status, setStatus] = useState<'active' | 'DONE' | 'all'>('active');
  const [assignedTo, setAssignedTo] = useState(() => new URLSearchParams(window.location.search).get('assignedTo') ?? '');
  const [creating, setCreating] = useState(false);
  const { data: employees = [] } = useEmployees(isSuper);
  const { data = [], isLoading } = useQuery<Task[]>({
    queryKey: ['admin-tasks', status, assignedTo],
    queryFn: () => adminService.getTasks({ ...(status !== 'all' ? { status } : {}), ...(assignedTo ? { assignedTo } : {}) }).then((r) => r.data.data),
    enabled: !!me,
  });

  return (
    <div>
      <PageHead title={isSuper ? 'Team tasks' : 'My tasks'}
        sub={isSuper ? 'Hand out small jobs to employees and follow them up.' : `Hello ${me?.name ?? ''}. These are the jobs given to you.`}
        action={isSuper && <button onClick={() => setCreating(true)} disabled={!employees.some((e) => e.isActive)} className={cn(adminBtn, 'bg-brand-orange text-white shadow-gold')}><Plus className="h-4 w-4" /> New task</button>} />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {([['active', 'Open'], ['DONE', 'Done'], ['all', 'All']] as const).map(([k, label]) => (
          <button key={k} onClick={() => setStatus(k)} className={cn('rounded-full px-4 py-1.5 text-[13px] font-semibold ring-1', status === k ? 'bg-brand-navy text-white ring-brand-navy' : 'bg-white text-slate-600 ring-slate-200')}>{label}</button>
        ))}
        {isSuper && (
          <select value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} className={cn(adminInput, 'ml-auto h-9 w-auto')}>
            <option value="">Everyone</option>
            {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        )}
      </div>
      {isSuper && employees.length === 0 && <p className="mb-4 rounded-xl bg-amber-50 px-4 py-3 text-[14px] text-amber-800">Add an employee first, under <Link to="/admin/employees" className="font-semibold underline">Employees</Link>.</p>}

      {isLoading ? <p className="text-slate-500">Loading…</p> : data.length === 0 ? (
        <div className="rounded-2xl bg-white p-10 text-center text-slate-500 shadow-sm">Nothing here. 🎉</div>
      ) : (
        <div className="space-y-3">{data.map((task) => <TaskCard key={task.id} task={task} isSuper={isSuper} />)}</div>
      )}
      {creating && <TaskDialog employees={employees.filter((e) => e.isActive)} onClose={() => setCreating(false)} />}
    </div>
  );
};

const TaskCard = ({ task, isSuper }: { task: Task; isSuper: boolean }) => {
  const toast = useToast();
  const qc = useQueryClient();
  const [note, setNote] = useState(task.note ?? '');
  const [busy, setBusy] = useState(false);
  const overdue = task.dueAt && !['DONE', 'CANCELLED'].includes(task.status) && new Date(task.dueAt) < new Date();
  const update = async (data: { status?: Task['status']; note?: string }) => {
    setBusy(true);
    try {
      await adminService.updateTask(task.id, data);
      qc.invalidateQueries({ queryKey: ['admin-tasks'] });
      qc.invalidateQueries({ queryKey: ['admin-me'] });
      toast.success('Task updated');
    } catch (e) { toast.error(apiError(e)); } finally { setBusy(false); }
  };
  const next: { status: Task['status']; label: string }[] =
    task.status === 'OPEN' ? [{ status: 'IN_PROGRESS', label: 'Start' }, { status: 'DONE', label: 'Mark done' }]
      : task.status === 'IN_PROGRESS' ? [{ status: 'DONE', label: 'Mark done' }]
      : [{ status: 'OPEN', label: 'Reopen' }];

  return (
    <div className={cn('rounded-2xl bg-white p-4 shadow-sm ring-1', overdue ? 'ring-red-200' : 'ring-transparent')}>
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className={cn('text-[15.5px] font-bold text-brand-navy', task.status === 'DONE' && 'line-through opacity-60')}>{task.title}</p>
          <p className="mt-0.5 text-[12.5px] text-slate-500">
            {isSuper ? <>For <b>{task.assignedTo.name}</b> · </> : <>From {task.createdBy} · </>}
            {formatDistanceToNow(new Date(task.createdAt), { addSuffix: true })}
          </p>
        </div>
        <span className={cn('rounded-full px-2.5 py-1 text-[11.5px] font-bold', PRIORITY_STYLE[task.priority])}>{task.priority === 'HIGH' ? 'Urgent' : task.priority === 'LOW' ? 'Low' : 'Normal'}</span>
        <span className={cn('rounded-full px-2.5 py-1 text-[11.5px] font-bold', STATUS_STYLE[task.status])}>{STATUS_LABEL[task.status]}</span>
      </div>
      {task.details && <p className="mt-2 whitespace-pre-line text-[14px] text-slate-700">{task.details}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-3 text-[13px]">
        {task.dueAt && <span className={cn('inline-flex items-center gap-1', overdue ? 'font-semibold text-red-600' : 'text-slate-500')}><CalendarClock className="h-4 w-4" /> Due {format(new Date(task.dueAt), 'd MMM, h:mm a')}</span>}
        {task.link && <Link to={task.link} className="inline-flex items-center gap-1 font-semibold text-brand-orange"><ExternalLink className="h-4 w-4" /> Open page</Link>}
        {task.completedAt && <span className="text-emerald-700">Done {format(new Date(task.completedAt), 'd MMM, h:mm a')}</span>}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note (what you did, what is left)" className={cn(adminInput, 'h-9 min-w-[200px] flex-1')} />
        {note !== (task.note ?? '') && <button disabled={busy} onClick={() => update({ note })} className={cn(adminBtn, 'h-9 bg-slate-100 px-3 text-slate-700')}>Save note</button>}
        {task.status !== 'CANCELLED' && next.map((n) => (
          <button key={n.status} disabled={busy} onClick={() => update({ status: n.status })} className={cn(adminBtn, 'h-9 px-3', n.status === 'DONE' ? 'bg-emerald-600 text-white' : 'bg-brand-navy text-white')}>{n.label}</button>
        ))}
        {isSuper && !['DONE', 'CANCELLED'].includes(task.status) && (
          <button disabled={busy} onClick={() => update({ status: 'CANCELLED' })} className={cn(adminBtn, 'h-9 px-3 text-red-600 hover:bg-red-50')}>Cancel task</button>
        )}
      </div>
    </div>
  );
};

const TaskDialog = ({ employees, onClose }: { employees: Employee[]; onClose: () => void }) => {
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({ title: '', details: '', link: '', priority: 'NORMAL', dueAt: '', assignedToId: employees[0]?.id ?? '' });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => {
    setBusy(true);
    try {
      await adminService.createTask({
        title: f.title, assignedToId: f.assignedToId, priority: f.priority,
        ...(f.details ? { details: f.details } : {}), ...(f.link ? { link: f.link } : {}), ...(f.dueAt ? { dueAt: new Date(f.dueAt).toISOString() } : {}),
      });
      toast.success('Task given');
      qc.invalidateQueries({ queryKey: ['admin-tasks'] });
      qc.invalidateQueries({ queryKey: ['admin-employees'] });
      onClose();
    } catch (e) { toast.error(apiError(e)); } finally { setBusy(false); }
  };
  const chosen = employees.find((e) => e.id === f.assignedToId);
  return (
    <Dialog title="New task" onClose={onClose} footer={<>
      <button onClick={onClose} className={cn(adminBtn, 'bg-slate-100 text-slate-700')}>Cancel</button>
      <button onClick={save} disabled={busy || f.title.trim().length < 3 || !f.assignedToId} className={cn(adminBtn, 'bg-brand-orange text-white')}>{busy ? 'Saving…' : 'Give task'}</button>
    </>}>
      <L label="What needs to be done"><input value={f.title} onChange={(e) => set('title', e.target.value)} className={adminInput} placeholder="e.g. Verify today's new drivers in Hyderabad" /></L>
      <L label="Details (optional)"><textarea rows={3} value={f.details} onChange={(e) => set('details', e.target.value)} className={cn(adminInput, 'h-auto py-2')} /></L>
      <div className="grid gap-3 sm:grid-cols-2">
        <L label="Give to">
          <select value={f.assignedToId} onChange={(e) => set('assignedToId', e.target.value)} className={adminInput}>
            {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </L>
        <L label="Priority">
          <select value={f.priority} onChange={(e) => set('priority', e.target.value)} className={adminInput}>
            <option value="HIGH">Urgent</option><option value="NORMAL">Normal</option><option value="LOW">Low</option>
          </select>
        </L>
        <L label="Due (optional)"><input type="datetime-local" value={f.dueAt} onChange={(e) => set('dueAt', e.target.value)} className={adminInput} /></L>
        <L label="Admin page to open (optional)"><input value={f.link} onChange={(e) => set('link', e.target.value)} className={adminInput} placeholder="/admin/drivers?bucket=completed" /></L>
      </div>
      {chosen && <p className="text-[12.5px] text-slate-500">{chosen.name} can open: {chosen.sections.length ? chosen.sections.map(sectionLabel).join(', ') : 'tasks only'}. A link to another section won't open for them.</p>}
    </Dialog>
  );
};
