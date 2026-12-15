/* Admin panel access. The ADMIN role is the super admin and can open everything. EMPLOYEE accounts can open
   only the sections the super admin ticked for them, plus their own task list. The account is read from the
   database on every request, so deactivating an employee or changing their sections works immediately. */
import type { NextFunction, Request, Response } from 'express';
import { prisma } from './prisma';

export const STAFF_SECTIONS = ['drivers', 'fleet', 'payments', 'alerts'] as const;
export type StaffSection = (typeof STAFF_SECTIONS)[number];

export type Staff = { id: string; role: 'ADMIN' | 'EMPLOYEE'; isSuper: boolean; sections: StaffSection[]; name: string };

declare global {
  namespace Express {
    interface Request {
      staff?: Staff;
    }
  }
}

/* code lets the admin panel tell "not staff at all" (sign out) from "not allowed here" (stay signed in) */
const deny = (res: Response, status: number, error: string, code?: string) => { res.status(status).json({ success: false, error, code }); };

export const requireStaff = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const u = req.user?.userId
      ? await prisma.user.findUnique({ where: { id: req.user.userId }, select: { id: true, role: true, isActive: true, staffSections: true, displayName: true, email: true } })
      : null;
    if (!u || !u.isActive || (u.role !== 'ADMIN' && u.role !== 'EMPLOYEE')) { deny(res, 403, 'Admin access required'); return; }
    const isSuper = u.role === 'ADMIN';
    req.staff = {
      id: u.id, role: u.role, isSuper,
      sections: isSuper ? [...STAFF_SECTIONS] : u.staffSections.filter((s): s is StaffSection => (STAFF_SECTIONS as readonly string[]).includes(s)),
      name: u.displayName || u.email || (isSuper ? 'Super admin' : 'Employee'),
    };
    next();
  } catch (e) {
    console.error(e);
    deny(res, 500, 'Could not check access');
  }
};

/* Use after requireStaff */
export const requireSection = (section: StaffSection) => (req: Request, res: Response, next: NextFunction): void => {
  if (req.staff?.sections.includes(section)) { next(); return; }
  deny(res, 403, 'You do not have access to this section', 'NO_SECTION');
};

export const requireSuper = (req: Request, res: Response, next: NextFunction): void => {
  if (req.staff?.isSuper) { next(); return; }
  deny(res, 403, 'Only the super admin can do this', 'SUPER_ONLY');
};
