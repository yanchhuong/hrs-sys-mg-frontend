/**
 * Consignment OUT — the company's goods placed with a holder (a customer
 * or one of its employees) to sell. They stay the company's until sold;
 * the holder keeps a commission and pays the company the rest through
 * settlements ({@link ./consignmentSettlements}).
 *
 * draft (no stock moved) → active (dispatched: stock left the warehouse)
 * → closed (what was left came back). cancelled = called off before
 * anything sold.
 */
import { apiJson, apiVoid, type Page } from './client';

export type ConsignmentStatus = 'draft' | 'active' | 'closed' | 'cancelled';

export const CONSIGNMENT_STATUS_LABELS: Record<ConsignmentStatus, string> = {
  draft:     'Draft',
  active:    'Active',
  closed:    'Closed',
  cancelled: 'Cancelled',
};

/** Who holds the goods: a customer (shop, agent) or one of our employees. */
export type HolderType = 'customer' | 'employee' | 'vendor' | 'warehouse';

/** v-consignment-flows — which way the stock moves.
 *  out      External · Out — our stock with a partner who sells it.
 *  in       External · In  — a vendor's stock in our warehouse.
 *  transfer Internal       — our stock, Warehouse A → Warehouse B. */
export type ConsignmentFlow = 'out' | 'in' | 'transfer';

export const FLOW_LABELS: Record<ConsignmentFlow, string> = {
  out:      'Out',
  in:       'In',
  transfer: 'Internal',
};

/** The flow, treating older rows (no flow) as out. */
export function flowOf(c: { flow?: ConsignmentFlow | null } | null | undefined): ConsignmentFlow {
  return c?.flow ?? 'out';
}

/** Status as shown: a transfer is done the moment it moves. */
export function statusLabel(c: { status: ConsignmentStatus; flow?: ConsignmentFlow | null }): string {
  if (flowOf(c) === 'transfer' && c.status === 'closed') return 'Transferred';
  return CONSIGNMENT_STATUS_LABELS[c.status] ?? c.status;
}

/** The verb that moves a draft's stock. */
export function goLabel(flow: ConsignmentFlow): string {
  return flow === 'in' ? 'Receive' : flow === 'transfer' ? 'Transfer' : 'Dispatch';
}

/** Commission model per line — 'percent' of selling_price × sold_qty,
 *  or 'amount' flat per unit sold. Null = no commission. */
export type CommissionType = 'percent' | 'amount';

export interface ConsignmentItem {
  id: string;
  stockItemId: string;
  receivedQty: number;
  soldQty: number;
  returnedQty: number;
  adjustedQty: number;
  supplierPrice: number;
  sellingPrice: number;
  commissionType: CommissionType | null;
  commissionValue: number;
  sortOrder: number;
  /** Derived server-side: received − sold − returned − written off +
   *  adjusted — what the holder still has. */
  remainingQty: number;
  /** Damaged, lost or short at a count. Absent on an older server. */
  writtenOffQty?: number;
  /** In / transfer: the item the units landed on in the receiving
   *  warehouse. */
  destStockItemId?: string | null;
}

/** Where a batch stands — from its lines and reported settlements. */
export interface ConsignmentSummary {
  heldQty: number;
  soldQty: number;
  salesAmount: number;
  /** The holder's commission — theirs to keep. */
  commission: number;
  deductions: number;
  /** Sales − commission − deductions: what the holder owes the company. */
  netDue: number;
  paidAmount: number;
  outstanding: number;
  /** Past its settle-by date with stock or money still out. */
  overdue: boolean;
}

export interface Consignment {
  id: string;
  consignmentNo: string;
  /** The customer holding it; null when an employee does. */
  consigneeId: string | null;
  /** The holder's name, customer or employee. */
  consigneeName: string | null;
  warehouseId: string | null;
  warehouseName: string | null;
  status: ConsignmentStatus;
  startDate: string;
  /** "Settle by" — when the holder is due to settle. */
  endDate: string | null;
  settlementMethod: string | null;
  settlementPeriod: string | null;
  notes: string | null;
  items: ConsignmentItem[];
  createdAt: string;
  updatedAt: string;
  /** v-single-currency-tenants — the currency of every amount on the
   *  consignment (line supplier / selling prices, amount commissions,
   *  totals). Absent on an older server = USD. */
  currency?: ConsignmentCurrency | null;
  /** v-consignment-out — absent on an older server (= customer). */
  holderType?: HolderType;
  holderEmployeeId?: string | null;
  holderName?: string | null;
  responsibleEmployeeId?: string | null;
  responsibleName?: string | null;
  /** When the stock left the warehouse; null while a draft. */
  dispatchedAt?: string | null;
  summary?: ConsignmentSummary | null;
  /** v-consignment-flows — out (default) | in | transfer. */
  flow?: ConsignmentFlow | null;
  /** In: the vendor. */
  vendorId?: string | null;
  /** Transfer: the receiving warehouse (warehouseId is where it leaves). */
  toWarehouseId?: string | null;
  toWarehouseName?: string | null;
  /** Out: the partner's person who signs for the goods. */
  receiverName?: string | null;
  receiverPhone?: string | null;
}

