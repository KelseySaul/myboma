import type { jsPDF as JsPDF } from 'jspdf';
import type { AgencyBrand, AgencyLandlordDetail } from '../../lib/api';
import { resolveMediaUrl } from '../../lib/fileUrl';
import { monthLabel } from './agencyQueries';

/**
 * Monthly owner statement PDF in the agency's own brand (name, logo and colour when set),
 * built with jsPDF like the receipts in lib/receiptPdf.ts.
 */

type Rgb = [number, number, number];

const DEFAULT_BRAND: Rgb = [91, 33, 182]; // #5B21B6
const INK: Rgb = [24, 24, 27];
const MUTED: Rgb = [113, 113, 122];
const LINE: Rgb = [228, 228, 231];

const kes = (amount: number) => `KSh ${Math.round(Number(amount) || 0).toLocaleString('en-KE')}`;

const hexToRgb = (hex?: string | null): Rgb | null => {
  const value = hex?.trim().replace('#', '') ?? '';
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
};

/** Loads a logo as a PNG data URL (via canvas, so WebP uploads work too). Null if it can't load. */
function loadLogo(url: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || 256;
        canvas.height = img.naturalHeight || 256;
        canvas.getContext('2d')?.drawImage(img, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export async function downloadOwnerStatementPdf(input: {
  detail: AgencyLandlordDetail;
  agencyName: string;
  brand: AgencyBrand | null;
}) {
  const { detail, brand } = input;
  const agencyName = brand?.name || input.agencyName;
  const color = hexToRgb(brand?.brandPrimaryColor) ?? DEFAULT_BRAND;
  const [{ jsPDF }, logo] = await Promise.all([
    import('jspdf'),
    brand?.brandLogoUrl ? loadLogo(resolveMediaUrl(brand.brandLogoUrl)) : Promise.resolve(null),
  ]);
  const doc: JsPDF = new jsPDF({ unit: 'mm', format: 'a4' });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const left = 18;
  const right = width - 18;
  const period = monthLabel(detail.month);
  const s = detail.statement;
  const fee = detail.landlord.managementFeePercent;

  const header = () => {
    doc.setFillColor(...color);
    doc.rect(0, 0, width, 6, 'F');
    if (logo) doc.addImage(logo, 'PNG', left, 13, 16, 16);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.setTextColor(...INK);
    doc.text(agencyName, logo ? left + 20 : left, 22, { maxWidth: 100 });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...MUTED);
    doc.text('Property management', logo ? left + 20 : left, 27);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(...color);
    doc.text('OWNER STATEMENT', right, 22, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...MUTED);
    doc.text(period, right, 27, { align: 'right' });
  };

  let y = 0;
  const ensureRoom = (needed: number) => {
    if (y + needed > height - 30) {
      doc.addPage();
      header();
      y = 42;
    }
  };

  const label = (text: string, x: number, at: number, align: 'left' | 'right' = 'left') => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text(text.toUpperCase(), x, at, { align });
  };

  const tableHead = (columns: Array<[string, number, 'left' | 'right']>) => {
    ensureRoom(16);
    doc.setFillColor(244, 244, 245);
    doc.rect(left, y, right - left, 8, 'F');
    columns.forEach(([text, x, align]) => label(text, x, y + 5.3, align));
    y += 8;
  };

  const row = (cells: Array<[string, number, 'left' | 'right']>, bold = false) => {
    ensureRoom(8);
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(...INK);
    cells.forEach(([text, x, align]) => doc.text(text, x, y + 5.5, { align, maxWidth: align === 'left' ? 80 : undefined }));
    y += 8;
    doc.setDrawColor(...LINE);
    doc.line(left, y, right, y);
  };

  header();

  // Owner and period
  y = 40;
  doc.setDrawColor(...LINE);
  doc.line(left, y - 4, right, y - 4);
  label('Owner', left, y + 2);
  label('Period', 120, y + 2);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(...INK);
  doc.text(detail.landlord.name, left, y + 8);
  doc.setTextColor(...MUTED);
  doc.text(detail.landlord.email, left, y + 13);
  doc.setTextColor(...INK);
  doc.text(`${detail.from} to ${detail.to}`, 120, y + 8);
  doc.setTextColor(...MUTED);
  doc.text(`Issued ${new Date().toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' })}`, 120, y + 13);
  y += 24;

  // Summary
  label('Summary', left, y);
  y += 3;
  const summary: Array<[string, number, boolean?]> = [
    ['Balance brought forward', s.opening],
    ['Rent collected', s.collected],
    [`Management fee${fee ? ` (${fee}%)` : ''}`, -s.commission],
    ['Expenses', -s.expenses],
    ['Net for the month', s.net, true],
    ['Paid to owner this month', -s.payouts],
  ];
  summary.forEach(([text, amount, bold]) => row([[text, left + 3, 'left'], [kes(amount), right - 3, 'right']], bold));

  y += 4;
  ensureRoom(16);
  doc.setFillColor(...color);
  doc.roundedRect(right - 92, y, 92, 12, 2, 2, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('PAYABLE TO OWNER', right - 88, y + 7.8);
  doc.setFontSize(12);
  doc.text(kes(s.closing), right - 4, y + 8, { align: 'right' });
  y += 22;

  // Rent by unit
  if (s.lines.length) {
    ensureRoom(20);
    label('Rent by unit', left, y);
    y += 3;
    tableHead([
      ['Unit', left + 3, 'left'],
      ['Billed', 120, 'right'],
      ['Collected', 148, 'right'],
      ['Fee', right - 3, 'right'],
    ]);
    s.lines.forEach((line) =>
      row([
        [line.unit, left + 3, 'left'],
        [kes(line.billed), 120, 'right'],
        [kes(line.collected), 148, 'right'],
        [`${kes(line.fee)} (${line.feePercent}%)`, right - 3, 'right'],
      ]),
    );
    y += 8;
  }

  // Expenses
  if (s.expenseLines.length) {
    ensureRoom(20);
    label('Expenses', left, y);
    y += 3;
    tableHead([
      ['Date', left + 3, 'left'],
      ['Description', left + 30, 'left'],
      ['Amount', right - 3, 'right'],
    ]);
    s.expenseLines.forEach((e) =>
      row([
        [e.date, left + 3, 'left'],
        [e.unit ? `${e.description} (${e.unit})` : e.description, left + 30, 'left'],
        [kes(e.amount), right - 3, 'right'],
      ]),
    );
  }

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(...LINE);
    doc.line(left, height - 22, right, height - 22);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text(`Prepared by ${agencyName}. Rent is counted on invoices due in the period. Deposits are not included.`, left, height - 16);
    doc.text('Generated with myboma', left, height - 11);
    doc.text(`Page ${p} of ${pages}`, right, height - 11, { align: 'right' });
  }

  const slug = detail.landlord.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'owner';
  doc.save(`owner-statement-${slug}-${detail.month}.pdf`);
}
