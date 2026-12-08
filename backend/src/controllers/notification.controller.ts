import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';

/* Notifications for the signed-in user: as a driver, as a fleet owner, or both ("driver with fleet") */
const ownerFilter = async (userId: string): Promise<Prisma.NotificationWhereInput | null> => {
  const user = await prisma.user.findUnique({ where: { id: userId }, include: { driver: true, fleetOwner: true } });
  const or: Prisma.NotificationWhereInput[] = [];
  if (user?.driver) or.push({ driverId: user.driver.id });
  if (user?.fleetOwner) or.push({ fleetOwnerId: user.fleetOwner.id });
  return or.length ? { OR: or } : null;
};

export class NotificationController {
  getAll = async (req: Request, res: Response): Promise<void> => {
    try {
      const where = await ownerFilter(req.user!.userId);
      if (!where) { res.json({ success: true, data: [] }); return; }
      const notifications = await prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, take: 100 });
      res.json({ success: true, data: notifications });
    } catch {
      res.status(500).json({ success: false, error: 'Fetch failed' });
    }
  };

  unreadCount = async (req: Request, res: Response): Promise<void> => {
    const where = await ownerFilter(req.user!.userId);
    const count = where ? await prisma.notification.count({ where: { AND: [where, { isRead: false }] } }) : 0;
    res.json({ success: true, data: { count } });
  };

  markRead = async (req: Request, res: Response): Promise<void> => {
    try {
      const where = await ownerFilter(req.user!.userId);
      if (!where) { res.status(404).json({ success: false, error: 'Notification not found' }); return; }
      const result = await prisma.notification.updateMany({ where: { AND: [where, { id: String(req.params.id) }] }, data: { isRead: true } });
      if (result.count === 0) { res.status(404).json({ success: false, error: 'Notification not found' }); return; }
      res.json({ success: true });
    } catch {
      res.status(500).json({ success: false, error: 'Update failed' });
    }
  };

  markAllRead = async (req: Request, res: Response): Promise<void> => {
    try {
      const where = await ownerFilter(req.user!.userId);
      if (where) await prisma.notification.updateMany({ where: { AND: [where, { isRead: false }] }, data: { isRead: true } });
      res.json({ success: true });
    } catch {
      res.status(500).json({ success: false, error: 'Update failed' });
    }
  };
}