/** What a consignment (and its settlements) is kept in. */
export type ConsignmentCurrency = 'USD' | 'KHR' | 'KRW';

export interface ConsignmentItemRequest {
  /** Null on insert; server-issued UUID on update. */
  id?: string | null;
  stockItemId: string;
  receivedQty?: number;
  /** Ignored by the server — sold / returned / adjusted move only
   *  through settlements and the held-stock actions. */
  soldQty?: number;
  returnedQty?: number;
  adjustedQty?: number;
  supplierPrice?: number;
  sellingPrice?: number;
  commissionType?: CommissionType | null;
  commissionValue?: number;
  sortOrder?: number;
}

export interface ConsignmentRequest {
  /** Optional on create — server auto-mints when omitted. */
  consignmentNo?: string;
  /** Required for a customer holder. */
  consigneeId?: string | null;
  warehouseId?: string | null;
  /** draft or active on create (active = dispatch now). */
  status?: ConsignmentStatus;
  startDate: string;
  endDate?: string | null;
  settlementMethod?: string | null;
  settlementPeriod?: string | null;
  notes?: string | null;
  items: ConsignmentItemRequest[];
  /** v-single-currency-tenants — the consignment's currency. Null on a
   *  create = the company's primary; null on an update keeps the old one. */
  currency?: ConsignmentCurrency | null;
  holderType?: HolderType;
  /** Required for an employee holder. */
  holderEmployeeId?: string | null;
  /** Optional; an employee holder answers for their own batch. In and
   *  transfer: the receiver in charge. */
  responsibleEmployeeId?: string | null;
  flow?: ConsignmentFlow;
  vendorId?: string | null;
  toWarehouseId?: string | null;
  receiverName?: string | null;
  receiverPhone?: string | null;
}

/** Something happened to stock the holder has. For a count, qty is what
 *  they have; the difference is written off or added. */
export type HeldStockKind = 'return' | 'damaged' | 'lost' | 'count';

export interface HeldStockRequest {
  kind: HeldStockKind;
  date?: string | null;
  notes?: string | null;
  lines: { consignmentItemId: string; qty: number }[];
}

export type MovementKind = 'dispatch' | 'receive' | 'transfer' | 'sale' | 'sale_reversal' | HeldStockKind;

export interface ConsignmentMovement {
  id: string;
  kind: MovementKind;
  consignmentItemId: string | null;
  stockItemId: string | null;
  itemName: string | null;
  /** Signed change to what the holder holds. */
  qty: number;
  movementDate: string;
  referenceNo: string | null;
  notes: string | null;
  createdAt: string;
  createdByName: string | null;
}

export const MOVEMENT_KIND_LABELS: Record<MovementKind, string> = {
  dispatch:      'Dispatched',
  receive:       'Received',
  transfer:      'Transferred',
  sale:          'Sold',
  sale_reversal: 'Sale cancelled',
  return:        'Returned',
  damaged:       'Damaged',
  lost:          'Lost',
  count:         'Counted',
};

export interface HeldStock { stockItemId: string; heldQty: number }

export interface ListParams {
  status?: ConsignmentStatus;
  consigneeId?: string;
  page?: number;
  size?: number;
}

export async function list(params: ListParams = {}): Promise<Page<Consignment>> {
  const query: Record<string, string> = {};
  if (params.status) query.status = params.status;
  if (params.consigneeId) query.consigneeId = params.consigneeId;
  if (params.page != null) query.page = String(params.page);
  if (params.size != null) query.size = String(params.size);
  return apiJson('/api/v1/consignments', { query });
}

export async function get(id: string): Promise<Consignment> {
  return apiJson(`/api/v1/consignments/${id}`);
}

export async function nextNumber(): Promise<{ consignmentNo: string }> {
  return apiJson('/api/v1/consignments/next-number');
}

export async function create(req: ConsignmentRequest): Promise<Consignment> {
  return apiJson('/api/v1/consignments', { method: 'POST', json: req });
}

export async function update(id: string, req: ConsignmentRequest): Promise<Consignment> {
  return apiJson(`/api/v1/consignments/${id}`, { method: 'PUT', json: req });
}

export async function remove(id: string): Promise<void> {
  return apiVoid(`/api/v1/consignments/${id}`, { method: 'DELETE' });
}

/** Dispatch / receive / transfer (active; a transfer then closes),
 *  close (what is left goes back) or cancel. */
export async function setStatus(id: string, status: 'active' | 'closed' | 'cancelled'): Promise<Consignment> {
  return apiJson(`/api/v1/consignments/${id}/status`, { method: 'POST', json: { status } });
}

export async function recordStock(id: string, req: HeldStockRequest): Promise<Consignment> {
  return apiJson(`/api/v1/consignments/${id}/stock`, { method: 'POST', json: req });
}

export async function history(id: string): Promise<ConsignmentMovement[]> {
  return apiJson(`/api/v1/consignments/${id}/history`);
}

/** Units of each stock item out with holders (not on the shelf). */
export async function held(): Promise<HeldStock[]> {
  return apiJson('/api/v1/consignments/held');
}
