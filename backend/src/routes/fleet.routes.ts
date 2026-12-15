import { Router } from 'express';
import { FleetController } from '../controllers/fleet.controller';
import { JobController } from '../controllers/job.controller';
import { BookingController } from '../controllers/booking.controller';
import { SubscriptionController } from '../controllers/subscription.controller';
import { authenticate, requireRole } from '../middlewares/auth.middleware';
import { FLEET_ROLES } from '../lib/access';

const router = Router();
const ctrl = new FleetController();
const jobs = new JobController();
const bookings = new BookingController();
const subs = new SubscriptionController();

router.use(authenticate, requireRole(...FLEET_ROLES));
router.get('/me', ctrl.getMe);
router.get('/journey', ctrl.journey);
router.put('/me', ctrl.updateMe);
router.put('/me/location', ctrl.updateLocation);
router.post('/me/submit', ctrl.submit);
router.post('/vehicles', ctrl.addVehicle);
router.delete('/vehicles/:id', ctrl.deleteVehicle);

router.get('/drivers/nearby', ctrl.nearbyDrivers);
router.get('/drivers/:id', ctrl.driverProfile);

router.get('/jobs', jobs.mine);
router.post('/jobs', jobs.create);
router.put('/jobs/:id/status', jobs.setStatus);
router.get('/jobs/:id/applicants', jobs.applicants);
router.put('/applications/:appId', jobs.decideApplicant);

router.get('/bookings', bookings.ownerList);
router.post('/bookings', bookings.create);
router.get('/bookings/:id', bookings.ownerGet);
router.put('/bookings/:id', bookings.ownerAction);
router.post('/bookings/:id/rating', bookings.rate);

router.get('/subscription', subs.status);
router.post('/subscription/checkout', subs.checkout);
router.get('/subscription/orders/:orderId', subs.orderStatus);
router.put('/subscription/billing', subs.updateBilling);
router.get('/subscription/payments/:id/invoice', subs.ownerInvoiceLink);

export default router;
