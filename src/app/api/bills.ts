import { apiJson, apiVoid } from './client';

export type BillKind = 'commercial' | 'tax' | 'credit_note' | 'debit_note';
/** Stored statuses are draft/progress/partially/paid/void. `overdue`
 *  is derived server-side — a progress row whose due_date has elapsed
 *  and isn't fully paid is reported as overdue at read time.
 *  `returned` is also a read-time-only label — emitted in place of
 *  `paid` for a settled purchase Credit Note so the UI distinguishes
 *  "vendor refunded us" from a regular vendor payment. Stored status
 *  remains `paid`. */
export type BillStatus =
  // Chain-gated intermediate — set on create when manual approvers
  // are assigned; flipped to draft on approval, void on chain
  // rejection. V177.
  | 'pending'
  | 'draft'
  | 'progress'
  | 'partially'
  | 'paid'
  | 'returned'
  | 'overdue'
  | 'void';

export interface BillItem {
  id: string;
  stockItemId?: string | null;
  name: string;
  /** Free-form specification — surfaces as "Specification" in the UI. */
  description?: string | null;
  /** UOM ('pcs', 'box', 'kg', 'hour', …). Snapshot at line-time. */
  unit?: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  sortOrder: number;
  /** v-bill-asset-lines — where this line landed. */
  destination?: BillLineDestination | null;
}

/** v-bill-asset-lines — what a purchase line becomes.
 *
 *  'inventory' adds stock (the default, and what every line was
 *  before this existed). 'fixed_asset' puts the units into the Fixed
 *  Asset register and adds NO stock, so the same money is never
 *  counted both as stock on hand and as an asset. 'expense' does
 *  neither — it is consumed on arrival. */
export type BillLineDestination = 'inventory' | 'fixed_asset' | 'expense';

export const BILL_DESTINATION_LABELS: Record<BillLineDestination, string> = {
  inventory: 'Inventory',
  fixed_asset: 'Fixed asset',
  expense: 'Expense',
};

/** Slim row used in the parent invoice's Ledger panel. */
export interface Adjustment {
  id: string;
  billNo: string;
  kind: 'credit_note' | 'debit_note';
  total: number;
  issueDate: string;
  status: BillStatus;
}

/** Taxation pattern datakey from the cross-system reference matrix.
 *  Server maps it to a rate and auto-computes tax_amount on save.
 *  Which keys are allowed depends on the invoice's kind — see
 *  TAX_TYPES_FOR_KIND on the frontend / validateTaxTypeForKind on
 *  the service.
 *
 *    '1'  → VAT 10%
 *    '2'  → VAT 0%
 *    '3'  → Exclusive VAT
 *    '11' → WHT 15%
 *    '12' → WHT 14%
 */
export type BillTaxType = '1' | '2' | '3' | '11' | '12';

/** Discount shape — "amount" (flat money-off) or "percent" (of subtotal). */
export type DiscountType = 'amount' | 'percent';

/** v-bill-purpose — a bill is either a Purchase (the default) or a Pawn
 *  (goods received as a pledge, ទទួលបញ្ចាំ). Stored in `purpose`; any
 *  other value — older free text — reads as Purchase. */
export type BillPurpose = 'purchase' | 'pawn';
export const billPurposeOf = (p?: string | null): BillPurpose => (p === 'pawn' ? 'pawn' : 'purchase');
/** The printed title per purpose — credit / debit notes keep their own. */
export const BILL_PURPOSE_TITLE: Record<BillPurpose, { kh: string; en: string }> = {
  purchase: { kh: 'ទិញចូល',    en: 'PURCHASE BILL' },
  pawn:     { kh: 'ទទួលបញ្ចាំ', en: 'PAWN' },
};

