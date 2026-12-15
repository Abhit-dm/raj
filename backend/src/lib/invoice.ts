/* GST invoices for the fleet owner plan.
   Seller details come from the server settings (INVOICE_SELLER_*). With a valid seller GSTIN the document is a
   TAX INVOICE (numbered RW/26-27/00001, CGST+SGST inside the seller's state, IGST otherwise); without one it is a
   PAYMENT RECEIPT (numbered RWR/26-27/00001). What was printed is frozen in Payment.invoiceData when the payment
   succeeds, so later edits to the owner's profile or the settings never change an issued invoice. */
import PDFDocument from 'pdfkit';
import type { Prisma } from '@prisma/client';

/* GST state codes (first two digits of a GSTIN) */
export const GST_STATES: Record<string, string> = {
  'Jammu and Kashmir': '01', 'Himachal Pradesh': '02', Punjab: '03', Chandigarh: '04', Uttarakhand: '05', Haryana: '06',
  Delhi: '07', Rajasthan: '08', 'Uttar Pradesh': '09', Bihar: '10', Sikkim: '11', 'Arunachal Pradesh': '12', Nagaland: '13',
  Manipur: '14', Mizoram: '15', Tripura: '16', Meghalaya: '17', Assam: '18', 'West Bengal': '19', Jharkhand: '20',
  Odisha: '21', Chhattisgarh: '22', 'Madhya Pradesh': '23', Gujarat: '24', 'Dadra and Nagar Haveli and Daman and Diu': '26',
  Maharashtra: '27', Karnataka: '29', Goa: '30', Lakshadweep: '31', Kerala: '32', 'Tamil Nadu': '33', Puducherry: '34',
  'Andaman and Nicobar Islands': '35', Telangana: '36', 'Andhra Pradesh': '37', Ladakh: '38',
};
const STATE_BY_CODE = Object.fromEntries(Object.entries(GST_STATES).map(([n, c]) => [c, n]));
export const stateCode = (state?: string | null) => {
  if (!state) return null;
  const k = Object.keys(GST_STATES).find((n) => n.toLowerCase() === state.trim().toLowerCase());
  return k ? GST_STATES[k] : null;
};

