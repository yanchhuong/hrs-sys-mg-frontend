/**
 * v-template-book — the "Book" invoice layout: a shop's carbon-copy
 * invoice book, printed. The shop name large and centred in Moul with a
 * tagline under it, a payment QR in each top corner, the bilingual
 * title, then a numbered grid filled with empty rows down to the
 * total — the page reads like a sheet torn from the book, with this
 * invoice's lines written in.
 *
 * Pure: everything arrives already worked out (BookInvoiceData), so the
 * print (Invoices.tsx PrintTaxInvoice) and the template editor's preview
 * draw the same thing. The mobile app keeps an identical copy
 * (hrs-pro-appl src/components/print/BookInvoiceBody.tsx) — change both.
 *
 * Laid out for the A4 column the print root gives every template
 * (210 mm, 14 mm padding); A5 prints the same page scaled. Block display
 * only — WebKit misplaces grid children in a paginated flex column.
 */

import type { CSSProperties } from 'react';

export interface BookInvoiceData {
  /** Company logo, centred above the shop name; omitted → no logo.
   *  size is CSS px (the template's logo size), grown in print by
   *  --logo-scale like the standard layout's logo. */
  logo?: { src: string; size: number; shape: 'circle' | 'square' | 'rectangle' };
  /** Large centred name, in Moul. */
  shopName: string;
  /** One line under the name: what the shop sells. */
  tagline?: string;
  /** Ink colour of the printed form: rules, labels, the name. */
  accent: string;
  /** Payment QR images for the top corners — left, then right. */
  qrs: { src: string; caption?: string }[];
  address?: string;
  phone?: string;
  title: { kh: string; en: string };
  docNo: string;
  /** Issue date, as printed beside the number. */
  dateText: string;
  /** Written in under Buyer, by name only. */
  customer?: string;
  /** Who made the invoice — written in under Seller. */
  seller?: string;
  lines: { name: string; qty: string; unitPrice: string; amount: string }[];
  /** Right-aligned under the grid; the last bold row is the total. */
  totals: { label: string; value: string; bold?: boolean }[];
  /** "ថ្ងៃទី … ខែ … ឆ្នាំ …" — the issue date written into the book's line. */
  dateParts: { d: string; m: string; y: string };
  showBuyer: boolean;
  showSeller: boolean;
}

/** Numbered rows on the sheet: the book's page, the lines written in
 *  first. More lines than this run on to the next sheet. A logo above
 *  the shop name takes the height of BOOK_ROWS_LOGO_LESS rows. */
export const BOOK_ROWS = 15;
const BOOK_ROWS_LOGO_LESS = 3;

const MOUL = "'Khmer OS Muol Light', 'Moul', 'Battambang', 'Noto Sans Khmer', serif";
/** Even-width digits. Not fontVariantNumeric 'tabular-nums': the print and
 *  preview styles shrink any element styled with that (the VAT TIN boxes). */
const NUM: CSSProperties = { fontFeatureSettings: '"tnum" 1', whiteSpace: 'nowrap' };

/** The shop name's size for one line: 40px for a short name, smaller as
 *  it grows (by letters — Khmer marks don't widen it), never under 20px. */
function shopNameSize(name: string): number {
  const letters = [...name].filter(ch => !/[\u17B4-\u17D3\u17DD]/.test(ch)).length;
  return letters <= 10 ? 40 : Math.max(20, Math.round(400 / letters));
}

function QrSlot({ q, accent, align }: { q?: { src: string; caption?: string }; accent: string; align: 'left' | 'right' }) {
  return (
    <div style={{ width: '34mm', flexShrink: 0, textAlign: align }}>
      {q && (
        <>
          {q.caption && (
            <div style={{ fontSize: '9px', color: accent, fontWeight: 600, lineHeight: '13px', marginBottom: '2px', whiteSpace: 'nowrap' }}>
              {q.caption}
            </div>
          )}
          <img src={q.src} alt="QR" style={{ width: '26mm', height: '26mm', objectFit: 'contain', display: 'inline-block' }} />
        </>
      )}
    </div>
  );
}

