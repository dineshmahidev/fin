import PDFDocument from 'pdfkit';
import type { Response } from 'express';

const NAVY = '#0B1F3A';
const TEAL = '#0D9488';
const SLATE = '#475569';
const LIGHT = '#F1F5F9';

const money = (n: number) => `Rs. ${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dateText = (v: unknown) => {
  if (!v) return '-';
  const d = new Date(v as string);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

function amountInWords(amount: number): string {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (n: number): string => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ' ' + ones[n % 10] : ''}`);
  const three = (n: number): string => `${n >= 100 ? ones[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' : '') : ''}${n % 100 ? two(n % 100) : ''}`;
  const whole = Math.floor(Math.abs(amount));
  const paise = Math.round((Math.abs(amount) - whole) * 100);
  const parts: string[] = [];
  const crore = Math.floor(whole / 10000000);
  const lakh = Math.floor((whole % 10000000) / 100000);
  const thousand = Math.floor((whole % 100000) / 1000);
  const rest = whole % 1000;
  if (crore) parts.push(`${three(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (rest) parts.push(three(rest));
  const rupeeText = parts.length ? parts.join(' ') : 'Zero';
  return `${rupeeText} Rupees${paise ? ` and ${two(paise)} Paise` : ''} Only`;
}

function brandHeader(doc: PDFKit.PDFDocument, title: string, subtitle?: string) {
  doc.rect(0, 0, doc.page.width, 78).fill(NAVY);
  doc.fillColor('#2DD4BF').font('Helvetica-Bold').fontSize(22).text('FinancePro', 40, 24);
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(14).text(title, 200, 26, { width: doc.page.width - 240, align: 'right' });
  if (subtitle) doc.fillColor('#CBD5E1').font('Helvetica').fontSize(9).text(subtitle, 200, 46, { width: doc.page.width - 240, align: 'right' });
  doc.fillColor(NAVY);
}

function kv(doc: PDFKit.PDFDocument, x: number, y: number, label: string, value: string, width = 200) {
  doc.fillColor(SLATE).font('Helvetica').fontSize(8).text(label.toUpperCase(), x, y, { width });
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(10.5).text(value || '-', x, y + 12, { width });
}

function ensureSpace(doc: PDFKit.PDFDocument, y: number, needed: number): number {
  if (y + needed > doc.page.height - 50) {
    doc.addPage({ size: 'A4', margin: 40 });
    return 50;
  }
  return y;
}

export interface PdfColumn {
  key: string;
  label: string;
  width: number;
  align?: 'left' | 'right' | 'center';
}

export function streamTablePdf(
  res: Response,
  filename: string,
  title: string,
  subtitle: string,
  columns: PdfColumn[],
  rows: Record<string, unknown>[],
  summary: { label: string; value: string }[] = []
) {
  const landscape = columns.reduce((s, c) => s + c.width, 0) > 520;
  const doc = new PDFDocument({ size: 'A4', layout: landscape ? 'landscape' : 'portrait', margin: 40, bufferPages: true });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
  doc.pipe(res);
  brandHeader(doc, title, subtitle);
  let y = 100;

  if (summary.length) {
    const colW = (doc.page.width - 80) / Math.min(summary.length, 4);
    summary.slice(0, 4).forEach((s, i) => {
      const x = 40 + i * colW;
      doc.roundedRect(x, y, colW - 8, 48, 6).fill(LIGHT);
      doc.fillColor(SLATE).font('Helvetica').fontSize(7.5).text(s.label.toUpperCase(), x + 10, y + 9, { width: colW - 24 });
      doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(11).text(s.value, x + 10, y + 23, { width: colW - 24 });
    });
    y += 66;
  }

  const drawHead = () => {
    doc.rect(40, y, doc.page.width - 80, 24).fill(NAVY);
    let x = 40;
    for (const c of columns) {
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(7.5).text(c.label.toUpperCase(), x + 6, y + 8, { width: c.width - 12, align: c.align || 'left' });
      x += c.width;
    }
    y += 24;
  };
  drawHead();
  doc.font('Helvetica').fontSize(8.5);
  let rowIndex = 0;
  for (const r of rows) {
    const h = 22;
    if (y + h > doc.page.height - 60) {
      doc.addPage({ size: 'A4', layout: landscape ? 'landscape' : 'portrait', margin: 40 });
      y = 50;
      drawHead();
      doc.font('Helvetica').fontSize(8.5);
    }
    if (rowIndex % 2 === 1) doc.rect(40, y, doc.page.width - 80, h).fill('#F8FAFC');
    let x = 40;
    for (const c of columns) {
      const raw = r[c.key];
      const val = raw === null || raw === undefined ? '-' : String(raw);
      doc.fillColor(NAVY).font('Helvetica').fontSize(8.5).text(val, x + 6, y + 7, { width: c.width - 12, align: c.align || 'left', lineBreak: false, ellipsis: true });
      x += c.width;
    }
    y += h;
    rowIndex++;
  }
  if (!rows.length) {
    doc.fillColor(SLATE).font('Helvetica').fontSize(10).text('No records found for this period.', 40, y + 20, { width: doc.page.width - 80, align: 'center' });
  }
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    doc.fillColor(SLATE).font('Helvetica').fontSize(7.5).text(
      `FinancePro | Generated ${new Date().toLocaleString('en-IN')} | Page ${i + 1} of ${range.count}`,
      40, doc.page.height - 30, { width: doc.page.width - 80, align: 'center', lineBreak: false }
    );
  }
  doc.end();
}

export function streamReceipt(res: Response, payment: any, loan: any, customer: any, branch: any) {
  const doc = new PDFDocument({ size: 'A5', margin: 36 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="receipt-${payment.receipt_no}.pdf"`);
  doc.pipe(res);
  const width = doc.page.width - 72;
  doc.rect(0, 0, doc.page.width, 74).fill(NAVY);
  doc.roundedRect(36, 14, 46, 46, 8).fill('#0078D4');
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(26).text('F', 36, 22, { width: 46, align: 'center' });
  doc.fillColor('#2DD4BF').font('Helvetica-Bold').fontSize(18).text('FinancePro', 90, 18);
  doc.fillColor('#CBD5E1').font('Helvetica').fontSize(8).text(branch?.name || 'Finance company', 90, 40);
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(13).text('PAYMENT RECEIPT', 200, 22, { width: doc.page.width - 236, align: 'right' });
  doc.fillColor('#CBD5E1').font('Helvetica').fontSize(8).text(branch?.name || '', 200, 41, { width: doc.page.width - 236, align: 'right' });
  let y = 88;
  kv(doc, 36, y, 'Receipt number', payment.receipt_no, 200);
  kv(doc, doc.page.width - 220, y, 'Receipt date', dateText(payment.paid_at), 184);
  y += 42;
  kv(doc, 36, y, 'Received from', customer.full_name, 220);
  kv(doc, doc.page.width - 220, y, 'Customer ID', customer.customer_code, 184);
  y += 42;
  kv(doc, 36, y, 'Loan number', `${loan.loan_number} (${loan.loan_type === 'vehicle' ? 'Vehicle RC' : 'Personal'} loan)`, 220);
  kv(doc, doc.page.width - 220, y, 'Payment method', String(payment.method).toUpperCase(), 184);
  y += 44;
  doc.roundedRect(36, y, width, 62, 8).fill('#ECFDF5');
  doc.fillColor(SLATE).font('Helvetica').fontSize(8).text('AMOUNT RECEIVED', 50, y + 11);
  doc.fillColor(TEAL).font('Helvetica-Bold').fontSize(24).text(money(payment.amount), 50, y + 25);
  if (payment.status === 'reversed') {
    doc.fillColor('#B91C1C').font('Helvetica-Bold').fontSize(11).text('REVERSED', doc.page.width - 160, y + 26, { width: 110, align: 'right' });
  }
  y += 78;
  doc.fillColor(NAVY).font('Helvetica').fontSize(8.5).text(`Amount in words: ${amountInWords(payment.amount)}`, 36, y, { width });
  y += 26;
  const rows: [string, string][] = [
    ['Principal component', money(payment.principal_component)],
    ['Interest component', money(payment.interest_component)],
    ['Payment type', payment.payment_type === 'settlement' ? 'Final settlement' : 'Regular instalment'],
    ['Payment status', payment.is_partial ? 'Partial payment' : 'Full payment'],
    ['Due amount', money(payment.due_amount)],
    ['Overdue amount', money(payment.overdue_amount)],
    ['Reference', payment.reference || '-'],
    ['Collected by', payment.collected_by_name || '-'],
    ['Current outstanding principal', money(payment.outstanding_after?.principal ?? loan.outstanding_principal)],
    ['Current outstanding interest', money(payment.outstanding_after?.interest ?? loan.outstanding_interest)],
  ];
  for (const [k, v] of rows) {
    doc.fillColor(SLATE).font('Helvetica').fontSize(9).text(k, 42, y, { width: 160 });
    doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(9).text(v, 210, y, { width: width - 180, align: 'right' });
    doc.moveTo(36, y + 15).lineTo(doc.page.width - 36, y + 15).strokeColor('#E2E8F0').lineWidth(0.6).stroke();
    y += 21;
  }
  if (payment.status === 'reversed' && payment.reversal_reason) {
    y += 6;
    doc.fillColor('#B91C1C').font('Helvetica').fontSize(8).text(`Reversal reason: ${payment.reversal_reason}`, 36, y, { width });
  }
  doc.fillColor(SLATE).font('Helvetica-Oblique').fontSize(7.5).text('This is a computer-generated receipt. Please retain it for your records.', 36, doc.page.height - 48, { width, align: 'center' });
  doc.end();
}