/* 15-character GSTIN with its check digit */
const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const isValidGstin = (raw: unknown): raw is string => {
  if (typeof raw !== 'string') return false;
  const g = raw.toUpperCase();
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return false;
  if (!STATE_BY_CODE[g.slice(0, 2)] && g.slice(0, 2) !== '97') return false; // 97 = other territory
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = GSTIN_CHARS.indexOf(g[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36] === g[14];
};

/* "Rupees One Thousand One Hundred Seventy Eight and Eighty Two Paise Only" (Indian grouping: lakh, crore) */
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen',
  'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const twoDigits = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const threeDigits = (n: number) => [n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : '', n % 100 ? twoDigits(n % 100) : ''].filter(Boolean).join(' ');
export const rupeesInWords = (paise: number) => {
  const r = Math.floor(paise / 100), p = paise % 100;
  const parts: string[] = [];
  const crore = Math.floor(r / 1e7), lakh = Math.floor((r % 1e7) / 1e5), thousand = Math.floor((r % 1e5) / 1e3), rest = r % 1e3;
  if (crore) parts.push(`${threeDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rest) parts.push(threeDigits(rest));
  return `Rupees ${parts.join(' ') || 'Zero'}${p ? ` and ${twoDigits(p)} Paise` : ''} Only`;
};

export const inr = (paise: number) =>
  (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/* Dates on invoices are Indian time */
const IST_MS = 5.5 * 3600e3;
const ist = (d: Date) => new Date(d.getTime() + IST_MS);
export const istDate = (d: Date) => {
  const x = ist(d);
  return `${String(x.getUTCDate()).padStart(2, '0')}-${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][x.getUTCMonth()]}-${x.getUTCFullYear()}`;
};
/* Indian financial year, April to March: "26-27" */
export const financialYear = (d: Date) => {
  const x = ist(d);
  const start = x.getUTCMonth() >= 3 ? x.getUTCFullYear() : x.getUTCFullYear() - 1;
  return `${String(start % 100).padStart(2, '0')}-${String((start + 1) % 100).padStart(2, '0')}`;
};

export type Seller = { name: string; address: string; state: string; stateCode: string | null; gstin: string | null; phone: string; email: string };
export const sellerFromSettings = (): Seller => {
  const gstin = (process.env.INVOICE_SELLER_GSTIN || '').trim().toUpperCase();
  const state = (process.env.INVOICE_SELLER_STATE || '').trim();
  return {
    name: (process.env.INVOICE_SELLER_NAME || 'RajWorthman').trim(),
    address: (process.env.INVOICE_SELLER_ADDRESS || '').trim(),
    state,
    stateCode: isValidGstin(gstin) ? gstin.slice(0, 2) : stateCode(state),
    gstin: isValidGstin(gstin) ? gstin : null,
    phone: (process.env.INVOICE_SELLER_PHONE || '').trim(),
    email: (process.env.INVOICE_SELLER_EMAIL || '').trim(),
  };
};

export type InvoiceData = {
  kind: 'TAX_INVOICE' | 'RECEIPT';
  number: string;
  date: string; // ISO
  seller: Seller;
  buyer: { name: string; company: string | null; phone: string; address: string | null; city: string | null; state: string | null; gstin: string | null };
  placeOfSupply: { state: string | null; code: string | null };
  sac: string;
  description: string;
  period: { from: string; to: string };
  amounts: { base: number; gstRate: number; gst?: number; cgst: number; sgst: number; igst: number; total: number }; // receipts: gst only, no split
  payment: { method: string; orderId: string; reference: string | null };
};

/* Next number in the series for this financial year. Runs inside the payment transaction, so numbers never repeat
   and never skip when two payments succeed at once (the counter row is locked by the update). */
export const nextInvoiceNumber = async (tx: Prisma.TransactionClient, kind: InvoiceData['kind'], when: Date) => {
  const series = `${kind === 'TAX_INVOICE' ? 'RW' : 'RWR'}/${financialYear(when)}`;
  const row = await tx.invoiceCounter.upsert({ where: { id: series }, create: { id: series, last: 1 }, update: { last: { increment: 1 } } });
  return `${series}/${String(row.last).padStart(5, '0')}`;
};

type OwnerForInvoice = { firstName: string; lastName: string; companyName: string | null; mobileNumber: string; billingAddress: string | null; city: string | null; state: string | null; gstin: string | null };

export const buildInvoiceData = (args: {
  kind: InvoiceData['kind']; number: string; when: Date; seller: Seller; owner: OwnerForInvoice;
  payment: { method: string; merchantOrderId: string; providerRef: string | null; baseAmount: number; gstAmount: number; totalAmount: number };
  period: { startsAt: Date; endsAt: Date }; days: number;
}): InvoiceData => {
  const { owner, seller, payment } = args;
  const buyerGstin = owner.gstin && isValidGstin(owner.gstin) ? owner.gstin.toUpperCase() : null;
  // Place of supply: the buyer's registered state, else their billing state, else the seller's state
  const posCode = buyerGstin?.slice(0, 2) ?? stateCode(owner.state) ?? seller.stateCode;
  const intraState = !!posCode && posCode === seller.stateCode;
  const half = Math.floor(payment.gstAmount / 2);
  const split = args.kind === 'TAX_INVOICE'; // a receipt from an unregistered seller shows GST as one line
  return {
    kind: args.kind,
    number: args.number,
    date: args.when.toISOString(),
    seller,
    buyer: {
      name: `${owner.firstName} ${owner.lastName}`.trim(), company: owner.companyName, phone: owner.mobileNumber,
      address: owner.billingAddress, city: owner.city, state: owner.state, gstin: buyerGstin,
    },
    placeOfSupply: { state: posCode ? STATE_BY_CODE[posCode] ?? owner.state : owner.state, code: posCode },
    sac: (process.env.INVOICE_SAC || '998599').trim(),
    description: `RajWorthman Fleet Owner Plan - ${args.days} days`,
    period: { from: args.period.startsAt.toISOString(), to: args.period.endsAt.toISOString() },
    amounts: {
      base: payment.baseAmount,
      gstRate: 18,
      gst: payment.gstAmount,
      cgst: split && intraState ? half : 0,
      sgst: split && intraState ? payment.gstAmount - half : 0,
      igst: split && !intraState ? payment.gstAmount : 0,
      total: payment.totalAmount,
    },
    payment: { method: payment.method, orderId: payment.merchantOrderId, reference: payment.providerRef },
  };
};

/* A4 PDF */
export const renderInvoicePdf = (inv: InvoiceData): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 42, info: { Title: `${inv.kind === 'TAX_INVOICE' ? 'Tax invoice' : 'Payment receipt'} ${inv.number}`, Author: inv.seller.name } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const NAVY = '#0A1A33', ORANGE = '#E8650A', GREY = '#64748B', LINE = '#CBD5E1';
    const L = 42, R = 553, W = R - L;
    const tax = inv.kind === 'TAX_INVOICE';

    // Header
    doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(20).text(inv.seller.name, L, 42, { width: 300 });
    doc.font('Helvetica').fontSize(9).fillColor(GREY);
    const sellerLines = [inv.seller.address, inv.seller.state && `${inv.seller.state}${inv.seller.stateCode ? ` (State code ${inv.seller.stateCode})` : ''}`,
      inv.seller.gstin ? `GSTIN: ${inv.seller.gstin}` : 'GSTIN: not registered', [inv.seller.phone, inv.seller.email].filter(Boolean).join('  |  ')].filter(Boolean) as string[];
    doc.text(sellerLines.join('\n'), L, doc.y + 4, { width: 300 });
    const afterSeller = doc.y;
    doc.font('Helvetica-Bold').fontSize(15).fillColor(ORANGE).text(tax ? 'TAX INVOICE' : 'PAYMENT RECEIPT', 330, 44, { width: R - 330, align: 'right' });
    doc.font('Helvetica').fontSize(9).fillColor(NAVY)
      .text(`${tax ? 'Invoice' : 'Receipt'} no: ${inv.number}`, 330, 66, { width: R - 330, align: 'right' })
      .text(`Date: ${istDate(new Date(inv.date))}`, { width: R - 330, align: 'right' })
      .text(tax ? 'Original for recipient' : '', { width: R - 330, align: 'right' });

    let y = Math.max(afterSeller, doc.y) + 14;
    doc.moveTo(L, y).lineTo(R, y).strokeColor(LINE).lineWidth(1).stroke();
    y += 10;

    // Bill to / place of supply
    doc.font('Helvetica-Bold').fontSize(9).fillColor(GREY).text('BILL TO', L, y);
    doc.text('PLACE OF SUPPLY', 330, y, { width: R - 330, align: 'right' });
    const b = inv.buyer;
    doc.font('Helvetica-Bold').fontSize(11).fillColor(NAVY).text(b.company || b.name, L, y + 13, { width: 280 });
    doc.font('Helvetica').fontSize(9).fillColor(NAVY);
    const buyerLines = [b.company ? b.name : null, b.address, [b.city, b.state].filter(Boolean).join(', '), `Phone: ${b.phone}`, b.gstin ? `GSTIN: ${b.gstin}` : 'Unregistered (no GSTIN)'].filter(Boolean) as string[];
    doc.text(buyerLines.join('\n'), L, doc.y + 2, { width: 280 });
    const afterBuyer = doc.y;
    doc.font('Helvetica').fontSize(10).text(inv.placeOfSupply.state ? `${inv.placeOfSupply.state}${inv.placeOfSupply.code ? ` (${inv.placeOfSupply.code})` : ''}` : '-', 330, y + 13, { width: R - 330, align: 'right' });

    // Line items
    y = afterBuyer + 18;
    const cols = [{ t: 'Description', x: L, w: 250 }, { t: 'SAC', x: L + 255, w: 60 }, { t: 'Qty', x: L + 315, w: 40 }, { t: 'Taxable value (Rs.)', x: L + 355, w: W - 355 }];
    doc.rect(L, y, W, 22).fill(NAVY);
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#FFFFFF');
    cols.forEach((c, i) => doc.text(c.t, c.x + 6, y + 7, { width: c.w - 12, align: i === 3 ? 'right' : 'left' }));
    y += 22;
    const period = `Service period ${istDate(new Date(inv.period.from))} to ${istDate(new Date(inv.period.to))}`;
    doc.font('Helvetica').fontSize(10).fillColor(NAVY).text(inv.description, cols[0].x + 6, y + 8, { width: cols[0].w - 12 });
    doc.fontSize(8.5).fillColor(GREY).text(period, cols[0].x + 6, doc.y + 2, { width: cols[0].w - 12 });
    const rowBottom = doc.y + 8;
    doc.fontSize(10).fillColor(NAVY);
    doc.text(inv.sac, cols[1].x + 6, y + 8, { width: cols[1].w - 12 });
    doc.text('1', cols[2].x + 6, y + 8, { width: cols[2].w - 12 });
    doc.text(inr(inv.amounts.base), cols[3].x + 6, y + 8, { width: cols[3].w - 12, align: 'right' });
    y = rowBottom;
    doc.moveTo(L, y).lineTo(R, y).strokeColor(LINE).stroke();

    // Totals
    const totals: [string, string, boolean?][] = [[tax ? 'Taxable value' : 'Plan price', inr(inv.amounts.base)]];
    const gstTotal = inv.amounts.gst ?? inv.amounts.cgst + inv.amounts.sgst + inv.amounts.igst;
    if (!tax) totals.push([`GST @ ${inv.amounts.gstRate}%`, inr(gstTotal)]);
    else if (inv.amounts.igst) totals.push([`IGST @ ${inv.amounts.gstRate}%`, inr(inv.amounts.igst)]);
    else totals.push([`CGST @ ${inv.amounts.gstRate / 2}%`, inr(inv.amounts.cgst)], [`SGST @ ${inv.amounts.gstRate / 2}%`, inr(inv.amounts.sgst)]);
    totals.push(['Total (Rs.)', inr(inv.amounts.total), true]);
    y += 8;
    for (const [label, value, bold] of totals) {
      if (bold) { doc.rect(330, y - 3, R - 330, 22).fill('#FFF4EC'); y += 2; }
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11.5 : 10).fillColor(NAVY);
      doc.text(label, 336, y, { width: 120 });
      doc.text(value, 440, y, { width: R - 446, align: 'right' });
      y += bold ? 24 : 17;
    }
    doc.font('Helvetica').fontSize(9).fillColor(GREY).text('Amount in words', L, y + 4);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(NAVY).text(rupeesInWords(inv.amounts.total), L, doc.y + 2, { width: W });

    // Payment
    y = doc.y + 16;
    doc.font('Helvetica').fontSize(9).fillColor(GREY).text('Payment', L, y);
    doc.fillColor(NAVY).text(`${inv.payment.method === 'CASH' ? 'Cash' : 'PhonePe (online)'}  |  Order ${inv.payment.orderId}${inv.payment.reference ? `  |  Ref ${inv.payment.reference}` : ''}  |  Paid in full`, L, doc.y + 2, { width: W });
    if (tax) doc.fillColor(GREY).text('Reverse charge: No', L, doc.y + 4);

    // Footer
    doc.moveTo(L, 760).lineTo(R, 760).strokeColor(LINE).stroke();
    doc.font('Helvetica').fontSize(8).fillColor(GREY).text(
      tax
        ? 'This is a computer-generated invoice and does not need a signature.'
        : 'This is a payment receipt, not a tax invoice. The seller GSTIN was not set when this payment was received.',
      L, 768, { width: W, align: 'center' },
    );
    doc.end();
  });