export function BookInvoiceBody({ d }: { d: BookInvoiceData }) {
  const ink = d.accent;
  const line = `1px solid ${ink}`;
  const cell: CSSProperties = { borderTop: line, borderLeft: line, padding: '0 6px', height: '7.6mm', fontSize: '10px', verticalAlign: 'middle' };
  const head: CSSProperties = { ...cell, height: 'auto', padding: '4px 4px', textAlign: 'center', color: ink, verticalAlign: 'middle' };
  const rows = Math.max(d.logo ? BOOK_ROWS - BOOK_ROWS_LOGO_LESS : BOOK_ROWS, d.lines.length);
  const cols: { kh: string; en: string; width: string }[] = [
    { kh: 'ល.រ', en: 'Nº', width: '8%' },
    { kh: 'ឈ្មោះទំនិញ', en: 'Name of Goods', width: '44%' },
    { kh: 'ចំនួន', en: 'Quantity', width: '13%' },
    { kh: 'តំលៃរាយ', en: 'Unit Price', width: '16%' },
    { kh: 'តំលៃសរុប', en: 'Amount', width: '19%' },
  ];

  return (
    <div className="book-invoice" style={{ display: 'block' }}>
      {/* Header: QR · shop name + tagline · QR */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '4mm' }}>
        <QrSlot q={d.qrs[0]} accent={ink} align="left" />
        <div style={{ flex: 1, textAlign: 'center', minWidth: 0 }}>
          {d.logo && (() => {
            const sized = (n: number) => `calc(${n}px * var(--logo-scale, 1))`;
            const { size, shape } = d.logo;
            const box: CSSProperties = shape === 'circle' ? { width: sized(size), height: sized(size), borderRadius: 9999 }
              : shape === 'square' ? { width: sized(size), height: sized(size), borderRadius: 4 }
              : { width: 'auto', height: sized(size), maxWidth: sized(Math.round(size * 90 / 40)), borderRadius: 4 };
            return <img src={d.logo.src} alt="" style={{ ...box, objectFit: 'contain', display: 'block', margin: '0 auto 2mm' }} />;
          })()}
          {/* One line, never cut: a longer name prints smaller (40px up to
              ~10 letters, down to 20px). */}
          {/* A flex row centres even a name wider than its column: it spills
              evenly to both sides instead of only to the right. */}
          <div style={{ display: 'flex', justifyContent: 'center' }}>
            <div className="kh-title" style={{
              fontFamily: MOUL, fontSize: `${shopNameSize(d.shopName)}px`, fontWeight: 400, color: ink,
              lineHeight: 1.45, whiteSpace: 'nowrap', flexShrink: 0,
            }}>
              {d.shopName}
            </div>
          </div>
          {!!d.tagline && (
            <div style={{ fontSize: '13px', color: ink, lineHeight: '20px', marginTop: '2px' }}>{d.tagline}</div>
          )}
        </div>
        <QrSlot q={d.qrs[1]} accent={ink} align="right" />
      </div>

      {/* The title row: the shop's address on the left, the title in the
          middle, its phones on the right — both sides centred on
          វិក្កយបត្រ / INVOICE. */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4mm', marginTop: '3mm' }}>
        <div style={{ flex: 1, fontSize: '9px', color: ink, lineHeight: 1.45, minWidth: 0 }}>{d.address}</div>
        <div style={{ textAlign: 'center', flexShrink: 0 }}>
          <div className="kh-title" style={{ fontFamily: MOUL, fontSize: '16px', fontWeight: 400, color: ink, lineHeight: 1.5 }}>{d.title.kh}</div>
          <div style={{ fontSize: '12px', fontWeight: 600, color: ink, letterSpacing: '1px' }}>{d.title.en}</div>
        </div>
        {/* Several numbers stack, one per line, as on the paper book. */}
        <div style={{ flex: 1, textAlign: 'right', fontSize: '12px', fontWeight: 700, color: ink, lineHeight: 1.35, minWidth: 0 }}>
          {(d.phone ?? '').split(/\s*[\/,;]\s*/).filter(Boolean).map((n, k) => <div key={k} style={NUM}>{n}</div>)}
        </div>
      </div>

      {/* Number · date */}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '4mm', margin: '3mm 0 2mm', fontSize: '11px' }}>
        <div style={{ whiteSpace: 'nowrap' }}>
          <span style={{ color: ink }}>លេខ / No: </span><span style={{ fontWeight: 600, fontFamily: 'monospace' }}>{d.docNo}</span>
        </div>
        <div style={{ whiteSpace: 'nowrap' }}>
          <span style={{ color: ink }}>កាលបរិច្ឆេទ / Date: </span><span style={{ fontWeight: 600, ...NUM }}>{d.dateText}</span>
        </div>
      </div>

      {/* The book's grid — this invoice's lines, then empty numbered rows. */}
      <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed', borderRight: line, borderBottom: line }}>
        <colgroup>{cols.map(c => <col key={c.en} style={{ width: c.width }} />)}</colgroup>
        <thead>
          <tr>
            {cols.map(c => (
              <th key={c.en} style={head}>
                <div style={{ fontSize: '10px', lineHeight: '14px', fontWeight: 600 }}>{c.kh}</div>
                <div style={{ fontSize: '10px', lineHeight: '13px', fontWeight: 400 }}>{c.en}</div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, i) => {
            const l = d.lines[i];
            return (
              <tr key={i}>
                <td style={{ ...cell, textAlign: 'center', color: ink, ...NUM }}>{i + 1}</td>
                <td style={{ ...cell, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{l?.name}</td>
                <td style={{ ...cell, textAlign: 'right', ...NUM }}>{l?.qty}</td>
                <td style={{ ...cell, textAlign: 'right', ...NUM }}>{l?.unitPrice}</td>
                <td style={{ ...cell, textAlign: 'right', ...NUM }}>{l?.amount}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {/* Date line + totals: the foot of the book's page. */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '6mm', marginTop: '3mm', breakInside: 'avoid' }}>
        <div style={{ fontSize: '12px', color: ink, paddingTop: '4px', whiteSpace: 'nowrap' }}>
          ថ្ងៃទី <b style={{ color: '#000', ...NUM }}>{d.dateParts.d}</b> ខែ <b style={{ color: '#000', ...NUM }}>{d.dateParts.m}</b> ឆ្នាំ <b style={{ color: '#000', ...NUM }}>{d.dateParts.y}</b>
        </div>
        <table style={{ borderCollapse: 'separate', borderSpacing: 0, width: '45%' }}>
          <tbody>
            {d.totals.map((t, i) => (
              <tr key={i}>
                <td style={{ fontSize: t.bold ? '12px' : '11px', fontWeight: t.bold ? 700 : 400, color: ink, textAlign: 'right', padding: '2px 8px', whiteSpace: 'nowrap' }}>{t.label}</td>
                <td style={{
                  fontSize: t.bold ? '14px' : '12px', fontWeight: t.bold ? 700 : 400, textAlign: 'right', padding: '3px 6px',
                  border: line, borderTop: i === 0 ? line : 'none', minWidth: '30mm', ...NUM,
                }}>{t.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {(d.showBuyer || d.showSeller || !!d.customer) && (
        <div className="book-signatures" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: '6mm', fontSize: '12px', color: ink, breakInside: 'avoid' }}>
          {/* The customer is written in under Buyer, as on the paper book. */}
          <div style={{ width: '40%', textAlign: 'center' }}>
            {d.showBuyer && <div>អ្នកទិញ / Buyer</div>}
            {!!d.customer && (
              <div style={{ color: '#000', fontSize: '12px', fontWeight: 700, lineHeight: 1.4, marginTop: '1mm' }}>{d.customer}</div>
            )}
            {d.showBuyer && (<><div style={{ height: d.customer ? '8mm' : '14mm' }} /><div style={{ borderTop: `1px dotted ${ink}` }} /></>)}
          </div>
          <div style={{ width: '40%', textAlign: 'center' }}>
            {d.showSeller && <div>អ្នកលក់ / Seller</div>}
            {d.showSeller && !!d.seller && (
              <div style={{ color: '#000', fontSize: '12px', fontWeight: 700, lineHeight: 1.4, marginTop: '1mm' }}>{d.seller}</div>
            )}
            {d.showSeller && (<><div style={{ height: d.seller ? '8mm' : '14mm' }} /><div style={{ borderTop: `1px dotted ${ink}` }} /></>)}
          </div>
        </div>
      )}
    </div>
  );
}