export interface Bill {
  id: string;
  billNo: string;
  kind: BillKind;
  parentBillId?: string | null;
  vendorId: string;
  issueDate: string;
  dueDate?: string | null;
  currency: string;
  /** USD → KHR rate captured at issue time. */
  exchangeRate: number;
  taxType?: BillTaxType | null;
  subtotal: number;
  taxAmount: number;
  discountType: DiscountType;
  discountValue: number;
  discountAmount: number;
  total: number;
  paidAmount: number;
  status: BillStatus;
  notes?: string | null;
  /** Customer-facing terms & conditions text printed on the invoice. */
  terms?: string | null;
  /** V-bill-receipt-purpose — free-text reason the bill was raised.
   *  Rendered on the create form and printed on the bill when the
   *  purchase-scope `showPurpose` setting is on. */
  purpose?: string | null;
  items: BillItem[];
  /** Child Credit / Debit Notes attached to this invoice. Populated
   *  on the single-invoice GET; empty on the list payload. */
  adjustments?: Adjustment[];
  /** Net amount the customer still owes:
   *  `total + ΣDN.total − ΣCN.total − paidAmount` ignoring void
   *  children. Populated on the single-invoice GET; list payloads
   *  fall back to `total − paidAmount`. */
  netBalance?: number;
  /** v-doc-audit-line — creator / last saver display names; null on legacy rows. */
  createdByName?: string | null;
  updatedByName?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface BillItemRequest {
  stockItemId?: string | null;
  name: string;
  /** Free-form specification. */
  description?: string | null;
  /** UOM; service falls back to the stock item's unit when omitted. */
  unit?: string | null;
  quantity: number;
  unitPrice: number;
  /** v-bill-asset-lines — omit for an ordinary inventory line. */
  destination?: BillLineDestination | null;
  /** Required when destination is 'fixed_asset': the asset category
   *  whose depreciation defaults the new rows start from. */
  assetCategoryId?: string | null;
}

export interface BillRequest {
  kind: BillKind;
  /** Required when kind is credit_note / debit_note. */
  parentBillId?: string | null;
  /** Optional caller-supplied document number. Blank/null → server
   *  auto-generates; supplied → taken verbatim. Must be unique per
   *  tenant (DB enforces). */
  billNo?: string;
  vendorId: string;
  issueDate?: string;
  dueDate?: string | null;
  currency?: string;
  exchangeRate?: number;
  /** Taxation pattern datakey. Service computes tax_amount from rate. */
  taxType?: BillTaxType | null;
  taxAmount?: number;
  /** "amount" (default) or "percent". Service derives discount_amount. */
  discountType?: DiscountType;
  /** Raw discount magnitude — currency units or % points by type. */
  discountValue?: number;
  discountAmount?: number;
  notes?: string | null;
  terms?: string | null;
  /** V-bill-receipt-purpose — free-text reason the bill was raised. */
  purpose?: string | null;
  items: BillItemRequest[];
  /** Ordered list of approver user IDs (up to 3). Drives the unified
   *  approval inbox (V172, Phase 3b) via
   *  {@code ApprovalService.startChainWithApprovers}. Empty / omitted
   *  = no chain; existing draft → issued → paid flow proceeds
   *  unchanged. Only honored on create; update ignores it. */
  approverUserIds?: string[];
}

export interface ListParams {
  kind?: BillKind | '';
  vendorId?: string | '';
  page?: number;
  size?: number;
}

export interface PagedResponse<T> {
  content: T[];
  number: number;
  size: number;
  totalPages: number;
  totalElements: number;
}

export async function list(params: ListParams = {}): Promise<PagedResponse<Bill>> {
  const q: Record<string, string | number> = {};
  if (params.kind) q.kind = params.kind;
  if (params.vendorId) q.vendorId = params.vendorId;
  if (params.page !== undefined) q.page = params.page;
  if (params.size !== undefined) q.size = params.size;
  return apiJson('/api/v1/bills', { query: q });
}

export async function get(id: string): Promise<Bill> {
  return apiJson(`/api/v1/bills/${id}`);
}

/** Preview the next auto-generated document number for `kind`. The
 *  New Bill dialog calls this on open to pre-fill its editable
 *  number input so HR sees the default but can override before save. */
export async function nextNumber(kind: BillKind): Promise<{ kind: BillKind; billNo: string }> {
  return apiJson(`/api/v1/bills/next-number`, { query: { kind } });
}

/** V-bill-receipt-purpose — distinct non-blank purposes the tenant
 *  has used before, alphabetised. Feeds the Bill form's Purpose
 *  SearchablePicker so operators pick from what's been used rather
 *  than re-typing. Same shape as invoicesApi.listPurposes. */
export async function listPurposes(): Promise<string[]> {
  return apiJson<string[]>(`/api/v1/bills/purposes`);
}

export async function create(req: BillRequest): Promise<Bill> {
  return apiJson('/api/v1/bills', { method: 'POST', json: req });
}

/** Edit a draft or progress invoice. Server rejects updates on paid /
 *  partially / overdue / void rows with a 409 — issue a credit / debit
 *  note to adjust those instead. */
export async function update(id: string, req: BillRequest): Promise<Bill> {
  return apiJson(`/api/v1/bills/${id}`, { method: 'PUT', json: req });
}

/** Move a draft invoice to status=issued. */
export async function issue(id: string): Promise<Bill> {
  return apiJson(`/api/v1/bills/${id}/issue`, { method: 'POST' });
}

/** Mark an invoice as void (legal-document soft delete). */
export async function voidBill(id: string): Promise<Bill> {
  return apiJson(`/api/v1/bills/${id}/void`, { method: 'POST' });
}

/** Hard delete — only allowed for drafts. Issued/void must use voidBill. */
export async function remove(id: string): Promise<void> {
  return apiVoid(`/api/v1/bills/${id}`, { method: 'DELETE' });
}
