import { Router } from 'express';
import { VehicleController } from '../controllers/vehicle.controller';
import { authenticate, requireRole } from '../middlewares/auth.middleware';
import { DRIVER_ROLES } from '../lib/access';

const router = Router();
const ctrl = new VehicleController();

router.use(authenticate, requireRole(...DRIVER_ROLES));
router.post('/', ctrl.create);
router.get('/', ctrl.getAll);
router.get('/:id', ctrl.getById);
router.put('/:id', ctrl.update);

export default router;
