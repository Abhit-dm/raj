/* v0.0.4: employee accounts (created by the super admin) and the small tasks given to them */
import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { str } from '../lib/access';
import { STAFF_SECTIONS } from '../lib/staff';

const bad = (res: Response, error: string, status = 400) => { res.status(status).json({ success: false, error }); };
const audit = (req: Request, action: string, entity: string, entityId: string, metadata?: Prisma.InputJsonValue) =>
  prisma.auditLog.create({ data: { userId: req.staff!.id, action, entity, entityId, metadata, ipAddress: req.ip } });

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const sectionsFrom = (v: unknown) =>
  Array.isArray(v) ? [...new Set(v.map(String).filter((s) => (STAFF_SECTIONS as readonly string[]).includes(s)))] : [];
/* At least 8 characters with a letter and a digit */
const strongEnough = (p: string) => p.length >= 8 && /[A-Za-z]/.test(p) && /\d/.test(p);

const TASK_STATUSES = ['OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED'];
const PRIORITIES = ['LOW', 'NORMAL', 'HIGH'];

const employeeView = (u: { id: string; email: string | null; displayName: string | null; staffSections: string[]; isActive: boolean; lastLoginAt: Date | null; createdAt: Date; _count?: { tasksAssigned: number } }, openTasks = 0) => ({
  id: u.id, email: u.email, name: u.displayName, sections: u.staffSections, isActive: u.isActive,
  lastLoginAt: u.lastLoginAt, createdAt: u.createdAt, openTasks,
});

export class StaffController {
  /* Who is signed in, and what they may open (drives the admin sidebar) */
  me = async (req: Request, res: Response): Promise<void> => {
    const openTasks = await prisma.staffTask.count({ where: { assignedToId: req.staff!.id, status: { in: ['OPEN', 'IN_PROGRESS'] } } });
    res.json({ success: true, data: { ...req.staff, openTasks } });
  };

  /* ── Employees (super admin) ── */
  listEmployees = async (_req: Request, res: Response): Promise<void> => {
    const [users, open] = await Promise.all([
      prisma.user.findMany({ where: { role: 'EMPLOYEE' }, orderBy: { createdAt: 'desc' } }),
      prisma.staffTask.groupBy({ by: ['assignedToId'], where: { status: { in: ['OPEN', 'IN_PROGRESS'] } }, _count: { _all: true } }),
    ]);
    const openBy = new Map(open.map((o) => [o.assignedToId, o._count._all]));
    res.json({ success: true, data: users.map((u) => employeeView(u, openBy.get(u.id) ?? 0)) });
  };

  createEmployee = async (req: Request, res: Response): Promise<void> => {
    try {
      const name = str(req.body?.name, 60);
      const email = str(req.body?.email, 120).toLowerCase();
      const password = String(req.body?.password ?? '');
      const sections = sectionsFrom(req.body?.sections);
      if (name.length < 2) { bad(res, 'Enter the employee name'); return; }
      if (!EMAIL_RE.test(email)) { bad(res, 'Enter a valid email address'); return; }
      if (!strongEnough(password)) { bad(res, 'The password needs at least 8 characters, with letters and numbers'); return; }
      if (await prisma.user.findUnique({ where: { email } })) { bad(res, 'An account with this email already exists', 409); return; }
      const u = await prisma.user.create({
        data: { email, displayName: name, role: 'EMPLOYEE', staffSections: sections, passwordHash: await bcrypt.hash(password, 12) },
      });
      await audit(req, 'EMPLOYEE_CREATED', 'User', u.id, { name, email, sections });
      res.status(201).json({ success: true, data: employeeView(u) });
    } catch (e) {
      console.error(e);
      bad(res, 'Could not create the employee', 500);
    }
  };

  /* Name, sections, active, or a new password */
  updateEmployee = async (req: Request, res: Response): Promise<void> => {
    try {
      const id = String(req.params.id);
      const u = await prisma.user.findUnique({ where: { id } });
      if (!u || u.role !== 'EMPLOYEE') { bad(res, 'Employee not found', 404); return; }
      const b = req.body ?? {};
      const data: Prisma.UserUpdateInput = {};
      const changes: Record<string, unknown> = {};
      if (b.name !== undefined) {
        const name = str(b.name, 60);
        if (name.length < 2) { bad(res, 'Enter the employee name'); return; }
        data.displayName = name; changes.name = name;
      }
      if (b.sections !== undefined) { data.staffSections = sectionsFrom(b.sections); changes.sections = data.staffSections; }
      if (b.isActive !== undefined) { data.isActive = b.isActive === true; changes.isActive = data.isActive; }
      if (b.password !== undefined) {
        const p = String(b.password);
        if (!strongEnough(p)) { bad(res, 'The password needs at least 8 characters, with letters and numbers'); return; }
        Object.assign(data, { passwordHash: await bcrypt.hash(p, 12), failedLogins: 0, lockedUntil: null });
        changes.password = 'changed';
      }
      const updated = await prisma.user.update({ where: { id }, data });
      // A deactivated employee or new password signs them out everywhere
      if (data.isActive === false || data.passwordHash) await prisma.refreshToken.updateMany({ where: { userId: id, isRevoked: false }, data: { isRevoked: true } });
      await audit(req, 'EMPLOYEE_UPDATED', 'User', id, changes as Prisma.InputJsonValue);
      res.json({ success: true, data: employeeView(updated) });
    } catch (e) {
      console.error(e);
      bad(res, 'Could not update the employee', 500);
    }
  };

