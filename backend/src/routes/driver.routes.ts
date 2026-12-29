import { Router } from 'express';
import { DriverController } from '../controllers/driver.controller';
import { JobController } from '../controllers/job.controller';
import { BookingController } from '../controllers/booking.controller';
import { RoadAlertController } from '../controllers/roadAlert.controller';
import { ManageController } from '../controllers/manage.controller';
import { authenticate, requireRole } from '../middlewares/auth.middleware';
import { DRIVER_ROLES } from '../lib/access';

const router = Router();
const ctrl = new DriverController();
const jobs = new JobController();
const bookings = new BookingController();

router.use(authenticate, requireRole(...DRIVER_ROLES));
router.get('/me', ctrl.getMe);
router.put('/registration/step/:step', ctrl.updateStep);
router.put('/me/location', ctrl.updateLocation);
router.put('/me/availability', ctrl.updateAvailability);
router.put('/me/profile', ctrl.updateProfileExtras);
router.put('/me/route', ctrl.setCurrentRoute);
router.post('/me/employments', ctrl.addEmployment);
router.put('/me/employments/:id', ctrl.updateEmployment);
router.delete('/me/employments/:id', ctrl.deleteEmployment);
router.post('/registration/submit', ctrl.submitRegistration);

router.get('/jobs', jobs.openJobs);
router.get('/applications', jobs.myApplications);
router.post('/jobs/:id/apply', jobs.apply);
router.delete('/jobs/:id/apply', jobs.withdraw);

router.get('/bookings', bookings.driverList);
router.get('/bookings/:id', bookings.driverGet);
router.put('/bookings/:id', bookings.driverAction);
router.post('/bookings/:id/location', bookings.ping);

// v0.0.4 road alerts
const alerts = new RoadAlertController();
router.get('/road-alerts', alerts.feed);
router.post('/road-alerts', alerts.create);
router.put('/road-alerts/:id/vote', alerts.vote);
router.delete('/road-alerts/:id', alerts.remove);

// Bills from the road and the driver's account with each owner they work for
const books = new ManageController();
router.get('/accounts', books.driverAccounts);
router.get('/accounts/:id/statement', books.driverStatement);
router.post('/bills', books.driverAddBill);

export default router;
