/* v0.0.4: the affiliate (partner) app */
import { Router } from 'express';
import { AffiliateController } from '../controllers/affiliate.controller';
import { authenticate, requireRole } from '../middlewares/auth.middleware';

const router = Router();
const ctrl = new AffiliateController();

router.use(authenticate, requireRole('AFFILIATE'));
router.get('/me', ctrl.me);
router.get('/downline', ctrl.downline);

export default router;
