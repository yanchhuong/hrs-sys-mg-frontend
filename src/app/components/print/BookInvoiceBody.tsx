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
  /** The template's paper: 'A5' prints the compact book sizes, 'A4' the
   *  standard ones (BOOK_SIZES). */
  size: 'A4' | 'A5';
  /** Company logo, centred above the shop name; omitted → no logo.
   *  size is CSS px (the template's logo size), grown in print by
   *  --logo-scale like the standard layout's logo. */
  logo?: { src: string; size: number; shape: 'circle' | 'square' | 'rectangle' };
  /** Centred name: Moul when it is Khmer, bold body type otherwise. */
  shopName: string;
  /** The company's legal name, under the shop name (skipped when it is
   *  the same text). */
  legalName?: string;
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
  /** Draw the empty numbered rows down to the paper's row count (the
   *  template preview). The print leaves it off: only the invoice's own
   *  lines are listed, so it stays on one sheet up to that count. */
  fillRows?: boolean;
}

/**
 * Sizes per paper. A5 is the compact book (17 rows; with a logo the rows
 * get shorter, rowWithLogo). A4 uses the Standard layout's 12px, which
 * sets its row height, so a logo takes rows instead: 23, or 21 with one.
 * Both lay out on the same A4 column the print root gives (A5 prints it
 * scaled to the sheet), each filling one sheet. Font px are CSS px before
 * the print's text enlargement (Invoices.tsx / lib/print.web.ts largerText): sizes in its
 * list (9, 10, 11, 12, 14, 15, 18, 20) print 1.69x; 16 does not. The
 * company name (nameEn / nameKh) grows by --book-text-scale instead, the
 * same 1.69x for any px, so 18 (English) and 24 (Khmer) keep their ratio.
 */
export const BOOK_SIZES = {
  A5: {
    nameEn: 18, nameKh: 24, titleKh: 16, titleEn: 12, text: 10, caption: 10, table: 10, headKh: 10, headKhLine: 15,
    legalEn: 10, legalKh: 11, qr: '28mm', qrSlot: '30mm', row: '9.2mm', rowWithLogo: '8.2mm', rows: 17, rowsWithLogo: 17,
  },
  A4: {
    nameEn: 18, nameKh: 24, titleKh: 20, titleEn: 14, text: 12, caption: 12, table: 12, headKh: 12, headKhLine: 15,
    legalEn: 12, legalKh: 14, qr: '31.2mm', qrSlot: '34mm', row: '5.6mm', rowWithLogo: '5.6mm', rows: 23, rowsWithLogo: 21,
  },
} as const;

const MOUL = "'Khmer OS Muol Light', 'Moul', 'Battambang', 'Noto Sans Khmer', serif";
const BODY = "'Battambang', 'Noto Sans Khmer', system-ui, sans-serif";
const KHMER = /[\u1780-\u17FF\u19E0-\u19FF]/;
/** Even-width digits. Not fontVariantNumeric 'tabular-nums': the print and
 *  preview styles shrink any element styled with that (the VAT TIN boxes). */
const NUM: CSSProperties = { fontFeatureSettings: '"tnum" 1', whiteSpace: 'nowrap' };
const px = (n: number) => `${n}px`;

