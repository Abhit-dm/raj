/* Fleet owner subscription: ₹999 + 18% GST for 30 days. Paid online (PhonePe) or by cash, which an admin confirms. */
import crypto from 'crypto';
import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { PLAN, activeSubscription, getOwnerByUser, notify } from '../lib/access';
import { createCheckout, getOrderStatus, phonePeConfigured, phonePeEnv } from '../lib/phonepe';

const plan = () => ({
  code: PLAN.code, days: PLAN.days, gstRatePercent: PLAN.gstRate * 100,
  baseAmount: PLAN.basePaise, gstAmount: PLAN.gstPaise, totalAmount: PLAN.totalPaise, currency: 'INR',
});

const newOrderId = () => `RW${Date.now()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

/* Marks a payment successful and adds 30 days after the current paid period (renewals stack). */
export const activatePayment = async (paymentId: string, extra: Prisma.PaymentUpdateInput = {}) =>
  prisma.$transaction(async (tx) => {
    const p = await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { subscription: true } });
    if (p.status === 'SUCCESS' && p.subscription) return p.subscription; // already done (webhook + poll race)
    const current = await tx.subscription.findFirst({ where: { ownerId: p.ownerId, endsAt: { gt: new Date() } }, orderBy: { endsAt: 'desc' } });
    const startsAt = current ? current.endsAt : new Date();
    const endsAt = new Date(startsAt.getTime() + PLAN.days * 864e5);
    const now = new Date();
    await tx.payment.update({
      where: { id: p.id },
      data: { ...extra, status: 'SUCCESS', invoiceNumber: `RW/${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}/${p.merchantOrderId.slice(-8)}` },
    });
    return tx.subscription.create({ data: { ownerId: p.ownerId, plan: PLAN.code, startsAt, endsAt, paymentId: p.id } });
  });

const paymentView = (p: { id: string; method: string; merchantOrderId: string; baseAmount: number; gstAmount: number; totalAmount: number; status: string; invoiceNumber: string | null; createdAt: Date; confirmedAt: Date | null }) => ({
  id: p.id, method: p.method, orderId: p.merchantOrderId, baseAmount: p.baseAmount, gstAmount: p.gstAmount,
  totalAmount: p.totalAmount, status: p.status, invoiceNumber: p.invoiceNumber, createdAt: p.createdAt, confirmedAt: p.confirmedAt,
});

/* Re-checks a pending PhonePe order and activates it when PhonePe says it completed */
const syncPhonePe = async (payment: { id: string; merchantOrderId: string; totalAmount: number; ownerId: string }) => {
  const status = await getOrderStatus(payment.merchantOrderId);
  if (status.state === 'COMPLETED' && (status.amount === undefined || status.amount === payment.totalAmount)) {
    await activatePayment(payment.id, { providerData: status.raw as Prisma.InputJsonValue });
    notify({ fleetOwnerId: payment.ownerId }, 'Subscription active', 'Payment received. You can now post jobs, book drivers and call them.', 'PAYMENT', '/fleet/subscription');
    return 'SUCCESS';
  }
  if (status.state === 'FAILED') {
    await prisma.payment.update({ where: { id: payment.id }, data: { status: 'FAILED', providerData: status.raw as Prisma.InputJsonValue } });
    return 'FAILED';
  }
  return 'PENDING';
};

export class SubscriptionController {
  /* Plan, current status and payment history */
  status = async (req: Request, res: Response): Promise<void> => {
    const owner = await getOwnerByUser(req.user!.userId);
    if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
    const [active, payments] = await Promise.all([
      activeSubscription(owner.id),
      prisma.payment.findMany({ where: { ownerId: owner.id }, orderBy: { createdAt: 'desc' }, take: 24 }),
    ]);
    const queued = active ? await prisma.subscription.findFirst({ where: { ownerId: owner.id, startsAt: { gte: active.endsAt } }, orderBy: { endsAt: 'desc' } }) : null;
    res.json({
      success: true,
      data: {
        plan: plan(),
        active: !!active,
        endsAt: (queued ?? active)?.endsAt ?? null,
        onlineAvailable: phonePeConfigured(),
        onlineEnv: phonePeConfigured() ? phonePeEnv : null,
        pendingCash: payments.some((p) => p.method === 'CASH' && p.status === 'PENDING'),
        payments: payments.map(paymentView),
      },
    });
  };

  checkout = async (req: Request, res: Response): Promise<void> => {
    try {
      const owner = await getOwnerByUser(req.user!.userId);
      if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
      const method = req.body?.method === 'CASH' ? 'CASH' : req.body?.method === 'PHONEPE' ? 'PHONEPE' : null;
      if (!method) { res.status(400).json({ success: false, error: 'Choose a payment method' }); return; }

      if (method === 'CASH') {
        const pending = await prisma.payment.findFirst({ where: { ownerId: owner.id, method: 'CASH', status: 'PENDING' } });
        if (pending) { res.json({ success: true, data: { payment: paymentView(pending) } }); return; }
        const payment = await prisma.payment.create({
          data: { ownerId: owner.id, method, merchantOrderId: newOrderId(), baseAmount: PLAN.basePaise, gstAmount: PLAN.gstPaise, totalAmount: PLAN.totalPaise },
        });
        res.status(201).json({ success: true, data: { payment: paymentView(payment) } });
        return;
      }

      if (!phonePeConfigured()) { res.status(503).json({ success: false, error: 'Online payment is not available yet. Please choose cash.', code: 'ONLINE_UNAVAILABLE' }); return; }
      const payment = await prisma.payment.create({
        data: { ownerId: owner.id, method, merchantOrderId: newOrderId(), baseAmount: PLAN.basePaise, gstAmount: PLAN.gstPaise, totalAmount: PLAN.totalPaise },
      });
      const appUrl = (process.env.PUBLIC_APP_URL || '').replace(/\/$/, '');
      try {
        const co = await createCheckout(payment.merchantOrderId, payment.totalAmount, `${appUrl}/fleet/subscription?order=${payment.merchantOrderId}`);
        await prisma.payment.update({ where: { id: payment.id }, data: { providerRef: co.providerOrderId, providerData: co.raw as Prisma.InputJsonValue } });
        res.status(201).json({ success: true, data: { payment: paymentView(payment), redirectUrl: co.redirectUrl } });
      } catch (e) {
        await prisma.payment.update({ where: { id: payment.id }, data: { status: 'FAILED', providerData: { error: String((e as Error).message) } } });
        console.error('PhonePe checkout', e);
        res.status(502).json({ success: false, error: 'Could not start the online payment. Try again or choose cash.' });
      }
    } catch (e) {
      console.error(e);
      res.status(500).json({ success: false, error: 'Could not start the payment' });
    }
  };

  /* The app calls this when the owner comes back from PhonePe */
  orderStatus = async (req: Request, res: Response): Promise<void> => {
    try {
      const owner = await getOwnerByUser(req.user!.userId);
      if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
      const payment = await prisma.payment.findFirst({ where: { ownerId: owner.id, merchantOrderId: String(req.params.orderId) } });
      if (!payment) { res.status(404).json({ success: false, error: 'Payment not found' }); return; }
      let status: string = payment.status;
      if (payment.method === 'PHONEPE' && payment.status === 'PENDING' && phonePeConfigured()) status = await syncPhonePe(payment);
      res.json({ success: true, data: { status } });
    } catch (e) {
      console.error(e);
      res.status(502).json({ success: false, error: 'Could not check the payment. Pull to refresh in a moment.' });
    }
  };

  /* PhonePe server-to-server callback. The body is not trusted: the order is re-checked with PhonePe. */
  phonePeWebhook = async (req: Request, res: Response): Promise<void> => {
    try {
      const user = process.env.PHONEPE_WEBHOOK_USER || '';
      const pass = process.env.PHONEPE_WEBHOOK_PASSWORD || '';
      const expected = crypto.createHash('sha256').update(`${user}:${pass}`).digest('hex');
      const got = String(req.headers.authorization ?? '').replace(/^SHA256\s*/i, '');
      if (!user || !pass || got.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected))) {
        res.status(401).json({ success: false }); return;
      }
      const orderId = String(req.body?.payload?.merchantOrderId ?? '');
      const payment = orderId ? await prisma.payment.findUnique({ where: { merchantOrderId: orderId } }) : null;
      if (payment && payment.status === 'PENDING' && payment.method === 'PHONEPE') await syncPhonePe(payment);
      res.json({ success: true });
    } catch (e) {
      console.error('PhonePe webhook', e);
      res.status(500).json({ success: false });
    }
  };
}
