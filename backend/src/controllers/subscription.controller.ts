/* Fleet owner subscription: ₹999 + 18% GST for 30 days. Paid online (PhonePe) or by cash, which an admin confirms. */
import crypto from 'crypto';
import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import jwt from 'jsonwebtoken';
import { PLAN, activeSubscription, getOwnerByUser, notify, str } from '../lib/access';
import { createCheckout, getOrderStatus, phonePeConfigured, phonePeEnv } from '../lib/phonepe';
import { config } from '../config';
import { GST_STATES, buildInvoiceData, isValidGstin, nextInvoiceNumber, renderInvoicePdf, sellerFromSettings, type InvoiceData } from '../lib/invoice';

const plan = () => ({
  code: PLAN.code, days: PLAN.days, gstRatePercent: PLAN.gstRate * 100,
  baseAmount: PLAN.basePaise, gstAmount: PLAN.gstPaise, totalAmount: PLAN.totalPaise, currency: 'INR',
});

const newOrderId = () => `RW${Date.now()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

/* Marks a payment successful, adds 30 days after the current paid period (renewals stack) and issues the
   invoice (or receipt) with the next number in its series. */
export const activatePayment = async (paymentId: string, extra: Prisma.PaymentUpdateInput = {}) =>
  prisma.$transaction(async (tx) => {
    // Lock the payment row so a webhook and a status poll can't both activate it
    await tx.$queryRaw`SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`;
    const p = await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { subscription: true, owner: true } });
    if (p.status === 'SUCCESS' && p.subscription) return p.subscription; // already done (webhook + poll race)
    const now = new Date();
    const current = await tx.subscription.findFirst({ where: { ownerId: p.ownerId, endsAt: { gt: now } }, orderBy: { endsAt: 'desc' } });
    const startsAt = current ? current.endsAt : now;
    const endsAt = new Date(startsAt.getTime() + PLAN.days * 864e5);
    const seller = sellerFromSettings();
    const kind = seller.gstin ? 'TAX_INVOICE' : 'RECEIPT';
    const number = await nextInvoiceNumber(tx, kind, now);
    const invoiceData = buildInvoiceData({ kind, number, when: now, seller, owner: p.owner, payment: p, period: { startsAt, endsAt }, days: PLAN.days });
    await tx.payment.update({
      where: { id: p.id },
      data: { ...extra, status: 'SUCCESS', invoiceNumber: number, invoiceDate: now, invoiceData: invoiceData as unknown as Prisma.InputJsonValue },
    });
    return tx.subscription.create({ data: { ownerId: p.ownerId, plan: PLAN.code, startsAt, endsAt, paymentId: p.id } });
  });

/* Invoices open in the phone's browser, which can't send the app's login token: the app asks for a link that
   carries a 10-minute token for that one invoice. */
const INVOICE_LINK_MINUTES = 10;
export const invoiceLink = (req: Request, paymentId: string) => {
  const t = jwt.sign({ purpose: 'invoice', pid: paymentId }, config.jwtSecret, { expiresIn: `${INVOICE_LINK_MINUTES}m` });
  const base = (process.env.PUBLIC_APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  return `${base}/api/invoices/${paymentId}.pdf?t=${encodeURIComponent(t)}`;
};

/* Payments made before v0.0.4 have no frozen invoice: rebuild one from the payment as a receipt */
const legacyInvoice = async (paymentId: string): Promise<InvoiceData | null> => {
  const p = await prisma.payment.findUnique({ where: { id: paymentId }, include: { owner: true, subscription: true } });
  if (!p || p.status !== 'SUCCESS') return null;
  const when = p.confirmedAt ?? p.updatedAt;
  return buildInvoiceData({
    kind: 'RECEIPT', number: p.invoiceNumber ?? p.merchantOrderId, when, seller: sellerFromSettings(), owner: p.owner, payment: p,
    period: { startsAt: p.subscription?.startsAt ?? when, endsAt: p.subscription?.endsAt ?? new Date(when.getTime() + PLAN.days * 864e5) }, days: PLAN.days,
  });
};

const paymentView = (p: { id: string; method: string; merchantOrderId: string; baseAmount: number; gstAmount: number; totalAmount: number; status: string; invoiceNumber: string | null; invoiceData?: Prisma.JsonValue; createdAt: Date; confirmedAt: Date | null }) => ({
  id: p.id, method: p.method, orderId: p.merchantOrderId, baseAmount: p.baseAmount, gstAmount: p.gstAmount,
  totalAmount: p.totalAmount, status: p.status, invoiceNumber: p.invoiceNumber, createdAt: p.createdAt, confirmedAt: p.confirmedAt,
  invoiceKind: p.status !== 'SUCCESS' ? null : ((p.invoiceData as { kind?: string } | null)?.kind ?? 'RECEIPT'),
});

const billingView = (o: { companyName: string | null; billingAddress: string | null; city: string | null; state: string | null; gstin: string | null }) => ({
  companyName: o.companyName, billingAddress: o.billingAddress, city: o.city, state: o.state, gstin: o.gstin,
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
        billing: billingView(owner),
        states: Object.keys(GST_STATES),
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

  /* Billing details printed on invoices. GSTIN is optional (for input tax credit) but must be valid when given. */
  updateBilling = async (req: Request, res: Response): Promise<void> => {
    const owner = await getOwnerByUser(req.user!.userId);
    if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
    const gstin = str(req.body?.gstin, 15).toUpperCase().replace(/\s+/g, '');
    const state = str(req.body?.state, 60);
    if (gstin && !isValidGstin(gstin)) { res.status(400).json({ success: false, error: 'Enter a valid 15-character GSTIN', code: 'GSTIN' }); return; }
    if (state && !GST_STATES[state]) { res.status(400).json({ success: false, error: 'Choose your state from the list' }); return; }
    if (gstin && state && GST_STATES[state] !== gstin.slice(0, 2)) {
      res.status(400).json({ success: false, error: 'The GSTIN belongs to a different state', code: 'GSTIN_STATE' }); return;
    }
    const updated = await prisma.fleetOwner.update({
      where: { id: owner.id },
      data: {
        companyName: req.body?.companyName !== undefined ? str(req.body.companyName, 100) || null : undefined,
        billingAddress: req.body?.billingAddress !== undefined ? str(req.body.billingAddress, 250) || null : undefined,
        city: req.body?.city !== undefined ? str(req.body.city, 60) || null : undefined,
        state: req.body?.state !== undefined ? state || null : undefined,
        gstin: req.body?.gstin !== undefined ? gstin || null : undefined,
      },
    });
    res.json({ success: true, data: billingView(updated) });
  };

  /* A short-lived link to the owner's own invoice */
  ownerInvoiceLink = async (req: Request, res: Response): Promise<void> => {
    const owner = await getOwnerByUser(req.user!.userId);
    if (!owner) { res.status(404).json({ success: false, error: 'Fleet owner not found' }); return; }
    const p = await prisma.payment.findFirst({ where: { id: String(req.params.id), ownerId: owner.id, status: 'SUCCESS' }, select: { id: true } });
    if (!p) { res.status(404).json({ success: false, error: 'Invoice not found' }); return; }
    res.json({ success: true, data: { url: invoiceLink(req, p.id), expiresInMinutes: INVOICE_LINK_MINUTES } });
  };

  /* GET /api/invoices/:id.pdf?t=... (no login: the token in the link is the permission) */
  invoicePdf = async (req: Request, res: Response): Promise<void> => {
    try {
      const id = String(req.params.id);
      let pid: string | undefined;
      try {
        const payload = jwt.verify(String(req.query.t ?? ''), config.jwtSecret) as { purpose?: string; pid?: string };
        if (payload.purpose === 'invoice') pid = payload.pid;
      } catch { /* expired or forged */ }
      if (!pid || pid !== id) { res.status(403).type('text/plain').send('This invoice link has expired. Open the invoice again from the app.'); return; }
      const p = await prisma.payment.findUnique({ where: { id }, select: { status: true, invoiceData: true } });
      if (!p || p.status !== 'SUCCESS') { res.status(404).type('text/plain').send('Invoice not found'); return; }
      const inv = (p.invoiceData as unknown as InvoiceData | null) ?? (await legacyInvoice(id));
      if (!inv) { res.status(404).type('text/plain').send('Invoice not found'); return; }
      const pdf = await renderInvoicePdf(inv);
      const file = `${inv.number.replace(/[^A-Za-z0-9-]+/g, '_')}.pdf`;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${file}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(pdf);
    } catch (e) {
      console.error('invoice pdf', e);
      res.status(500).type('text/plain').send('Could not create the invoice');
    }
  };
}
