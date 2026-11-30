import type { jsPDF as JsPDF } from 'jspdf';

/** One purchased item on a receipt (plan, rent month, deposit, etc.). */
export interface ReceiptLineItem {
  description: string;
  detail?: string;
  amount: number;
}

export interface ReceiptPdfInput {
  title: string;
  receiptNumber: string;
  issuedAt?: string | null;
  billedTo: { name: string; email?: string | null; extra?: string[] };
  items: ReceiptLineItem[];
  meta?: Array<[label: string, value: string]>;
  status?: string;
  footerNote?: string;
  fileName: string;
}

const BRAND: [number, number, number] = [109, 40, 217]; // violet-700
const INK: [number, number, number] = [24, 24, 27];
const MUTED: [number, number, number] = [113, 113, 122];
const LINE: [number, number, number] = [228, 228, 231];

const kes = (amount: number) => `KES ${Math.round(Number(amount) || 0).toLocaleString('en-KE')}`;
const longDate = (value?: string | null) =>
  value ? new Date(value).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

let logoPromise: Promise<string | null> | null = null;
function loadLogo() {
  // Same mark as the app sidebar and emails (not the retired building logo).
  logoPromise ??= fetch('/bomalog.png')
    .then((res) => (res.ok ? res.blob() : null))
    .then(
      (blob) =>
        blob &&
        new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        }),
    )
    .catch(() => null);
  return logoPromise;
}

function drawHeader(doc: JsPDF, logo: string | null, title: string) {
  const width = doc.internal.pageSize.getWidth();
  doc.setFillColor(...BRAND);
  doc.rect(0, 0, width, 6, 'F');
  if (logo) doc.addImage(logo, 'PNG', 18, 14, 17, 17);
  doc.setFont('times', 'normal');
  doc.setFontSize(20);
  doc.setTextColor(...INK);
  doc.text('myboma', logo ? 39 : 18, 25);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...MUTED);
  doc.text('Property management, made simple', logo ? 39 : 18, 30);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(...BRAND);
  doc.text(title.toUpperCase(), width - 18, 25, { align: 'right' });
}

/** Builds a branded MyBoma PDF receipt and triggers a download. */
export async function downloadReceiptPdf(input: ReceiptPdfInput) {
  const [{ jsPDF }, logo] = await Promise.all([import('jspdf'), loadLogo()]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const left = 18;
  const right = width - 18;

  drawHeader(doc, logo, input.title);

  // Receipt facts + billed to
  let y = 46;
  doc.setDrawColor(...LINE);
  doc.line(left, y - 6, right, y - 6);
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  doc.setFont('helvetica', 'bold');
  doc.text('BILLED TO', left, y);
  doc.text('RECEIPT NO.', 120, y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(...INK);
  const billed = [input.billedTo.name, input.billedTo.email, ...(input.billedTo.extra ?? [])].filter(Boolean) as string[];
  billed.forEach((line, i) => doc.text(line, left, y + 6 + i * 5));
  doc.text(input.receiptNumber, 120, y + 6);
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  doc.setFont('helvetica', 'bold');
  doc.text('DATE ISSUED', 120, y + 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(...INK);
  doc.text(longDate(input.issuedAt ?? new Date().toISOString()), 120, y + 20);
  if (input.status) {
    const label = input.status.toUpperCase();
    doc.setFontSize(8);
    doc.setFont('helvetica', 'bold');
    const w = doc.getTextWidth(label) + 8;
    doc.setFillColor(237, 233, 254);
    doc.roundedRect(right - w, y - 4, w, 7, 2, 2, 'F');
    doc.setTextColor(...BRAND);
    doc.text(label, right - w / 2, y + 0.8, { align: 'center' });
  }

  // Line items
  y = Math.max(y + 32, y + 10 + billed.length * 5);
  doc.setFillColor(244, 244, 245);
  doc.rect(left, y, right - left, 8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  doc.text('#', left + 3, y + 5.3);
  doc.text('ITEM', left + 12, y + 5.3);
  doc.text('AMOUNT', right - 3, y + 5.3, { align: 'right' });
  y += 8;

  let total = 0;
  input.items.forEach((item, index) => {
    if (y > height - 60) {
      doc.addPage();
      drawHeader(doc, logo, input.title);
      y = 46;
    }
    total += Number(item.amount) || 0;
    const descLines = doc.splitTextToSize(item.description, right - left - 60) as string[];
    const detailLines = item.detail ? (doc.splitTextToSize(item.detail, right - left - 60) as string[]) : [];
    const rowHeight = 6 + descLines.length * 4.5 + detailLines.length * 4;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...MUTED);
    doc.text(String(index + 1), left + 3, y + 6);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(...INK);
    doc.text(descLines, left + 12, y + 6);
    if (detailLines.length) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(...MUTED);
      doc.text(detailLines, left + 12, y + 6 + descLines.length * 4.5);
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(...INK);
    doc.text(kes(item.amount), right - 3, y + 6, { align: 'right' });
    y += rowHeight;
    doc.setDrawColor(...LINE);
    doc.line(left, y, right, y);
  });

  // Total
  y += 4;
  doc.setFillColor(...BRAND);
  doc.roundedRect(right - 80, y, 80, 12, 2, 2, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('TOTAL PAID', right - 76, y + 7.8);
  doc.setFontSize(12);
  doc.text(kes(total), right - 4, y + 8, { align: 'right' });
  y += 22;

  // Payment details
  if (input.meta?.length) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text('PAYMENT DETAILS', left, y);
    y += 6;
    input.meta.forEach(([label, value]) => {
      if (y > height - 30) {
        doc.addPage();
        drawHeader(doc, logo, input.title);
        y = 46;
      }
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(...MUTED);
      doc.text(label, left, y);
      doc.setTextColor(...INK);
      doc.text(String(value || '—'), left + 45, y);
      y += 5.5;
    });
  }

  // Footer on every page
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(...LINE);
    doc.line(left, height - 22, right, height - 22);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text(input.footerNote || 'Thank you for using myboma. This is a computer-generated receipt and needs no signature.', left, height - 16);
    doc.text('myboma.org', left, height - 11);
    doc.text(`Page ${p} of ${pages}`, right, height - 11, { align: 'right' });
  }

  doc.save(input.fileName.endsWith('.pdf') ? input.fileName : `${input.fileName}.pdf`);
}
