import { Router } from 'express';
import { AdminController } from '../controllers/admin.controller';
import { AdminToolsController } from '../controllers/adminTools.controller';
import { StaffController } from '../controllers/staff.controller';
import { AffiliateController } from '../controllers/affiliate.controller';
import { RoadAlertController } from '../controllers/roadAlert.controller';
import { authenticate } from '../middlewares/auth.middleware';
import { requireSection, requireStaff, requireSuper } from '../lib/staff';
import rateLimit from 'express-rate-limit';

const adminLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { success: false, error: 'Too many admin requests, please try again later.' },
});

const router = Router();
const ctrl = new AdminController();
const tools = new AdminToolsController();
const staff = new StaffController();
const affiliates = new AffiliateController();
const alerts = new RoadAlertController();

// One-time setup — seed only works once (controller rejects if admin already exists)
router.post('/seed', adminLimiter, ctrl.seedAdmin);

// Super admin and employee login with strict rate limit
router.post('/login', adminLimiter, ctrl.login);

// Everything below: super admin, or an employee with the section ticked
router.use(authenticate, requireStaff);
const drivers = requireSection('drivers');
const fleet = requireSection('fleet');
const payments = requireSection('payments');
const roadAlerts = requireSection('alerts');

router.get('/me', staff.me);
router.get('/stats', ctrl.getStats);

router.get('/drivers', drivers, ctrl.getDrivers);
router.get('/drivers/:id', drivers, ctrl.getDriver);
router.post('/drivers', drivers, ctrl.createDriver);
router.put('/drivers/:id/status', drivers, ctrl.updateStatus);
router.put('/drivers/:id', drivers, tools.editDriver);
router.put('/documents/:id', drivers, ctrl.reviewDocument);
router.get('/duplicates', drivers, tools.duplicates);
router.post('/duplicates/resolve', drivers, tools.resolveDuplicate);

router.get('/fleet-owners', fleet, ctrl.getFleetOwners);
router.get('/fleet-owners/:id', fleet, ctrl.getFleetOwner);
router.put('/fleet-owners/:id/status', fleet, ctrl.updateFleetOwnerStatus);
router.put('/fleet-owners/:id', fleet, tools.editFleetOwner);
router.put('/fleet-vehicles/:id', fleet, ctrl.reviewFleetVehicle);

router.get('/payments', payments, ctrl.getPayments);
router.put('/payments/:id', payments, ctrl.decidePayment);
router.get('/payments/:id/invoice', payments, tools.invoice);

router.get('/road-alerts', roadAlerts, alerts.adminList);
router.put('/road-alerts/:id', roadAlerts, alerts.adminSetHidden);

// Tasks: employees see and update their own; the super admin manages all
router.get('/tasks', staff.listTasks);
router.put('/tasks/:id', staff.updateTask);
router.post('/tasks', requireSuper, staff.createTask);

// Super admin only
router.put('/accounts/:userId/active', requireSuper, tools.setActive);
router.get('/export/:kind', requireSuper, tools.exportCsv);
router.get('/audit', requireSuper, tools.auditLog);
router.get('/employees', requireSuper, staff.listEmployees);
router.post('/employees', requireSuper, staff.createEmployee);
router.put('/employees/:id', requireSuper, staff.updateEmployee);
router.get('/affiliates', requireSuper, affiliates.list);
router.get('/affiliates/invites', requireSuper, affiliates.invites);
router.post('/affiliates/invites', requireSuper, affiliates.createInvite);
router.delete('/affiliates/invites/:id', requireSuper, affiliates.revokeInvite);
router.get('/affiliates/:id', requireSuper, affiliates.get);
router.put('/affiliates/:id/active', requireSuper, affiliates.setActive);

export default router;
