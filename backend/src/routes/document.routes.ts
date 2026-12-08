import { Router } from 'express';
import { DocumentController } from '../controllers/document.controller';
import { authenticate, requireRole } from '../middlewares/auth.middleware';
import { DRIVER_ROLES } from '../lib/access';

const router = Router();
const ctrl = new DocumentController();

// Files are uploaded to /api/uploads first; this records them against the driver.
router.use(authenticate, requireRole(...DRIVER_ROLES));
router.post('/save-url', ctrl.saveUrl);
router.get('/me', ctrl.getMyDocuments);

export default router;
