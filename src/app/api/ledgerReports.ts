import { apiJson } from './client';

export interface LedgerEntry {
  id: string;
  date: string;       // ISO yyyy-mm-dd
  docNo: string;
  docType: string;    // "Invoice" | "Tax Invoice" | "Credit Note" | "Debit Note" | "Bill" | "Tax Bill"
  /** Signed contribution to the Total column. +invoice/+DN, −CN. */
  amount: number;
  /** Currency-blind sum of payments-in on this doc (USD + KHR added
   *  as raw numbers). Kept for chain math; the UI's per-currency
   *  columns use {@link receivedUsd} / {@link receivedKhr} instead. */
  received: number;
  refund: number;
  /** Per-chain balance, set only on the parent (Invoice / Bill) row.
   *  Null on Credit Note / Debit Note children — the UI hides the
   *  cell so the table reads one Balance line per invoice chain
   *  (same principle as the Invoice list page).
   *  v-primary-currency-everywhere — a running balance across the
   *  party's chains, so it is in the company's PRIMARY currency. */
  balance: number | null;
  currency: string;
  /** USD-only portion of received. */
  receivedUsd: number;
  /** KHR-only portion of received. */
  receivedKhr: number;
  refundUsd: number;
  refundKhr: number;
  reference: string;
  /** v-sale-ledger-sellers — the user who created the source
   *  invoice (Sale side only). Feeds the FE "Sellers" tab that
   *  regroups the flat entry list by cashier. */
  sellerId?: string | null;
  sellerName?: string | null;
  /** Snapshot exchange rate on the source invoice/bill at the
   *  time it was created (KHR per USD when the tenant is
   *  USD-primary). Used by seller-side AR aggregators so the
   *  KHR-payment split converts back to USD with the SAME rate
   *  the chain math used — matches the Sale Ledger closing
   *  balance to the cent. */
  exchangeRate?: number | null;
  /** Sale side: summed line quantity of the document (negative on a
   *  Credit Note). Feeds the Sellers tab's Items column. */
  itemQty?: number | null;
  /** v-primary-currency-everywhere — {@link amount} in the company's
   *  primary at the document's own rate. Absent from older servers. */
  amountPrimary?: number | null;
  /** Received in the primary: each payment at its own rate (the
   *  document's when the payment has none). */
  receivedPrimary?: number | null;
  /** Refund in the primary, same rule as {@link receivedPrimary}. */
  refundPrimary?: number | null;
}

export interface LedgerGroup {
  partyId: string;
  partyName: string;
  partyType: string;    // "individual" | "business"
  openingBalance: number;
  totalAmount: number;
  totalReceived: number;
  totalRefund: number;
  closingBalance: number;
  /** v-primary-currency-everywhere — the company's primary: every
   *  group-level figure above is in it (each document and payment
   *  converted at its own rate). */
  currency: string;
  entries: LedgerEntry[];
}

export interface LedgerReportResponse {
  from: string | null;
  to: string | null;
  grandTotalAmount: number;
  grandTotalReceived: number;
  grandTotalRefund: number;
  grandTotalBalance: number;
  /** v-primary-currency-everywhere — the currency every group and
   *  grand total is in (the company's primary). Absent from older
   *  servers. */
  currency?: string;
  groups: LedgerGroup[];
}

export interface LedgerQuery {
  from?: string;
  to?: string;
}

/** Sales Ledger — grouped per customer, debit = AR up, credit = AR down. */
export async function saleLedger(q: LedgerQuery = {}): Promise<LedgerReportResponse> {
  const query: Record<string, string> = {};
  if (q.from) query.from = q.from;
  if (q.to)   query.to   = q.to;
  return apiJson('/api/v1/invoices/ledger', { query });
}

/** Purchase Ledger — grouped per vendor, credit = AP up, debit = AP down. */
export async function purchaseLedger(q: LedgerQuery = {}): Promise<LedgerReportResponse> {
  const query: Record<string, string> = {};
  if (q.from) query.from = q.from;
  if (q.to)   query.to   = q.to;
  return apiJson('/api/v1/bills/ledger', { query });
}