export function streamSettlementStatement(res: Response, loan: any) {
  const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="settlement-${loan.loan_number}.pdf"`);
  doc.pipe(res);
  brandHeader(doc, 'LOAN SETTLEMENT STATEMENT', `${loan.loan_number} | ${loan.branch?.name || ''}`);
  let y = 98;
  kv(doc, 40, y, 'Customer', loan.customer.full_name, 240);
  kv(doc, 300, y, 'Customer ID', loan.customer.customer_code, 120);
  kv(doc, 450, y, 'Statement date', dateText(new Date()), 100);
  y += 40;
  kv(doc, 40, y, 'Loan type', loan.loan_type === 'vehicle' ? 'Vehicle RC loan' : 'Personal loan', 160);
  kv(doc, 210, y, 'Loan start date', dateText(loan.start_date), 130);
  kv(doc, 350, y, 'Loan status', String(loan.status).toUpperCase(), 100);
  kv(doc, 460, y, 'Interest rate (per year)', `${loan.interest_rate}% ${loan.interest_method === 'flat' ? 'flat' : 'reducing'}`, 95);
  y += 40;
  if (loan.vehicle) {
    kv(doc, 40, y, 'Vehicle', `${loan.vehicle.registration_number} | ${loan.vehicle.vehicle_type} | Owner: ${loan.vehicle.owner_name}`, 300);
    kv(doc, 350, y, 'RC verification', loan.vehicle.rc_verified ? 'Verified' : 'Pending', 100);
    kv(doc, 460, y, 'Valuation', money(loan.vehicle.valuation), 95);
    y += 40;
  }
  y += 6;
  doc.roundedRect(40, y, doc.page.width - 80, 134, 8).fill('#F8FAFC').strokeColor('#E2E8F0').lineWidth(1).stroke();
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(11).text('Settlement summary', 56, y + 14);
  const lines: [string, string, boolean?][] = [
    ['Original principal', money(loan.principal)],
    ['Total interest for the term', money(loan.total_interest)],
    ['Total payable', money(loan.total_payable)],
    ['Total paid (net of reversals)', money(loan.total_paid)],
    ['Outstanding principal', money(loan.outstanding_principal)],
    ['Outstanding interest', money(loan.outstanding_interest)],
    ['TOTAL SETTLEMENT AMOUNT', money(loan.settlement_amount), true],
  ];
  let ly = y + 32;
  for (const [k, v, bold] of lines) {
    doc.fillColor(bold ? NAVY : SLATE).font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10.5 : 9).text(k, 58, ly);
    doc.fillColor(bold ? TEAL : NAVY).font('Helvetica-Bold').fontSize(bold ? 11 : 9).text(v, doc.page.width - 250, ly, { width: 190, align: 'right' });
    ly += bold ? 20 : 15;
  }
  y += 154;
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(10).text('Repayment schedule', 40, y);
  y += 18;
  doc.rect(40, y, doc.page.width - 80, 22).fill(NAVY);
  const cols: [string, number, number, 'left' | 'right' | 'center'][] = [
    ['#', 40, 30, 'left'], ['Due date', 70, 85, 'left'], ['Principal', 155, 85, 'right'], ['Interest', 240, 85, 'right'],
    ['Total due', 325, 90, 'right'], ['Paid', 415, 75, 'right'], ['Balance', 490, 65, 'right'],
  ];
  for (const [label, x, w, align] of cols) doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8).text(label, x + 6, y + 7, { width: w - 12, align });
  y += 22;
  for (const s of loan.schedule) {
    if (y > doc.page.height - 80) {
      doc.addPage({ size: 'A4', margin: 40 });
      y = 50;
      doc.rect(40, y, doc.page.width - 80, 22).fill(NAVY);
      for (const [label, x, w, align] of cols) doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8).text(label, x + 6, y + 7, { width: w - 12, align });
      y += 22;
    }
    doc.fillColor(NAVY).font('Helvetica').fontSize(8);
    doc.text(String(s.installment_no), 46, y + 5, { width: 24 });
    doc.text(dateText(s.due_date), 76, y + 5, { width: 73 });
    doc.text(money(s.principal_due), 161, y + 5, { width: 73, align: 'right' });
    doc.text(money(s.interest_due), 246, y + 5, { width: 73, align: 'right' });
    doc.text(money(s.total_due), 331, y + 5, { width: 78, align: 'right' });
    doc.text(money(s.principal_paid + s.interest_paid), 421, y + 5, { width: 63, align: 'right' });
    doc.text(money(s.balance), 496, y + 5, { width: 53, align: 'right' });
    doc.moveTo(40, y + 17).lineTo(doc.page.width - 40, y + 17).strokeColor('#E2E8F0').lineWidth(0.5).stroke();
    y += 18;
  }
  y = ensureSpace(doc, y + 12, 70);
  doc.fillColor(SLATE).font('Helvetica').fontSize(8).text(
    'This statement is generated from the FinancePro loan ledger. Figures include only posted payments and exclude reversed payments. ' +
    'Interest is calculated on a transparent basis using the method shown above. Please contact the branch for any discrepancy before settlement.',
    40, y + 10, { width: doc.page.width - 80 }
  );
  doc.fillColor(SLATE).font('Helvetica-Oblique').fontSize(7.5).text(`Generated ${new Date().toLocaleString('en-IN')}`, 40, doc.page.height - 30, { width: doc.page.width - 80, align: 'center' });
  doc.end();
}