  /* ── Tasks ── */
  /* Super admin sees every task (filter by employee/status); an employee sees their own */
  listTasks = async (req: Request, res: Response): Promise<void> => {
    const { status, assignedTo, mine } = req.query as Record<string, string>;
    const where: Prisma.StaffTaskWhereInput = {
      ...(status === 'active' ? { status: { in: ['OPEN', 'IN_PROGRESS'] } } : status && TASK_STATUSES.includes(status) ? { status } : {}),
      ...(!req.staff!.isSuper || mine === '1' ? { assignedToId: req.staff!.id } : assignedTo ? { assignedToId: assignedTo } : {}),
    };
    const tasks = await prisma.staffTask.findMany({
      where, take: 200,
      orderBy: [{ status: 'asc' }, { dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
      include: { assignedTo: { select: { id: true, displayName: true, email: true } }, createdBy: { select: { displayName: true, email: true } } },
    });
    res.json({
      success: true,
      data: tasks.map((t) => ({
        id: t.id, title: t.title, details: t.details, link: t.link, priority: t.priority, status: t.status, dueAt: t.dueAt,
        note: t.note, completedAt: t.completedAt, createdAt: t.createdAt, updatedAt: t.updatedAt,
        assignedTo: { id: t.assignedTo.id, name: t.assignedTo.displayName || t.assignedTo.email },
        createdBy: t.createdBy.displayName || t.createdBy.email || 'Super admin',
      })),
    });
  };

  createTask = async (req: Request, res: Response): Promise<void> => {
    try {
      const title = str(req.body?.title, 120);
      const details = str(req.body?.details, 1000) || null;
      const link = str(req.body?.link, 200) || null;
      const priority = PRIORITIES.includes(req.body?.priority) ? req.body.priority : 'NORMAL';
      const dueAt = req.body?.dueAt ? new Date(req.body.dueAt) : null;
      const assignedToId = String(req.body?.assignedToId ?? '');
      if (title.length < 3) { bad(res, 'Write what needs to be done'); return; }
      if (link && !link.startsWith('/admin/')) { bad(res, 'The link must be an admin page, starting with /admin/'); return; }
      if (dueAt && Number.isNaN(dueAt.getTime())) { bad(res, 'Invalid due date'); return; }
      const assignee = await prisma.user.findUnique({ where: { id: assignedToId }, select: { role: true, isActive: true } });
      if (!assignee || assignee.role !== 'EMPLOYEE' || !assignee.isActive) { bad(res, 'Choose an active employee'); return; }
      const t = await prisma.staffTask.create({ data: { title, details, link, priority, dueAt, assignedToId, createdById: req.staff!.id } });
      await audit(req, 'TASK_CREATED', 'StaffTask', t.id, { title, assignedToId });
      res.status(201).json({ success: true, data: t });
    } catch (e) {
      console.error(e);
      bad(res, 'Could not create the task', 500);
    }
  };

  /* Employees move their own tasks along and add a note; the super admin can also edit or cancel */
  updateTask = async (req: Request, res: Response): Promise<void> => {
    try {
      const id = String(req.params.id);
      const t = await prisma.staffTask.findUnique({ where: { id } });
      if (!t || (!req.staff!.isSuper && t.assignedToId !== req.staff!.id)) { bad(res, 'Task not found', 404); return; }
      const b = req.body ?? {};
      const data: Prisma.StaffTaskUpdateInput = {};
      if (b.status !== undefined) {
        if (!TASK_STATUSES.includes(b.status)) { bad(res, 'Invalid status'); return; }
        if (b.status === 'CANCELLED' && !req.staff!.isSuper) { res.status(403).json({ success: false, error: 'Only the super admin can cancel a task', code: 'SUPER_ONLY' }); return; }
        data.status = b.status;
        data.completedAt = b.status === 'DONE' ? new Date() : null;
      }
      if (b.note !== undefined) data.note = str(b.note, 1000) || null;
      if (req.staff!.isSuper) {
        if (b.title !== undefined) { const v = str(b.title, 120); if (v.length < 3) { bad(res, 'Write what needs to be done'); return; } data.title = v; }
        if (b.details !== undefined) data.details = str(b.details, 1000) || null;
        if (b.priority !== undefined && PRIORITIES.includes(b.priority)) data.priority = b.priority;
        if (b.dueAt !== undefined) data.dueAt = b.dueAt ? new Date(b.dueAt) : null;
      }
      const updated = await prisma.staffTask.update({ where: { id }, data });
      await audit(req, 'TASK_UPDATED', 'StaffTask', id, { status: updated.status, ...(b.note !== undefined ? { note: updated.note } : {}) });
      res.json({ success: true, data: updated });
    } catch (e) {
      console.error(e);
      bad(res, 'Could not update the task', 500);
    }
  };
}
