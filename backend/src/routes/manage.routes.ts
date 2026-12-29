/* Owner management: owners ("driver with fleet" too) and their staff logins. Every route checks what the login
   may do: money (bills, ledger, salaries, reports), fleet (drivers, vehicles, trips) or staff (owner only). */
import { Router } from 'express';
import { ManageController } from '../controllers/manage.controller';
import { authenticate } from '../middlewares/auth.middleware';
import { can, manageAccess } from '../lib/manage';

const router = Router();
const c = new ManageController();
router.use(authenticate, manageAccess);

router.get('/me', c.me);
router.get('/overview', c.overview);
router.get('/summary', c.summary);
router.get('/summary.csv', c.summaryCsv);

router.get('/drivers', c.drivers);
router.post('/drivers', can('fleet'), c.addDriver);
router.get('/drivers/:id', c.driver);
router.put('/drivers/:id', can('fleet'), c.updateDriver);
router.get('/drivers/:id/statement', can('money'), c.statement);
router.post('/drivers/:id/entries', can('money'), c.addEntry);
router.post('/entries/:id/reverse', can('money'), c.reverseEntry);
router.post('/salaries', can('money'), c.runSalaries);

router.get('/bills', c.bills);
router.post('/bills', can('money'), c.addBill);
router.put('/bills/:id', can('money'), c.reviewBill);
router.post('/bills/:id/reverse', can('money'), c.reverseBill);

router.get('/vehicles', c.vehicles);
router.get('/vehicles/:id', c.vehicle);
router.put('/vehicles/:id', can('fleet'), c.updateVehicle);
router.put('/vehicles/:id/papers/:type', can('fleet'), c.savePaper);
router.delete('/vehicles/:id/papers/:type', can('fleet'), c.deletePaper);

router.get('/trips', c.trips);
router.post('/trips', can('fleet'), c.addTrip);
router.put('/trips/:id', can('money'), c.updateTrip); // freight: money; complete/cancel also needs fleet (checked inside)

router.get('/staff', can('staff'), c.staff);
router.post('/staff', can('staff'), c.addStaff);
router.put('/staff/:id', can('staff'), c.updateStaff);

export default router;
