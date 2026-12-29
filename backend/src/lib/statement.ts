/* v0.0.6: a driver's month statement with one owner, as a PDF.
   The link carries a signed token (7 days) instead of a login, so the owner can share it with the driver on
   WhatsApp and the phone's browser can open it. */
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import PDFDocument from 'pdfkit';
import { prisma } from './prisma';
import { config } from '../config';
import { monthRange } from './manage';

export const STATEMENT_LINK_DAYS = 7;

export const statementLink = (req: Request, fleetDriverId: string, month: string) => {
  const t = jwt.sign({ purpose: 'statement', fd: fleetDriverId, m: month }, config.jwtSecret, { expiresIn: `${STATEMENT_LINK_DAYS}d` });
  const base = (process.env.PUBLIC_APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  return `${base}/api/statements/${fleetDriverId}.pdf?m=${month}&t=${encodeURIComponent(t)}`;
};

const KIND: Record<string, string> = {
  TRIP_PAY: 'Trip pay', DAY_PAY: 'Day pay', SALARY: 'Salary', EXPENSE: 'Bill paid back', ADVANCE: 'Advance',
  PAYMENT: 'Payment', ADJUSTMENT: 'Adjustment', REVERSAL: 'Reversed',
};
const CAT: Record<string, string> = { FUEL: 'Fuel', TOLL: 'Toll', REPAIR: 'Repair', FOOD: 'Food / bata', LOADING: 'Loading', CHALLAN: 'Challan', PARKING: 'Parking', OTHER: 'Other' };
const PAY: Record<string, string> = { MONTHLY: 'per month', PER_TRIP: 'per trip', PER_DAY: 'per day' };

/* The built-in PDF font only has Latin letters: arrows become "->", other scripts become "?" */
const latin = (v: unknown) => String(v ?? '').replace(/→/g, '->').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
const rs = (p: number) => `${p < 0 ? '-' : ''}Rs. ${(Math.abs(p) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

export type StatementData = {
  business: string; ownerPhone: string; driver: string; driverPhone: string; terms: string; month: string;
  opening: number; closing: number;
  entries: { date: Date; what: string; amount: number; balance: number; reversed: boolean }[];
  bills: { date: Date; what: string; amount: number; status: string; paidBy: string }[];
  earned: number; given: number; billsBack: number;
};

export const loadStatement = async (fleetDriverId: string, monthArg: string): Promise<StatementData | null> => {
  const fd = await prisma.fleetDriver.findUnique({ where: { id: fleetDriverId }, include: { owner: { select: { firstName: true, lastName: true, companyName: true, mobileNumber: true } } } });
  if (!fd) return null;
  const { month, start, end } = monthRange(monthArg);
  const [before, rows, bills] = await Promise.all([
    prisma.ledgerEntry.aggregate({ where: { fleetDriverId, createdAt: { lt: start } }, _sum: { amountPaise: true } }),
    prisma.ledgerEntry.findMany({ where: { fleetDriverId, createdAt: { gte: start, lt: end } }, orderBy: { createdAt: 'asc' }, include: { reversedBy: { select: { id: true } } } }),
    prisma.expense.findMany({ where: { fleetDriverId, spentAt: { gte: start, lt: end } }, orderBy: { spentAt: 'asc' } }),
  ]);
  const opening = before._sum.amountPaise ?? 0;
  let bal = opening;
  const entries = rows.map((r) => {
    bal += r.amountPaise;
    return { date: r.createdAt, what: [KIND[r.kind] ?? r.kind, r.note].filter(Boolean).join(' - '), amount: r.amountPaise, balance: bal, reversed: !!r.reversedBy };
  });
  const sum = (kinds: string[]) => rows.filter((r) => kinds.includes(r.kind) && !r.reversedBy).reduce((s, r) => s + r.amountPaise, 0);
  return {
    business: fd.owner.companyName || `${fd.owner.firstName} ${fd.owner.lastName}`.trim(), ownerPhone: fd.owner.mobileNumber,
    driver: fd.name, driverPhone: fd.phone, terms: `${rs(fd.payPaise)} ${PAY[fd.payType] ?? ''}`.trim(), month,
    opening, closing: bal, entries,
    bills: bills.map((b) => ({ date: b.spentAt, what: [CAT[b.category] ?? b.category, b.vendor, b.billNumber && `bill ${b.billNumber}`].filter(Boolean).join(' - '), amount: b.amountPaise, status: b.status, paidBy: b.paidBy })),
    earned: sum(['TRIP_PAY', 'DAY_PAY', 'SALARY']), given: -sum(['ADVANCE', 'PAYMENT']), billsBack: sum(['EXPENSE']),
  };
};

export const renderStatementPdf = (s: StatementData): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 42, bufferPages: true, info: { Title: `Statement ${s.month} ${latin(s.driver)}`, Author: 'RajWorthman' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const NAVY = '#0A1A33', ORANGE = '#E8650A', GREY = '#64748B', LINE = '#CBD5E1', GREEN = '#047857', RED = '#B91C1C';
    const L = 42, R = 553;
    const [y0, m0] = s.month.split('-').map(Number);
    const monthName = new Date(Date.UTC(y0, m0 - 1, 15)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

    doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(18).text(latin(s.business), L, 42, { width: 330 });
    doc.font('Helvetica').fontSize(9).fillColor(GREY).text(`+91 ${s.ownerPhone}`, L, doc.y + 2);
    doc.font('Helvetica-Bold').fontSize(14).fillColor(ORANGE).text('DRIVER STATEMENT', 330, 44, { width: R - 330, align: 'right' });
    doc.font('Helvetica').fontSize(10).fillColor(NAVY).text(monthName, 330, 64, { width: R - 330, align: 'right' });

    doc.moveTo(L, 96).lineTo(R, 96).strokeColor(LINE).stroke();
    doc.font('Helvetica-Bold').fontSize(11).fillColor(NAVY).text(latin(s.driver), L, 106);
    doc.font('Helvetica').fontSize(9).fillColor(GREY).text(`+91 ${s.driverPhone}  |  Pay: ${s.terms}`, L, doc.y + 2);

    // Totals
    const boxes: [string, string, string][] = [
      ['Opening balance', rs(s.opening), NAVY], ['Earned', rs(s.earned), GREEN], ['Bills paid back', rs(s.billsBack), GREEN],
      ['Given to driver', rs(s.given), RED], ['Closing balance', rs(s.closing), s.closing >= 0 ? NAVY : RED],
    ];
    const bw = (R - L) / boxes.length;
    const by = 146;
    boxes.forEach(([label, value, colour], i) => {
      const x = L + i * bw;
      doc.roundedRect(x + 2, by, bw - 4, 42, 4).strokeColor(LINE).stroke();
      doc.font('Helvetica').fontSize(7.5).fillColor(GREY).text(label.toUpperCase(), x + 8, by + 7, { width: bw - 16 });
      doc.font('Helvetica-Bold').fontSize(10).fillColor(colour).text(value, x + 8, by + 22, { width: bw - 16 });
    });
    doc.font('Helvetica').fontSize(8.5).fillColor(GREY).text(
      s.closing > 0 ? `The owner owes the driver ${rs(s.closing)}.` : s.closing < 0 ? `The driver has an advance of ${rs(-s.closing)}.` : 'The account is settled.',
      L, by + 50,
    );

    // Entries
    const table = (title: string, head: string[], widths: number[], rows: { cells: string[]; colour?: string; strike?: boolean }[], empty: string) => {
      doc.moveDown(1.2);
      doc.font('Helvetica-Bold').fontSize(11).fillColor(NAVY).text(title, L);
      doc.moveDown(0.4);
      const drawRow = (cells: string[], bold: boolean, colour: string) => {
        if (doc.y > 770) doc.addPage();
        const y = doc.y;
        let x = L, h = 0;
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).fillColor(colour);
        cells.forEach((c, i) => {
          const right = head[i] === 'Amount' || head[i] === 'Balance';
          doc.text(c, x + 3, y, { width: widths[i] - 6, align: right ? 'right' : 'left' });
          h = Math.max(h, doc.y - y);
          x += widths[i];
        });
        doc.y = y + h + 4;
        doc.moveTo(L, doc.y - 2).lineTo(R, doc.y - 2).strokeColor(LINE).lineWidth(0.5).stroke();
      };
      drawRow(head, true, GREY);
      if (!rows.length) { doc.font('Helvetica').fontSize(9).fillColor(GREY).text(empty, L + 3); return; }
      for (const r of rows) drawRow(r.cells, false, r.colour ?? NAVY);
    };
    table('Account entries', ['Date', 'What', 'Amount', 'Balance'], [70, 283, 80, 78],
      s.entries.map((e) => ({ cells: [day(e.date), latin(e.what) + (e.reversed ? ' (reversed)' : ''), `${e.amount > 0 ? '+' : ''}${rs(e.amount)}`, rs(e.balance)], colour: e.reversed ? GREY : e.amount < 0 ? RED : NAVY })),
      'No entries this month.');
    table('Bills', ['Date', 'Bill', 'Paid by', 'Status', 'Amount'], [70, 233, 60, 68, 80],
      s.bills.map((b) => ({ cells: [day(b.date), latin(b.what), b.paidBy === 'OWNER' ? 'Owner' : 'Driver', b.status.charAt(0) + b.status.slice(1).toLowerCase(), rs(b.amount)], colour: b.status === 'ACCEPTED' ? NAVY : GREY })),
      'No bills this month.');

    // Footer on every page
    const pages = doc.bufferedPageRange();
    for (let i = 0; i < pages.count; i++) {
      doc.switchToPage(pages.start + i);
      // The footer sits inside the bottom margin: without this pdfkit would start a new page for it
      const bottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.font('Helvetica').fontSize(7.5).fillColor(GREY).text(
        `Made with RajWorthman on ${day(new Date())}. + means the owner owes the driver; - means money given to the driver. Entries are never deleted: corrections show as reversals.  Page ${i + 1} of ${pages.count}`,
        L, 806, { width: R - L, align: 'center', lineBreak: true },
      );
      doc.page.margins.bottom = bottom;
    }
    doc.end();
  });

/* GET /api/statements/:id.pdf?m=YYYY-MM&t=... (no login: the token in the link is the permission) */
export const statementPdf = async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    let ok = false;
    try {
      const p = jwt.verify(String(req.query.t ?? ''), config.jwtSecret) as { purpose?: string; fd?: string; m?: string };
      ok = p.purpose === 'statement' && p.fd === id && p.m === req.query.m;
    } catch { /* expired or forged */ }
    if (!ok) { res.status(403).type('text/plain').send('This statement link has expired. Open the statement again from the app.'); return; }
    const s = await loadStatement(id, String(req.query.m));
    if (!s) { res.status(404).type('text/plain').send('Statement not found'); return; }
    const pdf = await renderStatementPdf(s);
    const file = `statement-${s.month}-${latin(s.driver).replace(/[^A-Za-z0-9]+/g, '_').slice(0, 40)}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${file}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(pdf);
  } catch (e) {
    console.error('statement pdf', e);
    res.status(500).type('text/plain').send('Could not create the statement');
  }
};
