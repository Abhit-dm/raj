/* The app registers its Firebase push token after sign-in and removes it on sign-out */
import { Router } from 'express';
import { authenticate } from '../middlewares/auth.middleware';
import { prisma } from '../lib/prisma';
import { pushConfigured } from '../lib/push';

const router = Router();
router.use(authenticate);

router.post('/token', async (req, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  const platform = req.body?.platform === 'ios' ? 'ios' : 'android';
  if (token.length < 20 || token.length > 4096) { res.status(400).json({ success: false, error: 'Invalid push token' }); return; }
  // One phone = one token; if someone else signs in on the same phone, the token moves to them
  await prisma.deviceToken.upsert({ where: { token }, create: { token, platform, userId: req.user!.userId }, update: { userId: req.user!.userId, platform } });
  res.json({ success: true, data: { enabled: pushConfigured() } });
});

router.delete('/token', async (req, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  if (token) await prisma.deviceToken.deleteMany({ where: { token, userId: req.user!.userId } });
  res.json({ success: true });
});

export default router;
