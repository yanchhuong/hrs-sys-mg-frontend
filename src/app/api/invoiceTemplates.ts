import { apiJson, apiVoid } from './client';

/* ================================================================
 * v-invoice-template-mvp — per-tenant invoice / receipt templates.
 * Config is opaque to the BE; the FE owns the shape below.
 * ================================================================ */

export type TemplateKind = 'invoice' | 'receipt';

/** Physical paper size the template targets. A4 / A5 are portrait
 *  full-page prints (Invoice); 58mm / 80mm are POS thermal strips
 *  (Receipt) — the preview + print path use radically different
 *  layouts for the two families. Default: infer from kind
 *  ('invoice' → 'A4', 'receipt' → '80mm'). */
export type PaperSize = 'A4' | 'A5' | '80mm' | '58mm';

/** Config shape the editor writes + the print path reads. Kept
 *  additive on purpose — a new field with a sensible default lets
 *  older rows keep working without a migration.  */
export type LogoPosition = 'left' | 'middle' | 'right';
export type LogoShape    = 'circle' | 'square' | 'rectangle';

/** v-template-book — the page design. 'standard' (default) is the
 *  bilingual tax-invoice letterhead; 'book' is a shop's carbon-copy
 *  invoice book: shop name large in Moul, payment QRs in the top
 *  corners, a numbered grid filled to the foot of the page. */
export type TemplateLayout = 'standard' | 'book';
export interface TemplateConfig {
  /** Omitted → 'standard', so every existing template prints as before. */
  layout?: TemplateLayout;
  /** Target paper size. Drives the entire preview / print layout —
   *  A4/A5 use the full-page bilingual invoice format; 58mm/80mm
   *  use the narrow thermal-receipt format. Omitted → inferred
   *  from kind. */
  paperSize?: PaperSize;
  header?: {
    /** Print the tenant logo (company_info.logo_url) at the top. */
    showLogo?: boolean;
    /** Horizontal placement of the logo inside the header bar.
     *  Doc title + company block move around it. Default: left. */
    logoPosition?: LogoPosition;
    /** Frame shape for the logo:
     *   - circle    → 1:1 aspect, full-round border-radius
     *   - square    → 1:1 aspect, small border-radius
     *   - rectangle → landscape (wider than tall), small radius
     *  Default: rectangle (matches the current print behaviour). */
    logoShape?: LogoShape;
    /** Rendered logo size on the printed page, in CSS pixels.
     *  Circle/Square use it for both width & height; Rectangle uses
     *  it for HEIGHT and scales width proportionally. Range 24–160.
     *  Default: 60 (matches current print behaviour). */
    logoSize?: number;
    /** v-template-book — the large name at the top of the Book layout.
     *  Blank → the company's legal (Khmer) name, then its name. */
    shopName?: string;
    /** v-template-book — the line under the shop name (what it sells). */
    tagline?: string;
    /** v-template-book — the company's legal name under the shop name.
     *  Default true. */
    showLegalName?: boolean;
    /** Print company name / address / tax id block. */
    showCompanyBlock?: boolean;
    /** Overrides for the printed doc title (default: 'Invoice'). */
    title?: string;
    /** Optional accent colour (hex) for header bar / dividers. */
    accentColor?: string;
    /**
     * Explicit override for the thank-you band's background.
     *
     * No editor control writes this. It is kept so a config that
     * already carries one still wins, but the band's 'theme' mode
     * now tints accentColor, which IS settable. Before that it
     * resolved to this field alone — and since nothing ever set it,
     * "Template colour" quietly meant "the stock cream" for
     * everyone.
     *
     * headerTextColor used to sit here too: no control wrote it and
     * no renderer read it, so it was removed rather than left
     * looking like a feature.
     */
    headerBackgroundColor?: string;
  };
  columns?: {
    /** Description column — renders item name on line 1 and its
     *  specification on line 2 in the same cell (matches print). */
    item?: boolean;
    /** Deprecated: specification is folded into `item`. Kept in the
     *  type for backwards-compatibility with pre-merge rows; the UI
     *  no longer surfaces it as a standalone toggle. */
    specification?: boolean;
    uom?: boolean;
    quantity?: boolean;
    unitPrice?: boolean;
    total?: boolean;
    /** v-print-item-image — evidence photos: up to 3 different item
     *  pictures (line order), side by side in the empty space left of the
     *  totals; item rows print names only (A4 / A5). Default false, so an
     *  existing template prints as before. */
    image?: boolean;
  };
  columnLabels?: {
    item?: string;
    /** Deprecated — see columns.specification. */
    specification?: string;
    uom?: string;
    quantity?: string;
    unitPrice?: string;
    total?: string;
  };
  footer?: {
    /** Payment / bank account block. */
    showBanking?: boolean;
    /**
     * The "សម្គាល់ / Notes" block — its heading and the document's
     * own notes text. Default true.
     *
     * Exchange rate and T&C share the same column but are not part
     * of it: the rate is a figure the invoice has to state, and the
     * terms have their own toggle.
     */
    showNotes?: boolean;
    /** The template's own note — printed under the Notes heading on
     *  every document, above that document's notes. Needs showNotes. */
    notesText?: string;
    /** T&C block from the doc. */
    showTerms?: boolean;
    /** "Thank you for your business" line. */
    showThankYou?: boolean;
    thankYouText?: string;
    /** Customer signature block at the bottom. Default: true. */
    showCustomerSignature?: boolean;
    /** Seller signature block at the bottom. Default: true. */
    showSellerSignature?: boolean;
    /**
     * Which end of the page the payment QR / bank cards sit at.
     * Default 'right', which is where they have always been — an
     * existing template keeps its layout without being touched.
     */
    qrPosition?: 'left' | 'right';
    /**
     * How many payment QR cards print: 1 or 2.
     *
     * Default 2, the cap bank settings already enforced, so an
     * existing template prints exactly as before. On 1 the single
     * card is drawn larger — it keeps the panel's visual weight
     * instead of leaving half the block empty — and stays at the
     * end of the row qrPosition picked, so only the size changes.
     */
    qrCount?: 1 | 2;
    /**
     * The thank-you line is drawn as a tinted band across the foot
     * of the page. This puts a small name at its other end, the way
     * a printed letterhead signs off.
     */
    showPageName?: boolean;
    /** Blank falls back to the company name. */
    pageName?: string;
    /**
     * Where the band's background colour comes from.
     *
     * 'theme' (default) uses header.headerBackgroundColor, which is
     * what it has always done. 'logo' samples the company logo and
     * uses a pale wash of its dominant hue, so the footer matches the
     * mark without anyone picking a hex by eye.
     *
     * 'logo' degrades to 'theme' on its own: a mono logo has no hue
     * to take, and a logo pasted as a remote URL cannot be read off a
     * canvas at all.
     */
    bandColorMode?: 'theme' | 'logo';
  };
}