function QrSlot({ q, accent, align, z }: {
  q?: { src: string; caption?: string }; accent: string; align: 'left' | 'right'; z: typeof BOOK_SIZES[keyof typeof BOOK_SIZES];
}) {
  return (
    <div style={{ width: z.qrSlot, flexShrink: 0, textAlign: align }}>
      {q && (
        // The QR and the bank's name centred under it, as one block that
        // keeps to its corner.
        <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', verticalAlign: 'top' }}>
          <img src={q.src} alt="QR" style={{ width: z.qr, height: z.qr, objectFit: 'contain', display: 'block' }} />
          {q.caption && (
            <div style={{ fontSize: px(z.caption), color: accent, fontWeight: 600, lineHeight: '12px', marginTop: '1px', whiteSpace: 'nowrap', textAlign: 'center' }}>
              {q.caption}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function BookInvoiceBody({ d }: { d: BookInvoiceData }) {
  const z = BOOK_SIZES[d.size] ?? BOOK_SIZES.A4;
  const ink = d.accent;
  const line = `1px solid ${ink}`;
  const text = px(z.text);
  const cell: CSSProperties = { borderTop: line, borderLeft: line, padding: '0 6px', height: d.logo ? z.rowWithLogo : z.row, fontSize: px(z.table), lineHeight: 1.05, verticalAlign: 'middle' };
  const head: CSSProperties = { ...cell, height: 'auto', lineHeight: undefined, padding: '4px 4px', textAlign: 'center', color: ink, verticalAlign: 'middle' };
  const rows = d.fillRows ? Math.max(d.logo ? z.rowsWithLogo : z.rows, d.lines.length) : d.lines.length;
  const nameKh = KHMER.test(d.shopName);
  const legal = (d.legalName ?? '').trim();
  const showLegal = !!legal && legal !== d.shopName.trim();
  const legalKh = KHMER.test(legal);
  const cols: { kh: string; en: string; width: string }[] = [
    { kh: 'ល.រ', en: 'Nº', width: '8%' },
    { kh: 'ឈ្មោះទំនិញ', en: 'Name of Goods', width: '44%' },
    { kh: 'ចំនួន', en: 'Quantity', width: '13%' },
    { kh: 'តំលៃរាយ', en: 'Unit Price', width: '16%' },
    { kh: 'តំលៃសរុប', en: 'Amount', width: '19%' },
  ];

  return (
    <div className="book-invoice" style={{ display: 'block' }}>
      {/* Header: QR · logo, shop name, legal name, tagline · QR */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '4mm' }}>
        <QrSlot q={d.qrs[0]} accent={ink} align="left" z={z} />
        <div style={{ flex: 1, textAlign: 'center', minWidth: 0 }}>
          {d.logo && (() => {
            const sized = (n: number) => `calc(${n}px * var(--logo-scale, 1))`;
            const { size, shape } = d.logo;
            const box: CSSProperties = shape === 'circle' ? { width: sized(size), height: sized(size), borderRadius: 9999 }
              : shape === 'square' ? { width: sized(size), height: sized(size), borderRadius: 4 }
              : { width: 'auto', height: sized(size), maxWidth: sized(Math.round(size * 90 / 40)), borderRadius: 4 };
            return <img src={d.logo.src} alt="" style={{ ...box, objectFit: 'contain', display: 'block', margin: '0 auto 2mm' }} />;
          })()}
          {/* Bold, one line; Moul for a Khmer name. A flex row centres even
              a name wider than its column: it spills evenly to both sides. */}
          <div style={{ display: 'flex', justifyContent: 'center' }}>
            <div className={nameKh ? 'kh-title' : undefined} style={{
              fontFamily: nameKh ? MOUL : BODY, fontSize: `calc(${nameKh ? z.nameKh : z.nameEn}px * var(--book-text-scale, 1))`, fontWeight: 700, color: ink,
              lineHeight: 1.45, whiteSpace: 'nowrap', flexShrink: 0,
            }}>
              {d.shopName}
            </div>
          </div>
          {showLegal && (
            <div style={{ fontFamily: BODY, fontSize: px(legalKh ? z.legalKh : z.legalEn), color: ink, lineHeight: 1.4, marginTop: '1mm' }}>{legal}</div>
          )}
          {!!d.tagline && (
            <div style={{ fontSize: text, color: ink, lineHeight: '15px', marginTop: '2px' }}>{d.tagline}</div>
          )}
        </div>
        <QrSlot q={d.qrs[1]} accent={ink} align="right" z={z} />
      </div>

      {/* The title row: the shop's address on the left, the title in the
          middle, its phones on the right — both sides centred on
          វិក្កយបត្រ / INVOICE. The address prints a size smaller. */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4mm', marginTop: '2mm' }}>
        <div style={{ flex: 1, fontSize: px(d.size === 'A5' ? 9 : 10), color: ink, lineHeight: 1.45, minWidth: 0, whiteSpace: 'pre-line' }}>{d.address}</div>
        <div style={{ textAlign: 'center', flexShrink: 0 }}>
          <div className="kh-title" style={{ fontFamily: MOUL, fontSize: px(z.titleKh), fontWeight: 400, color: ink, lineHeight: 1.5 }}>{d.title.kh}</div>
          <div style={{ fontSize: px(z.titleEn), fontWeight: 600, color: ink, letterSpacing: '1px' }}>{d.title.en}</div>
        </div>
        {/* Several numbers stack, one per line, as on the paper book. */}
        <div style={{ flex: 1, textAlign: 'right', fontSize: text, fontWeight: 700, color: ink, lineHeight: 1.35, minWidth: 0 }}>
          {(d.phone ?? '').split(/\s*[\/,;|\n]\s*/).filter(Boolean).map((n, k) => <div key={k} style={NUM}>{n}</div>)}
        </div>
      </div>

      {/* Number · date */}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '4mm', margin: '2mm 0 1.5mm', fontSize: text }}>
        <div style={{ whiteSpace: 'nowrap' }}>
          <span style={{ color: ink }}>លេខ / No: </span><span style={{ fontWeight: 600, fontFamily: 'monospace' }}>{d.docNo}</span>
        </div>
        <div style={{ whiteSpace: 'nowrap' }}>
          <span style={{ color: ink }}>កាលបរិច្ឆេទ / Date: </span><span style={{ fontWeight: 600, ...NUM }}>{d.dateText}</span>
        </div>
      </div>

      {/* The book's grid — this invoice's lines (then, in the preview, empty numbered rows). */}
      <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed', borderRight: line, borderBottom: line }}>
        <colgroup>{cols.map(c => <col key={c.en} style={{ width: c.width }} />)}</colgroup>
        <thead>
          <tr>
            {cols.map(c => (
              <th key={c.en} style={head}>
                <div style={{ fontSize: px(z.headKh), lineHeight: px(z.headKhLine), fontWeight: 600 }}>{c.kh}</div>
                <div style={{ fontSize: '9px', lineHeight: '12px', fontWeight: 400 }}>{c.en}</div>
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
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '6mm', marginTop: '2mm', breakInside: 'avoid' }}>
        <div style={{ fontSize: text, color: ink, paddingTop: '4px', whiteSpace: 'nowrap' }}>
          ថ្ងៃទី <b style={{ color: '#000', ...NUM }}>{d.dateParts.d}</b> ខែ <b style={{ color: '#000', ...NUM }}>{d.dateParts.m}</b> ឆ្នាំ <b style={{ color: '#000', ...NUM }}>{d.dateParts.y}</b>
        </div>
        <table style={{ borderCollapse: 'separate', borderSpacing: 0, width: '45%' }}>
          <tbody>
            {d.totals.map((t, i) => (
              <tr key={i}>
                <td style={{ fontSize: text, fontWeight: t.bold ? 700 : 400, color: ink, textAlign: 'right', padding: '2px 8px', whiteSpace: 'nowrap' }}>{t.label}</td>
                <td style={{
                  fontSize: text, fontWeight: t.bold ? 700 : 400, textAlign: 'right', padding: '3px 6px',
                  border: line, borderTop: i === 0 ? line : 'none', minWidth: '30mm', ...NUM,
                }}>{t.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Buyer and Seller: label, name (the customer; who made the
          invoice) and a dotted line under it. Each shows when it has a name or its
          template signature switch is on. A walk-in sale (no customer, or
          POS's "Walk-in" customer) leaves the Buyer name blank. */}
      {(() => {
        const walkIn = !d.customer || /^walk[\s-]?in$/i.test(d.customer.trim());
        const people = [
          { label: 'អ្នកទិញ / Buyer', name: walkIn ? undefined : d.customer, show: d.showBuyer || !!d.customer },
          { label: 'អ្នកលក់ / Seller', name: d.seller, show: d.showSeller || !!d.seller },
        ];
        return people.some(p => p.show) && (
        <div className="book-signatures" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: '2mm', fontSize: text, color: ink, breakInside: 'avoid' }}>
          {people.map(p => (
            <div key={p.label} style={{ width: '40%', textAlign: 'center' }}>
              {p.show && <div>{p.label}</div>}
              {p.show && (
                // Blank keeps the line's height, so Buyer and Seller stay level.
                <div style={{ color: '#000', fontSize: text, fontWeight: 700, lineHeight: 1.4, marginTop: '1mm', minHeight: '1.4em' }}>{p.name ?? ''}</div>
              )}
              {/* A dotted line under the name, as in a paper invoice book. */}
              {p.show && (
                <div aria-hidden style={{ lineHeight: 1, letterSpacing: '1px', whiteSpace: 'nowrap', overflow: 'hidden' }}>
                  ...........................................
                </div>
              )}
            </div>
          ))}
        </div>
        );
      })()}
    </div>
  );
}
