/**
 * Consignment settlements — the holder's sales report for a period and
 * the money it brings in. Sales − the holder's commission − deductions =
 * the net the holder pays the company, in one or more payments (each one
 * lands in Cash Flow as money in).
 */
import { apiJson, apiVoid, type Page } from './client';

/** draft (nothing applied) → pending (reported, unpaid) → partial →
 *  paid. 'partial' / 'paid' follow from the payments. */
export type SettlementStatus = 'draft' | 'pending' | 'partial' | 'paid' | 'cancelled';

export const SETTLEMENT_STATUS_LABELS: Record<SettlementStatus, string> = {
  draft:     'Draft',
  pending:   'Unpaid',
  partial:   'Partly paid',
  paid:      'Paid',
  cancelled: 'Cancelled',
};

export interface SettlementPayment {
  id: string;
  paymentDate: string;
  amount: number;
  method: string | null;
  reference: string | null;
  notes: string | null;
  createdAt: string;
  /** Set when voided — it no longer counts. */
  voidedAt: string | null;
}

export interface SettlementPaymentRequest {
  amount: number;
  paymentDate?: string | null;
  method?: string | null;
  reference?: string | null;
  notes?: string | null;
}

export interface ConsignmentSettlement {
  id: string;
  settlementNo: string;
  consignmentId: string;
  consignmentNo: string | null;
  consigneeId: string | null;
  /** The holder's name, customer or employee. */
  consigneeName: string | null;
  settlementDate: string;
  periodFrom: string;
  periodTo: string;
  grossSales: number;
  /** The holder's commission — theirs to keep. */
  commissionAmount: number;
  deductionAmount: number;
  /** What the holder pays the company. */
  netAmount: number;
  status: SettlementStatus;
  paymentId: string | null;
  notes: string | null;
  /** V313 — per-line sold breakdown persisted with this settlement.
   *  Empty on rows created before the column existed. The Edit dialog
   *  uses this to re-hydrate the Sold column and disable it (post-hoc
   *  editing of Sold on a paid settlement would drift from the
   *  cumulative sold_qty accumulator on the parent items). */
  lineBreakdown?: { consignmentItemId: string; sold: number; price?: number | null; commission?: number | null }[];
  createdAt: string;
  updatedAt: string;
  /** v-single-currency-tenants — copied from the consignment; every
   *  amount above is in it. Absent on an older server = USD. */
  currency?: 'USD' | 'KHR' | 'KRW' | null;
  /** v-consignment-out — received so far and still due. Absent on an
   *  older server. */
  paidAmount?: number;
  balance?: number;
  payments?: SettlementPayment[];
  /** v-consignment-flows — its batch's flow: out (the holder pays us) or
   *  in (we pay the vendor). */
  flow?: 'out' | 'in' | 'transfer' | null;
}

export interface ConsignmentSettlementRequest {
  /** Optional on create — server auto-mints when omitted. */
  settlementNo?: string;
  consignmentId: string;
  settlementDate: string;
  periodFrom: string;
  periodTo: string;
  grossSales?: number;
  commissionAmount?: number;
  deductionAmount?: number;
  /** Ignored — the server sets net = gross − commission − deductions. */
  netAmount?: number;
  /** draft | pending (report) | cancelled. */
  status?: Exclude<SettlementStatus, 'partial'>;
  paymentId?: string | null;
  notes?: string | null;
  /** Units sold per line. On report each line's sold qty goes up by
   *  these — never past what the holder has. */
  lines?: { consignmentItemId: string; sold: number }[];
  /** Money received with the report, if any. */
  payment?: SettlementPaymentRequest | null;
}

export interface ListParams {
  status?: SettlementStatus;
  consignmentId?: string;
  page?: number;
  size?: number;
}

export async function list(params: ListParams = {}): Promise<Page<ConsignmentSettlement>> {
  const query: Record<string, string> = {};
  if (params.status) query.status = params.status;
  if (params.consignmentId) query.consignmentId = params.consignmentId;
  if (params.page != null) query.page = String(params.page);
  if (params.size != null) query.size = String(params.size);
  return apiJson('/api/v1/consignment-settlements', { query });
}

export async function get(id: string): Promise<ConsignmentSettlement> {
  return apiJson(`/api/v1/consignment-settlements/${id}`);
}

export async function nextNumber(): Promise<{ settlementNo: string }> {
  return apiJson('/api/v1/consignment-settlements/next-number');
}

export async function create(req: ConsignmentSettlementRequest): Promise<ConsignmentSettlement> {
  return apiJson('/api/v1/consignment-settlements', { method: 'POST', json: req });
}

export async function update(id: string, req: ConsignmentSettlementRequest): Promise<ConsignmentSettlement> {
  return apiJson(`/api/v1/consignment-settlements/${id}`, { method: 'PUT', json: req });
}

export async function remove(id: string): Promise<void> {
  return apiVoid(`/api/v1/consignment-settlements/${id}`, { method: 'DELETE' });
}

export async function addPayment(id: string, req: SettlementPaymentRequest): Promise<ConsignmentSettlement> {
  return apiJson(`/api/v1/consignment-settlements/${id}/payments`, { method: 'POST', json: req });
}

export async function voidPayment(id: string, paymentId: string): Promise<ConsignmentSettlement> {
  return apiJson(`/api/v1/consignment-settlements/${id}/payments/${paymentId}/void`, { method: 'POST' });
}