export interface InvoiceTemplate {
  id: string;
  name: string;
  kind: TemplateKind;
  isDefault: boolean;
  config: TemplateConfig;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertInvoiceTemplate {
  name: string;
  kind: TemplateKind;
  isDefault?: boolean;
  config?: TemplateConfig;
}

/** Sensible starting config so a fresh template renders like the
 *  current hard-coded default. */
export function defaultTemplateConfig(): TemplateConfig {
  return {
    paperSize: 'A4',
    header: {
      showLogo: true,
      logoPosition: 'left',
      logoShape: 'rectangle',
      logoSize: 60,
      showCompanyBlock: true,
      title: 'Invoice',
      accentColor: '#2563eb',
    },
    columns: {
      item: true,
      uom: true,
      quantity: true,
      unitPrice: true,
      total: true,
      image: false,
    },
    columnLabels: {
      item: 'Description',
      uom: 'UOM',
      quantity: 'Qty',
      unitPrice: 'Unit Price',
      total: 'Total',
    },
    footer: {
      showBanking: true,
      showTerms: true,
      showThankYou: true,
      thankYouText: 'Thank you for your business!',
      showCustomerSignature: true,
      showSellerSignature: true,
      qrPosition: 'right',
      qrCount: 2,
      showNotes: true,
      showPageName: true,
      bandColorMode: 'theme',
    },
  };
}

/**
 * A stored invoice config completed with the defaults group by group —
 * exactly how the print reads it (Invoices.tsx PrintTaxInvoice). A key
 * a template never saved prints as its default, so the editor and the
 * preview have to show it that way. Merged only at the top level, a
 * stored `footer` without showThankYou dropped the default and the
 * switch read off, while the print still drew the band.
 */
export function withDefaults(cfg?: TemplateConfig | null): TemplateConfig {
  const d = defaultTemplateConfig();
  const c = cfg ?? {};
  return {
    ...d, ...c,
    header:       { ...d.header,       ...(c.header ?? {}) },
    columns:      { ...d.columns,      ...(c.columns ?? {}) },
    columnLabels: { ...d.columnLabels, ...(c.columnLabels ?? {}) },
    footer:       { ...d.footer,       ...(c.footer ?? {}) },
  };
}

export const invoiceTemplates = {
  list: (kind?: TemplateKind) =>
    apiJson<InvoiceTemplate[]>('/api/v1/invoice-templates', {
      query: kind ? { kind } : {},
    }),
  get: (id: string) => apiJson<InvoiceTemplate>(`/api/v1/invoice-templates/${id}`),
  /** Active default per kind — 404 when the tenant hasn't set one. */
  getDefault: (kind: TemplateKind) =>
    apiJson<InvoiceTemplate>('/api/v1/invoice-templates/default', { query: { kind } }),
  create: (req: UpsertInvoiceTemplate) =>
    apiJson<InvoiceTemplate>('/api/v1/invoice-templates', { method: 'POST', json: req }),
  update: (id: string, req: UpsertInvoiceTemplate) =>
    apiJson<InvoiceTemplate>(`/api/v1/invoice-templates/${id}`, { method: 'PATCH', json: req }),
  remove: (id: string) =>
    apiVoid(`/api/v1/invoice-templates/${id}`, { method: 'DELETE' }),
};
