import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useBankAccounts } from '../../hooks/useBankAccounts';
import { createPortal, flushSync } from 'react-dom';
import { Card, CardContent, CardHeader } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Badge } from '../ui/badge';
import { Textarea } from '../ui/textarea';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '../ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '../ui/alert-dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '../ui/select';
import {
  ListTable,
  Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow,
} from '../ui/table';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { usePagination } from '../../hooks/usePagination';
import { Pagination } from '../common/Pagination';
import { DateInput } from '../common/DateInput';
import { SearchablePicker } from '../common/SearchablePicker';
import { NumericInput } from '../common/NumericInput';
import {
  PaymentCurrencyButtons, PaymentRateField, amountText, paymentRateText,
  useDefaultedPaymentAmount, usePaymentCurrency,
} from '../common/PaymentCurrencyFields';
import { AccountingSettingsDialog } from '../common/AccountingSettingsDialog';
import { AttachmentsPanel } from '../common/AttachmentsPanel';
import * as invoicesApi from '../../api/invoices';
import * as paymentsApi from '../../api/payments';
import * as customersApi from '../../api/customers';
import * as accountingSettingsApi from '../../api/accountingSettings';
import * as settingsApi from '../../api/settings';
import * as itemsApi from '../../api/items';
import { MAX_BANK_ACCOUNTS_ON_INVOICE } from '../../utils/bankAccount';
import { addRecentLineItems, getRecentLineItems } from '../../utils/recentLineItems';
import { StockItemPicker } from '../common/StockItemPicker';
import { printWithKhmerFonts } from '../../utils/printFonts';
import { PrintPaperChooser, type PaperOption } from '../common/PrintPaperChooser';
import { capturePrintImage } from '../../utils/capturePrintInvoice';
import { capturePrintPdf } from '../../utils/capturePrintPdf';
import { printPosReceipt } from '../../utils/posReceipt';
import { printHtmlViaIframe } from '../../utils/printHtml';
import { PaymentReceiptCard } from '../common/PaymentReceiptCard';
import * as posApi from '../../api/pos';
import * as paywayApi from '../../api/payway';
import * as currencyApi from '../../api/currencySettings';
import { invoiceTemplates, defaultTemplateConfig } from '../../api/invoiceTemplates';
import { useLogoTint } from '../../utils/useLogoTint';
import { hexToRgb, toBandTint } from '../../utils/logoColor';
import type { InvoiceTemplate, TemplateConfig } from '../../api/invoiceTemplates';
import { BookInvoiceBody, type BookInvoiceData } from '../print/BookInvoiceBody';
import { formatCurrencyAmount, isWholeUnitCurrency } from '../../utils/format';
import { usePrimaryCurrency } from '../../hooks/usePrimaryCurrency';
import { convertAmount, itemPriceInDoc, moneyEpsilon, otherCompanyCurrency } from '../../utils/currencyMath';
import { DOC_KIND_CLASS, TONE_CLASS, statusBadgeClass } from '../../utils/statusTones';
import {
  FREQUENCY_LABEL_KEY, REPEAT_FREQUENCIES, SUFFIX_OPTIONS, composeName, defaultRecurring, endsBeforeFirstRepeat,
  firstRepeatDate, hasToken, isOpenSchedule, isRepeating, recurringLineFields, recurringOf, resolveTitle,
  schedulesFor, splitSavedTitle, suffixAfterFrequencyChange, summarizeSchedules, toFrequency,
  type RecurringInvoice, type RepeatFrequency,
} from '../../utils/recurringInvoice';
import {
  Plus, Trash2, RefreshCw, FileText, Receipt, CornerDownRight, CornerUpRight, Settings,
  Send, Ban, Eye, ChevronDown, Printer, Pencil, Search, Info, Mail, MessageCircle, Loader2, Landmark, Share2,
  Upload, FileSpreadsheet, Copy, ScanBarcode, X as XIcon,
  Wallet, Banknote, QrCode, CreditCard, ScrollText, MoreHorizontal, CheckCircle2,
  Repeat, Pause, Play, CircleStop,
} from 'lucide-react';
import { CameraBarcodeScanner } from '../common/CameraBarcodeScanner';
import { BulkUploadInvoicesDialog } from '../common/BulkUploadInvoicesDialog';
import { TableRowsSkeleton } from '../common/LoadingSkeletons';
import { ListEmpty, ListError } from '../common/ListStates';
import { LinkifiedText } from '../common/LinkifiedText';
import { DocAuditLine } from '../common/DocAuditLine';
import { useCustomerQuickAdd } from '../common/CustomerQuickAddDialog';
import { useForwardShare } from '../common/ForwardShareDialog';
import * as telegramApi from '../../api/telegram';
import { exportListToExcel } from '../../utils/excelExport';
import { toast } from 'sonner';
import { LEN, toNum, dueNotBeforeIssue, isValidPercent } from '../../utils/validation';
import { useConfirm } from '../../context/ConfirmContext';
import { useAuth } from '../../context/AuthContext';
import { useDateFormat } from '../../context/DateFormatContext';
import { useI18n } from '../../i18n/I18nContext';
import { consumeProfitLossNavIntent } from './ProfitLossReport';
import { EncounterFormDialog } from './EncounterFormDialog';
import { useOpenIntent } from '../../utils/openIntent';
import { DropdownSelect } from '../common/DropdownSelect';

/* -------------------------------------------------------------------------- */
/* Kind / status helpers — labels, badge colours, icons                       */
/* -------------------------------------------------------------------------- */
const KIND_LABEL: Record<invoicesApi.InvoiceKind, string> = {
  commercial:  'Commercial',
  tax:         'Tax',
  credit_note: 'Credit Note',
  debit_note:  'Debit Note',
  // Hospital / School lens: sale_invoices row with kind='medical' or
  // kind='tuition' is the same document, just presented under a
  // different sidebar entry. See [[erp-core-engine-vision]].
  medical:     'Encounter',
  tuition:     'Tuition',
};
// Badge colours come from the app-wide palette (utils/statusTones), so
// Invoices reads the same as every other screen: Draft / Void slate,
// Progress blue, Partially orange, Paid green, Overdue red. The printed
// PAID stamp on the document stays red — it is not a badge.
const KIND_BADGE_CLASS = DOC_KIND_CLASS as Record<invoicesApi.InvoiceKind, string>;
const STATUS_BADGE_CLASS = (status: invoicesApi.InvoiceStatus): string => statusBadgeClass(status);

const KIND_FILTERS: ReadonlyArray<{ value: invoicesApi.InvoiceKind | 'all'; label: string }> = [
  { value: 'all',         label: 'All' },
  { value: 'commercial',  label: 'Commercial' },
  { value: 'tax',         label: 'Tax' },
  { value: 'credit_note', label: 'Credit Notes' },
  { value: 'debit_note',  label: 'Debit Notes' },
];


const fmtMoney = (n: number, currency: string): string => {
  // Negative amounts render with a leading "− " before the currency
  // prefix ("− $55.00") instead of letting toLocaleString embed the
  // sign between the prefix and the digits ("$-55.00"). Keeps the
  // AR / Remain / Net columns consistent with the existing explicit
  // "− {fmtMoney(positive)}" patterns used for Discount / Refund
  // sub-totals across the same view.
  //
  // KHR formats with no decimals ("R17,488,013"); USD and anything
  // else gets the 2-decimal default ("$55.00") — see formatCurrencyAmount.
  //
  // Floating-point drift can leave a chain-net value like -0.0039
  // that rounds to $0.00 but would render as "− $0.00" without
  // this guard — the shared formatter snaps it to zero (half a riel /
  // won, half a cent) so the sign drops too.
  //
  // v-primary-currency — one formatter for the whole app: "$55.00",
  // "៛ 20,000", "₩ 1,300".
  return formatCurrencyAmount(n, currency);
};

/**
 * v-primary-currency — what the customer has paid on a document, in
 * the document's own currency. Each payment keeps the currency the
 * cashier took it in; it is converted with its own rate (v-payment-rate),
 * else the document's saved rate — the server's rule.
 * Settling payments count up and refunds down; on a credit note the
 * settling direction is the refund (debit). A payment in a currency
 * that cannot be converted counts for nothing rather than at face
 * value — adding riel to dollars is how "$19,995.12" happened.
 */
function receivedInDocCurrency(
  payments: ReadonlyArray<{ amount: number; currency?: string | null; direction: string; exchangeRate?: number | null }>,
  doc: { currency: string; exchangeRate?: number | null; kind?: string },
): number {
  const isCn = doc.kind === 'credit_note';
  let sum = 0;
  for (const p of payments) {
    const settles = isCn ? p.direction === 'debit' : p.direction === 'credit';
    const rate = p.exchangeRate && p.exchangeRate > 0 ? p.exchangeRate : doc.exchangeRate;
    const converted = convertAmount(Number(p.amount) || 0, p.currency || 'USD', doc.currency || 'USD', rate);
    if (converted == null) continue;
    sum += settles ? converted : -converted;
  }
  return sum;
}

/** Taxation matrix — datakey → display label + percentage. Mirrors
 *  the cross-system reference; backend service uses the same rates. */
const TAX_TYPES: ReadonlyArray<{ key: invoicesApi.InvoiceTaxType; label: string; rate: number }> = [
  { key: '1',  label: 'VAT 10%',                rate: 10 },
  { key: '2',  label: 'VAT 0%',                 rate: 0 },
  { key: '3',  label: 'Exclusive VAT',          rate: 0 },
  { key: '11', label: 'WHT Tax on Service 15%', rate: 15 },
  { key: '12', label: 'WHT Tax on Service 14%', rate: 14 },
];
const TAX_TYPE_BY_KEY: Record<string, typeof TAX_TYPES[number]> =
  TAX_TYPES.reduce((acc, t) => ({ ...acc, [t.key]: t }), {});
/** Which datakeys each kind can pick. CN/DN inherit the parent's set
 *  in service-layer guard; the UI receives the parent's kind via
 *  prop so the dropdown filters to the right subset. */
const TAX_TYPES_FOR_KIND = (kind: invoicesApi.InvoiceKind, parentKind?: invoicesApi.InvoiceKind): typeof TAX_TYPES => {
  if (kind === 'tax') return TAX_TYPES;
  if (kind === 'commercial') return TAX_TYPES.filter(t => t.key === '2' || t.key === '3');
  // Medical / Tuition — same tax subset as commercial (VAT 0% + Exclusive).
  // Hospital / School bills aren't Cambodia Tax Invoices, so the full VAT
  // matrix would be misleading. Same treatment for tuition.
  if (kind === 'medical' || kind === 'tuition') {
    return TAX_TYPES.filter(t => t.key === '2' || t.key === '3');
  }
  // CN/DN: inherit from parent's allowed set
  const effective = parentKind ?? 'tax';
  return TAX_TYPES_FOR_KIND(effective);
};

/**
 * Inline confirmation card shown below the customer picker in the
 * invoice form. Business customers expose the columns the printed
 * invoice will pick up (TIN / representative / site / address);
 * individuals show phone + address. Renders nothing when no
 * customer is selected.
 */
function CustomerInfoCard({ customer }: { customer: customersApi.Customer | undefined }) {
  if (!customer) return null;
  const rows: Array<{ label: string; value: string | null | undefined }> =
    customer.type === 'business'
      ? [
          { label: 'Company',        value: customer.name },
          { label: 'TIN',            value: customer.tin },
          { label: 'Representative', value: customer.representative },
          { label: 'Phone',          value: customer.phone },
          { label: 'Site',           value: customer.site },
          { label: 'Address',        value: customer.address },
        ]
      : [
          { label: 'Name',    value: customer.name },
          { label: 'Phone',   value: customer.phone },
          { label: 'Address', value: customer.address },
        ];
  return (
    <div className={`mt-2 rounded-md border px-3 py-2 text-xs ${
      customer.type === 'business' ? 'bg-violet-50 border-violet-200' : 'bg-emerald-50 border-emerald-200'
    }`}>
      <div className="flex items-center gap-1.5 mb-1 font-medium text-[11px] uppercase tracking-wide text-gray-500">
        {customer.type === 'business' ? 'Business customer' : 'Individual customer'}
      </div>
      <div className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-0.5">
        {rows.filter(r => r.value && String(r.value).trim()).map(r => (
          <div key={r.label} className="contents">
            <div className="text-gray-500">{r.label}</div>
            <div className="text-gray-800">{r.value}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Main page component                                                        */
/* -------------------------------------------------------------------------- */
/**
 * Sale Invoices page. When mounted with {@code presentAs='encounter'}
 * + {@code kindFilter='medical'}, becomes the Hospital's Encounter
 * page — same code path, different labels + list narrowed to the
 * medical-kind rows. Follows the same lens pattern as Patients →
 * Customers. See [[erp-core-engine-vision]]: one engine, many
 * workflows. Medical Bill IS an Invoice with kind='medical'.
 *
 * <p>When a {@code kindFilter} is fixed, the Kind tabs at the top
 * of the list are hidden and the New-button becomes a single-action
 * button (rather than the 4-way commercial/tax/CN/DN dropdown).</p>
 */
export function Invoices({
  presentAs = 'invoice',
  kindFilter: fixedKind,
}: {
  presentAs?: 'invoice' | 'encounter';
  /** When set, list is filtered to this single kind and creates
   *  default to it. Kind tabs + CN/DN dropdown items hide. */
  kindFilter?: invoicesApi.InvoiceKind;
} = {}) {
  const isEncounter = presentAs === 'encounter';
  // Terms — Hospital-branded labels for encounters. Only top-level
  // strings are swapped; deep form labels (Kind, Tax, Discount etc.)
  // stay unchanged since they're cross-vertical accounting concepts.
  const T = isEncounter ? {
    pageTitle:      'Encounters',
    newButton:      'New Encounter',
    bulkTooltip:    'Bulk upload encounters from an Excel workbook',
    exportFilename: 'Encounters',
    exportSheet:    'Encounters',
  } : {
    pageTitle:      null,                                            // fall through to t('nav.invoices')
    newButton:      'New Invoice',
    bulkTooltip:    'Bulk upload invoices from an Excel workbook',
    exportFilename: 'Invoices',
    exportSheet:    'Invoices',
  };
  const { t } = useI18n();
  const { canCreate, canUpdate, canDelete, canView } = useAuth();
  const { formatDate } = useDateFormat();
  const canAdd = canCreate('invoice');
  const canEdit = canUpdate('invoice');
  const canRemove = canDelete('invoice');

  const [rows, setRows] = useState<invoicesApi.Invoice[]>([]);
  const [loading, setLoading] = useState(false);
  // Inline load failure (with Retry) — a toast alone left the list
  // reading "No invoices yet." as if nothing existed.
  const [loadError, setLoadError] = useState<string | null>(null);
  // When a fixedKind is provided (Encounter lens) the state is pinned
  // to that value + the tabs hidden. Otherwise the operator flips
  // between commercial/tax/CN/DN via the tabs.
  const [kindFilter, setKindFilter] = useState<invoicesApi.InvoiceKind | 'all'>(fixedKind ?? 'all');
  const [customers, setCustomers] = useState<customersApi.Customer[]>([]);
  // Date-range + keyword filters — applied client-side over the rows
  // we already loaded so HR sees instant feedback when scrubbing dates
  // or typing without round-tripping for each keystroke.
  //
  // Defaults to empty so the landing view shows every invoice; users
  // pick a range to narrow. Pagination keeps the list scroll bounded
  // even with several years of data.
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  // v-invoice-no-and-auto-payment — Enrollments (and other pages
  // that surface a linked invoice) hand off the target invoice
  // number via sessionStorage.invoicesFocus. Consume it once on
  // mount so a click on ENR-2026-00001's Invoice No. lands the
  // operator on this page with the search prefilled + focus
  // cleared. Any consumer wanting to link here uses the same key.
  const [search, setSearch] = useState(() => {
    try {
      const focus = sessionStorage.getItem('invoicesFocus');
      if (focus) {
        sessionStorage.removeItem('invoicesFocus');
        return focus;
      }
    } catch {
      // sessionStorage disabled — fall through
    }
    return '';
  });

  // Per-side Accountant settings (V92) — Sale row is independent
  // from Purchase, so toggling Discount off here doesn't flip it on
  // the Bill page. Fetched on mount; the Settings popup refreshes
  // this when the user saves.
  const [settings, setSettings] = useState<accountingSettingsApi.AccountingSettings>(
    accountingSettingsApi.defaultsFor('sale'));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [bulkUploadOpen, setBulkUploadOpen] = useState(false);

  /* v-invoice-kinds-toggle — the kinds this tenant issues, per Setup →
   * Invoice → Display: Commercial always, Tax with Show Tax, the notes
   * with their own switches (absent on an older server = on). The New
   * menu, a row's + menu and the kind filter all read this one list, so
   * they cannot disagree. Mobile applies the same rule. */
  const showCreditNote = settings.showCreditNote !== false;
  const showDebitNote = settings.showDebitNote !== false;
  const kindOptions = useMemo(() => KIND_FILTERS.filter(f =>
    f.value === 'all' || f.value === 'commercial'
    || (f.value === 'tax' && settings.showTax)
    || (f.value === 'credit_note' && showCreditNote)
    || (f.value === 'debit_note' && showDebitNote)),
  [settings.showTax, showCreditNote, showDebitNote]);
  /** 'all' plus one kind is no choice at all — the filter hides. */
  const showKindFilter = kindOptions.length > 2;
  // A kind switched off while it was the filter would leave the list
  // narrowed by a choice the dropdown no longer offers.
  useEffect(() => {
    if (!fixedKind && kindFilter !== 'all' && !kindOptions.some(o => o.value === kindFilter)) {
      setKindFilter('all');
    }
  }, [fixedKind, kindFilter, kindOptions]);

  // Dialog state
  const [formOpen, setFormOpen] = useState(false);
  /** Latched when the create form completes a successful Save & Close
   *  on a primary document — drives a one-shot image-based Telegram
   *  send in the detail dialog that opens immediately after. Cleared
   *  by the detail dialog once it fires the send (or on detail close
   *  if it never got the chance). */
  const [autoSendTelegram, setAutoSendTelegram] = useState(false);
  const [formKind, setFormKind] = useState<invoicesApi.InvoiceKind>('commercial');
  /** When set, the form dialog runs in edit-mode against this invoice
   *  instead of opening blank for a fresh create. */
  const [formEditing, setFormEditing] = useState<invoicesApi.Invoice | null>(null);
  /** When set, the form dialog opens in NEW-invoice mode with line
   *  items pre-filled from this source. Customer is left blank so
   *  the operator picks fresh. Only used for the row-level Copy
   *  action on Progress / Paid invoices. */
  const [formCopyFrom, setFormCopyFrom] = useState<invoicesApi.Invoice | null>(null);
  /** When set, the form dialog opens for a CN/DN pre-pointing at this
   *  invoice id (skips the parent picker — saves a click from the
   *  inline "adjust" dropdown on each commercial/tax row). */
  const [formParentPrefill, setFormParentPrefill] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  // A notification (or other page) can ask to open one record here.
  useOpenIntent('invoices', setDetailId);
  const [deleteTarget, setDeleteTarget] = useState<invoicesApi.Invoice | null>(null);
  // Per-currency Received totals for the visible page — populated by a
  // single batched call after the invoices land. Splits the single
  // legacy "paidAmount" into USD + KHR columns.
  const [receivedByCurrency, setReceivedByCurrency] = useState<Record<string, Partial<Record<string, number>>>>({});
  // v-primary-currency — the company's currencies decide the Received
  // columns: primary first, then the secondary. A riel-only company
  // gets one "Received (KHR)" column instead of a dollar one it never
  // uses. A currency that still holds old payments keeps its column.
  // Read from usePrimaryCurrency (any signed-in user), not the
  // settings:view-gated settings, so staff at a won-only company never
  // get a USD + KHR pair they do not use.
  const listCompany = usePrimaryCurrency();
  const receivedCurrencies = useMemo(() => {
    const out: string[] = [listCompany.primary];
    if (listCompany.secondary) out.push(listCompany.secondary);
    for (const id in receivedByCurrency) {
      const m = receivedByCurrency[id];
      for (const c in m) if (m[c] && !out.includes(c)) out.push(c);
    }
    return out;
  }, [listCompany.primary, listCompany.secondary, receivedByCurrency]);
  // A one-currency company has no rate to show: the Exchange Rate column
  // appears only with a secondary currency, or when some invoice is in
  // a currency other than the company's own.
  const showRateCol = !!listCompany.secondary
    || rows.some(r => (r.currency || 'USD').toUpperCase() !== listCompany.primary);

  const filtersActive = !!(dateFrom || dateTo || search.trim() || (!fixedKind && kindFilter !== 'all'));
  const clearFilters = () => {
    setDateFrom('');
    setDateTo('');
    setSearch('');
    if (!fixedKind) setKindFilter('all');
  };

  const load = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [invRes, custRes] = await Promise.all([
        // v-perf-list-slim — slim=true drops items[] / adjustments[]
        // / notes / terms / diagnosis and kills the {@code getItems()}
        // N+1 that fired once per row on the previous fat payload.
        // Row-detail dialogs re-fetch the fat DTO via
        // {@link invoicesApi.get}.
        invoicesApi.list({ kind: kindFilter === 'all' ? undefined : kindFilter, size: 200, slim: true }),
        customersApi.list({ size: 500 }),
      ]);
      const invoices = invRes.content ?? [];
      setRows(invoices);
      setCustomers(custRes.content ?? []);
      // Kick off the per-currency totals in the background — the table
      // renders the legacy total in the USD column while this resolves,
      // then refines. Skip entirely for roles without payment:view (a
      // typical employee) — the endpoint would return 403 anyway, so
      // the empty legacy total renders and the network tab stays clean.
      if (canView('payment')) {
        paymentsApi.totalsByCurrency(invoices.map(i => i.id))
          .then(setReceivedByCurrency)
          .catch(() => setReceivedByCurrency({}));
      } else {
        setReceivedByCurrency({});
      }
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Failed to load invoices');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [kindFilter]);

  // Cross-page nav intent from the P&L report — clicking an income
  // row on ProfitLossReport stashes the invoice id in sessionStorage
  // and switches the sidebar view; we pop the intent here and open
  // the detail dialog on mount. See [[erp-core-engine-vision]] for
  // the drilldown story.
  useEffect(() => {
    const pending = consumeProfitLossNavIntent('invoice');
    if (pending) setDetailId(pending);
  }, []);

  // One-shot fetch of the Sale-side Accountant settings. Failures
  // fall back to defaults — the page still functions, just without
  // the user's tenant-level customisation.
  useEffect(() => {
    accountingSettingsApi.get('sale').then(setSettings).catch(() => {
      setSettings(accountingSettingsApi.defaultsFor('sale'));
    });
  }, []);

  const customerById = useMemo(() => {
    const m = new Map<string, customersApi.Customer>();
    customers.forEach(c => m.set(c.id, c));
    return m;
  }, [customers]);

  /**
   * Filter by date range + free-text keyword, then group adjustments
   * under their parents. Filters are client-side over the loaded
   * page so HR gets instant feedback. Keyword matches invoice
   * number, customer name, or notes (case-insensitive); date range
   * is inclusive and either end may be open.
   */
  const groupedRows = useMemo(() => {
    if (rows.length === 0) return rows;
    const q = search.trim().toLowerCase();
    const passesFilters = (r: invoicesApi.Invoice): boolean => {
      if (dateFrom && r.issueDate < dateFrom) return false;
      if (dateTo   && r.issueDate > dateTo)   return false;
      if (!q) return true;
      const customerName = customerById.get(r.customerId)?.name?.toLowerCase() ?? '';
      return r.invoiceNo.toLowerCase().includes(q)
          || customerName.includes(q)
          || (r.notes ?? '').toLowerCase().includes(q);
    };

    // For grouping: keep an adjustment visible if it OR its parent passes.
    // The parent stays visible too in that case so the chain isn't broken.
    const parentOf = new Map<string, invoicesApi.Invoice>();
    rows.forEach(r => parentOf.set(r.id, r));
    const keepIds = new Set<string>();
    for (const r of rows) {
      if (passesFilters(r)) {
        keepIds.add(r.id);
        if (r.parentInvoiceId && parentOf.has(r.parentInvoiceId)) keepIds.add(r.parentInvoiceId);
      }
    }
    const visible = rows.filter(r => keepIds.has(r.id));

    const adjustmentsByParent = new Map<string, invoicesApi.Invoice[]>();
    const orphans: invoicesApi.Invoice[] = [];
    const rowIds = new Set(visible.map(r => r.id));
    for (const r of visible) {
      if (!r.parentInvoiceId) continue;
      if (rowIds.has(r.parentInvoiceId)) {
        if (!adjustmentsByParent.has(r.parentInvoiceId)) adjustmentsByParent.set(r.parentInvoiceId, []);
        adjustmentsByParent.get(r.parentInvoiceId)!.push(r);
      } else {
        orphans.push(r);
      }
    }
    const out: invoicesApi.Invoice[] = [];
    for (const r of visible) {
      if (r.parentInvoiceId) continue;
      out.push(r);
      const kids = adjustmentsByParent.get(r.id);
      if (kids) out.push(...kids);
    }
    return [...out, ...orphans];
  }, [rows, search, dateFrom, dateTo, customerById]);

  const pagination = usePagination(groupedRows, 10);

  // Reset pagination to page 1 whenever a filter changes so HR
  // doesn't sit on page 5 of an empty result set after narrowing the
  // date range / search. Pagination is intentionally NOT in the dep
  // array — its functions are unstable across renders and would loop.
  useEffect(() => {
    pagination.goToPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateFrom, dateTo, search, kindFilter]);

  /** Per-currency sum of total / paid / remaining across the
   *  *filtered* set (not just the current page) so HR can see the
   *  receivable book at a glance. Mixed currencies stay grouped —
   *  adding USD to KHR would produce nonsense.
   *
   *  Paid is the *net* customer inflow: invoice + DN receipts add,
   *  CN refunds subtract (regardless of how the row's direction
   *  column was stored). Remain only sums root invoices since
   *  adjustments already roll up into the root's netBalance. */
  /** Currency-aware AR per root invoice — overrides the server's
   *  {@code netBalance} field which sums payment amounts currency-blind
   *  (e.g. USD 124.76 + KHR 165,000 = 165,124.76 against a USD 165
   *  invoice → wrong AR of −$164,959.76). We convert KHR↔USD using the
   *  invoice's own exchangeRate and walk the chain (root + non-void
   *  DN/CN children) summing payments per currency from the
   *  receivedByCurrency map. Falls back to the server netBalance for
   *  rows whose per-currency totals haven't loaded yet so the cell
   *  isn't blank on first paint. */
  const arByRowId = useMemo(() => {
    const out: Record<string, number> = {};
    const childrenByParent = new Map<string, invoicesApi.Invoice[]>();
    for (const r of rows) {
      if (!r.parentInvoiceId) continue;
      if (!childrenByParent.has(r.parentInvoiceId)) childrenByParent.set(r.parentInvoiceId, []);
      childrenByParent.get(r.parentInvoiceId)!.push(r);
    }
    for (const root of rows) {
      if (root.parentInvoiceId) continue;       // children handled via parent
      // v-primary-currency — every payment currency (USD / KHR / KRW)
      // into the root's currency at the root's rate; one that cannot
      // be converted counts for nothing rather than at face value.
      const convert = (perCur: Partial<Record<string, number>>): number => {
        let s = 0;
        for (const c in perCur) {
          const v = convertAmount(perCur[c] ?? 0, c, root.currency || 'USD', root.exchangeRate);
          if (v != null) s += v;
        }
        return s;
      };
      const nonVoidKids = (childrenByParent.get(root.id) ?? [])
        .filter(c => c.status !== 'void');
      const sumDn = nonVoidKids
        .filter(c => c.kind === 'debit_note')
        .reduce((s, c) => s + c.total, 0);
      const sumCn = nonVoidKids
        .filter(c => c.kind === 'credit_note')
        .reduce((s, c) => s + c.total, 0);
      // Sum payments across root + every non-void child. The per-
      // currency endpoint returns signed values (credit positive,
      // debit negative). Server chain formula:
      //   inflow = root.paidAmount + ΣDN.paidAmount − Σ|CN.refund|
      // So for root + DN we add the signed value directly (credit
      // payments add, debit refunds subtract); for CN we subtract
      // the magnitude (refund out reduces inflow regardless of sign).
      let inflow = 0;
      const docs = [root, ...nonVoidKids];
      let anyMissing = false;
      for (const d of docs) {
        const t = receivedByCurrency[d.id];
        if (!t) { anyMissing = true; continue; }
        // v-payment-rate — the server's paid figure is already in the
        // document's currency with each payment at its own rate; the
        // per-currency sums can only use the document's rate.
        // (A child in another currency than its root still converts.)
        const sameAsRoot = (d.currency || 'USD') === (root.currency || 'USD');
        const signed = sameAsRoot && typeof d.paidAmount === 'number' ? d.paidAmount : convert(t);
        if (d.kind === 'credit_note') {
          inflow -= Math.abs(signed);
        } else {
          inflow += signed;
        }
      }
      if (anyMissing) {
        // Per-currency totals still loading — fall back to the
        // server's netBalance so the cell isn't blank.
        out[root.id] = root.netBalance ?? (root.total - root.paidAmount);
      } else {
        out[root.id] = root.total + sumDn - sumCn - inflow;
      }
    }
    return out;
  }, [rows, receivedByCurrency]);

  const totalsByCurrency = useMemo(() => {
    const m = new Map<string, { total: number; paid: number; paidByCur: Record<string, number>; remain: number }>();
    for (const r of groupedRows) {
      // Voided rows are still rendered (struck through) so HR can see
      // *what* was cancelled, but they must not skew any footer sum —
      // not Total, not Paid, not Remain. A void is, by definition, a
      // row that doesn't exist in the ledger.
      if (r.status === 'void') continue;
      const c = r.currency || 'USD';
      if (!m.has(c)) m.set(c, { total: 0, paid: 0, paidByCur: {}, remain: 0 });
      const slot = m.get(c)!;
      // CN total represents what we owe the customer → subtract from
      // the running Total. INV + DN add as receivables.
      slot.total += r.kind === 'credit_note' ? -r.total : r.total;
      // CN's paid is a refund — subtract magnitude so the net Paid
      // total reflects what we actually received from the customer.
      slot.paid += r.kind === 'credit_note' ? -Math.abs(r.paidAmount) : r.paidAmount;
      // Per-currency paid columns. Pull from the batched
      // /totals-by-currency map; fall back to the legacy paidAmount
      // bucketed into the row's native currency while the call is
      // still in flight so the footer isn't blank on first paint.
      const perCur = receivedByCurrency[r.id] ?? { [c]: r.paidAmount };
      const sign = r.kind === 'credit_note' ? -1 : 1;
      for (const pc in perCur) {
        slot.paidByCur[pc] = (slot.paidByCur[pc] ?? 0) + sign * (perCur[pc] ?? 0);
      }
      if (!r.parentInvoiceId) {
        // Use the currency-aware AR we computed above (which falls
        // back to netBalance when per-currency totals aren't loaded yet).
        slot.remain += arByRowId[r.id] ?? r.netBalance ?? (r.total - r.paidAmount);
      }
    }
    // v-primary-currency — the company's primary currency's totals row
    // first, then the rest in the Received-column order.
    const order = (cur: string) => {
      const i = receivedCurrencies.indexOf(cur);
      return i < 0 ? receivedCurrencies.length : i;
    };
    return [...m.entries()]
      .map(([currency, sums]) => ({ currency, ...sums }))
      .sort((a, b) => order(a.currency) - order(b.currency));
  }, [groupedRows, receivedByCurrency, arByRowId, receivedCurrencies]);

  const openCreate = (kind: invoicesApi.InvoiceKind) => {
    setFormEditing(null);
    setFormParentPrefill(null);
    setFormKind(kind);
    setFormOpen(true);
  };

  /** Open the form dialog for a credit / debit note pre-pointing at
   *  the given parent invoice. Used by the inline dropdown on each
   *  commercial / tax row so HR doesn't have to manually pick the
   *  parent in the form. */
  const openAdjustment = (parent: invoicesApi.Invoice, kind: 'credit_note' | 'debit_note') => {
    setFormEditing(null);
    setFormParentPrefill(parent.id);
    setFormKind(kind);
    setFormOpen(true);
  };

  /** Switch from the detail dialog into edit-mode on the form dialog
   *  pre-filled with this invoice. The detail dialog closes; on save
   *  the list refetches and the user lands back on the list view. */
  const openEdit = (inv: invoicesApi.Invoice) => {
    setFormEditing(inv);
    setFormParentPrefill(null);
    setFormKind(inv.kind);
    setDetailId(null);
    setFormOpen(true);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await invoicesApi.remove(deleteTarget.id);
      toast.success(`Deleted ${deleteTarget.invoiceNo}`);
      setDeleteTarget(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to delete');
      setDeleteTarget(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="page-header-strip">
        <div>
          <h1 className="text-3xl font-bold">{T.pageTitle ?? t('nav.invoices')}</h1>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button variant="outline" onClick={() => load()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          {/* Settings popup gates Notes / Terms / Discount / Tax on
              the form. Tenant-wide setting; only users with
              invoice.update see updates persist (read is open to
              invoice.view). */}
          {canEdit && (
            <Button variant="outline" size="icon" onClick={() => setSettingsOpen(true)}
                    title="Accountant settings">
              <Settings className="h-4 w-4" />
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() => exportListToExcel({
              filename: T.exportFilename,
              sheetName: T.exportSheet,
              columns: [
                { header: 'Invoice No',    value: r => r.invoiceNo,                                         width: 18 },
                { header: 'Kind',          value: r => r.kind === 'tax' ? 'Tax'
                                                     : r.kind === 'commercial' ? 'Commercial'
                                                     : r.kind === 'credit_note' ? 'Credit Note'
                                                     : r.kind === 'debit_note'  ? 'Debit Note' : r.kind,     width: 14 },
                { header: 'Issue Date',    value: r => r.issueDate,                                          width: 12 },
                { header: 'Due Date',      value: r => r.dueDate ?? '',                                     width: 12 },
                { header: 'Customer',      value: r => r.customerId ? (customerById.get(r.customerId)?.name ?? '') : 'Walk-in', width: 30 },
                { header: 'Currency',      value: r => r.currency,                                          width: 8  },
                { header: 'Subtotal',      value: r => Number(r.subtotal ?? 0),                             width: 12 },
                { header: 'Tax',           value: r => Number(r.taxAmount ?? 0),                            width: 10 },
                { header: 'Discount',      value: r => Number(r.discountAmount ?? 0),                       width: 10 },
                { header: 'Total',         value: r => Number(r.total ?? 0),                                width: 12 },
                // v-primary-currency — Received per currency and the
                // currency-aware AR, as the table shows them (the old
                // Paid / Remain added riel to dollars at face value).
                ...receivedCurrencies.map(c => ({
                  header: `Received (${c})`,
                  value: (r: invoicesApi.Invoice) => Number(
                    (receivedByCurrency[r.id] ?? { [r.currency || 'USD']: r.paidAmount })[c] ?? 0),
                  width: 14,
                })),
                { header: 'AR',            value: r => r.parentInvoiceId ? '' : Number(arByRowId[r.id] ?? r.netBalance ?? ((r.total ?? 0) - (r.paidAmount ?? 0))), width: 12 },
                { header: 'Status',        value: r => r.status,                                            width: 10 },
                { header: 'Notes',         value: r => r.notes ?? '',                                      width: 40 },
              ],
              rows: groupedRows,
            })}
            disabled={groupedRows.length === 0}
            size="icon"
            title={isEncounter ? 'Download the current encounter list as an Excel workbook' : 'Download the current invoice list as an Excel workbook'}
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
          </Button>
          {canAdd && (
            <Button
              variant="outline"
              onClick={() => setBulkUploadOpen(true)}
              title={T.bulkTooltip}
            >
              <Upload className="h-4 w-4 mr-1.5" />
              Bulk Upload
            </Button>
          )}
          {canAdd && (
            // One kind to make (Encounter lens, or a tenant with Tax and
            // both notes switched off) → a plain button, not a one-item menu.
            (fixedKind || kindOptions.length === 2) ? (
              // Encounter lens — single-action button; the kind is
              // already pinned (medical / etc), so no dropdown of
              // sibling kinds. CN/DN are also skipped because
              // Medical Bills have no credit/debit-note siblings.
              <Button onClick={() => openCreate(fixedKind ?? 'commercial')}>
                <Plus className="h-4 w-4 mr-1.5" /> {T.newButton}
              </Button>
            ) : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button>
                    <Plus className="h-4 w-4 mr-1.5" />
                    {T.newButton}
                    <ChevronDown className="ml-2 h-4 w-4 opacity-70" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem onClick={() => openCreate('commercial')}>
                    <FileText className="h-4 w-4 mr-2 text-blue-600" /> Commercial Invoice
                  </DropdownMenuItem>
                  {/* v-invoice-kinds-follow-setup — Accountant settings >
                      Show Tax says whether this tenant issues tax
                      invoices. With it off the form hides every tax
                      field (settings.showTax, below), so offering the
                      kind here just leads to a tax invoice with no tax
                      on it. Mobile's + drops the same entry. */}
                  {settings.showTax && (
                    <DropdownMenuItem onClick={() => openCreate('tax')}>
                      <Receipt className="h-4 w-4 mr-2 text-violet-600" /> Tax Invoice
                    </DropdownMenuItem>
                  )}
                  {showCreditNote && (
                    <DropdownMenuItem onClick={() => openCreate('credit_note')}>
                      <CornerDownRight className="h-4 w-4 mr-2 text-emerald-600" /> Credit Note
                    </DropdownMenuItem>
                  )}
                  {showDebitNote && (
                    <DropdownMenuItem onClick={() => openCreate('debit_note')}>
                      <CornerUpRight className="h-4 w-4 mr-2 text-amber-600" /> Debit Note
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )
          )}
        </div>
      </div>

      <Card>
        <CardHeader className="pb-3">
          {/* v-mobile-scrollable-filter-strip — on mobile the row
              stays on ONE line and the container scrolls
              horizontally; on sm: falls back to the original
              justify-between + flex-wrap. Same treatment across
              every list page (Bills, Quotations, Vendors, ...). */}
          <div className="filter-strip">
              {/* Kind tabs — hidden when a fixedKind is pinned (Encounter
                  lens narrows the list to a single kind, so the switcher
                  would be dead controls). */}
              {!fixedKind && showKindFilter && (
                <DropdownSelect
                  value={kindFilter}
                  onChange={e => setKindFilter(e.target.value as typeof kindFilter)}
                  className="h-9 rounded-md border border-input bg-transparent px-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring shrink-0"
                  aria-label="Filter by kind"
                >
                  {kindOptions.map(f => (
                    <option key={f.value} value={f.value}>{f.label}</option>
                  ))}
                </DropdownSelect>
              )}
              <div className="flex items-center gap-2 shrink-0">
                {/* Date range — inclusive, either end may be open. Backend
                    returns the most recent rows; the range narrows the
                    loaded page so HR doesn't need to re-fetch per scrub. */}
                <Label className="text-xs text-gray-500">From</Label>
                <DateInput
                  value={dateFrom || null}
                  onChange={v => setDateFrom(v ?? '')}
                  max={dateTo || undefined}
                />
                <Label className="text-xs text-gray-500">To</Label>
                <DateInput
                  value={dateTo || null}
                  onChange={v => setDateTo(v ?? '')}
                  min={dateFrom || undefined}
                />
                <div className="relative">
                  <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400" />
                  <Input
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    placeholder="Search invoice no, customer, notes…"
                    className="h-9 pl-7 w-64 text-sm"
                  />
                </div>
                {/* One Clear that resets every filter (kind, dates,
                    search) — shown only when something is set. */}
                {filtersActive && (
                  <Button size="sm" variant="ghost" className="h-9 shrink-0" onClick={clearFilters}>
                    Clear
                  </Button>
                )}
              </div>
            </div>
        </CardHeader>
        <CardContent>
          {loading && rows.length === 0 ? (
            <TableRowsSkeleton rows={8} columns={8} />
          ) : loadError && rows.length === 0 ? (
            <ListError message={loadError} onRetry={() => { void load(); }} />
          ) : groupedRows.length === 0 ? (
            <ListEmpty noun="invoices" filtered={filtersActive} />
          ) : (
            <>
              {/* Scrollable table container — keeps both vertical
                  overflow (long lists) and horizontal overflow (wide
                  column set) bounded to the table area instead of
                  letting the page itself scroll. The sticky TableHeader
                  + TableFooter pin the column labels and the totals
                  band while the body scrolls beneath them. */}
              <ListTable>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[160px]">Invoice No.</TableHead>
                    <TableHead className="w-[130px]">Type</TableHead>
                    <TableHead>Customer</TableHead>
                    <TableHead>Issue Date</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    {showRateCol && <TableHead className="text-right w-[100px]">Exchange Rate</TableHead>}
                    {receivedCurrencies.map(c => (
                      <TableHead key={c} className="text-right w-[110px]">Received ({c})</TableHead>
                    ))}
                    <TableHead className="text-right">
                      <TooltipProvider>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="inline-flex items-center gap-1 cursor-help">
                              AR
                              <Info className="h-3 w-3 text-gray-400" />
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>Accounts Receivable — what the customer still owes after the full ledger (invoice + DN − CN − net payments).</TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    </TableHead>
                    <TableHead className="w-[110px]">Status</TableHead>
                    <TableHead className="w-[130px]">{isEncounter ? 'Cashier' : 'Seller'}</TableHead>
                    <TableHead className="text-right w-[160px]">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pagination.paginatedItems.map(inv => {
                    const isAdjustment = !!inv.parentInvoiceId;
                    const isVoid = inv.status === 'void';
                    // Voided rows: strike + grey out so the row reads
                    // "cancelled, ignore" at a glance. Cells still
                    // render (operators want to see *what* was voided),
                    // they just no longer count in the footer sum.
                    const rowClass = [
                      // v-invoice-row-click — the whole row opens the
                      // detail dialog, same as the eye button. Matches
                      // Bookings / Approvals / Announcements, which
                      // already treat a list row as a link.
                      'cursor-pointer hover:bg-gray-50',
                      isAdjustment ? 'bg-slate-50/50' : '',
                      isVoid ? 'line-through text-gray-400' : '',
                    ].filter(Boolean).join(' ');
                    return (
                    <TableRow key={inv.id} className={rowClass} onClick={() => setDetailId(inv.id)}>
                      <TableCell className="tabular-nums text-sm">
                        {isAdjustment && (
                          <span className="text-gray-400 mr-1.5" title="Adjusts the parent invoice above">↳</span>
                        )}
                        {inv.invoiceNo}
                      </TableCell>
                      <TableCell>
                        {/* POS chip (V135) overrides the kind chip so
                            the list distinguishes counter sales from
                            regular invoices at a glance. */}
                        {inv.posOrderId ? (
                          <Badge variant="outline" className="gap-1 border-emerald-300 text-emerald-700 bg-emerald-50">
                            POS
                          </Badge>
                        ) : (
                          <Badge variant="outline" className={`gap-1 ${KIND_BADGE_CLASS[inv.kind]}`}>
                            {KIND_LABEL[inv.kind]}
                          </Badge>
                        )}
                        {/* v-recurring-items — billed by a repeating line. */}
                        {inv.recurringOrigin && (
                          <Badge
                            variant="outline"
                            className={`ml-1 px-1.5 align-middle ${TONE_CLASS.neutral}`}
                            title={t('invoice.recurring.generated', 'Billed by a repeating item')}
                            aria-label={t('invoice.recurring.generated', 'Billed by a repeating item')}
                          >
                            <Repeat className="h-3 w-3" />
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-sm">
                        {/* No customerId at all = walk-in (V357 made it
                            optional). An id that does not resolve is a
                            different thing — a deleted customer — and
                            still reads as (unknown). */}
                        {inv.customerId
                          ? (customerById.get(inv.customerId)?.name
                              ?? <span className="text-gray-400">(unknown)</span>)
                          : <span className="text-gray-400">Walk-in</span>}
                      </TableCell>
                      <TableCell className="text-sm text-gray-600">{formatDate(inv.issueDate)}</TableCell>
                      {/* CN amount represents money we owe customer →
                          render signed negative in red so the column
                          and footer sum match the ledger direction. */}
                      <TableCell className={`text-right text-sm tabular-nums ${
                        inv.kind === 'credit_note' ? 'text-red-700' : ''
                      }`}>
                        {inv.kind === 'credit_note'
                          ? `− ${fmtMoney(inv.total, inv.currency)}`
                          : fmtMoney(inv.total, inv.currency)}
                      </TableCell>
                      {showRateCol && (
                        <TableCell className="text-right tabular-nums text-sm text-gray-600">
                          {inv.exchangeRate ? inv.exchangeRate.toLocaleString('en-US') : '—'}
                        </TableCell>
                      )}
                      {/* Paid display rules:
                          - Adjustment with zero paid → em-dash (no
                            payment recorded yet; "$0.00" reads like
                            a real receipt and clutters the column).
                          - CN with payment → "− $X" in red (refund =
                            money out, signed for ledger clarity).
                          - INV / DN → plain gray amount. */}
                      {/* Per-currency Received columns. Pulled from the
                       *  batched /totals-by-currency call after the list
                       *  resolves. Falls back to the legacy paidAmount
                       *  in the invoice's native currency while the
                       *  batched call is still in flight so the table
                       *  isn't visibly blank on first paint. */}
                      {(() => {
                        // Before the batched call lands, the legacy
                        // paidAmount sits in the row's own currency.
                        const totals = receivedByCurrency[inv.id] ?? { [inv.currency || 'USD']: inv.paidAmount };
                        const isCn = inv.kind === 'credit_note';
                        const cellClass = isCn ? 'text-red-700' : 'text-gray-600';
                        const render = (val: number, cur: string) => {
                          // inline-block breaks text-decoration
                          // inheritance from the parent row, so a
                          // voided row's line-through doesn't stack
                          // on top of the em-dash glyph (which would
                          // otherwise look like a double horizontal
                          // line — bad UI).
                          if (!val) return <span className="text-gray-300 inline-block">—</span>;
                          return isCn
                            ? `− ${fmtMoney(Math.abs(val), cur)}`
                            : fmtMoney(val, cur);
                        };
                        return (
                          <>
                            {receivedCurrencies.map(c => (
                              <TableCell key={c} className={`text-right text-sm tabular-nums ${cellClass}`}>
                                {render(totals[c] ?? 0, c)}
                              </TableCell>
                            ))}
                          </>
                        );
                      })()}
                      {/* Remain is meaningful only on the root invoice
                          — CN/DN rows already roll their balance up
                          into the parent's netBalance. Show a muted
                          em-dash on adjustment rows so the column
                          stays visually aligned. */}
                      {/* AR = currency-aware chain net. Server's
                          netBalance is currency-blind so a mixed-
                          currency payment chain produces a garbage
                          figure (e.g. − $164,959.76 on a $165 invoice
                          paid partly in KHR). arByRowId walks the chain
                          with the invoice's exchange rate; falls back
                          to netBalance on first paint. */}
                      <TableCell className={`text-right text-sm tabular-nums ${
                        isAdjustment ? 'text-gray-300'
                          : (arByRowId[inv.id] ?? inv.netBalance ?? (inv.total - inv.paidAmount)) > 0 ? 'text-red-700 font-medium'
                          : 'text-gray-500'
                      }`}>
                        {isAdjustment ? '—' : fmtMoney(arByRowId[inv.id] ?? inv.netBalance ?? (inv.total - inv.paidAmount), inv.currency)}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={`capitalize ${STATUS_BADGE_CLASS(inv.status)}`}>
                          {inv.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-sm text-gray-600 truncate max-w-[130px]" title={inv.createdByName ?? ''}>
                        {inv.createdByName ?? '—'}
                        {/* v-doc-audit-line — last editor under the seller, only when it's someone else */}
                        {inv.updatedByName && inv.updatedByName !== inv.createdByName && (
                          <div className="text-[11px] text-gray-500 truncate" title={`Edited by ${inv.updatedByName}`}>
                            edited by {inv.updatedByName}
                          </div>
                        )}
                      </TableCell>
                      {/* Actions swallow the click so a button does its
                          own job instead of also opening the detail
                          dialog underneath it. */}
                      <TableCell className="text-right" onClick={e => e.stopPropagation()}>
                        <div className="inline-flex gap-1">
                          {/* View — icon-only, tooltip carries the
                              label. Frees width in the Actions column
                              for the new Copy button next to it. */}
                          <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setDetailId(inv.id)} title="View">
                            <Eye className="h-3 w-3" />
                          </Button>
                          {/* Copy — only surfaces on Progress / Paid
                              rows (the ones with a settled shape worth
                              duplicating). Draft is edited directly;
                              CN/DN adjustments have their own flow;
                              void/overdue rarely mean "run this again".
                              Also hidden on the Encounter tab — its
                              form dialog doesn't accept copyFrom yet.
                              Opens the form in NEW mode with items
                              pre-filled from this invoice but the
                              customer left blank so the operator picks
                              fresh. */}
                          {canAdd && !isEncounter && !isAdjustment && (inv.status === 'progress' || inv.status === 'paid') && (
                            <Button size="sm" variant="ghost" className="h-7 px-2"
                              onClick={async () => {
                                // The list payload can carry an empty
                                // items[] (hydrated only on the
                                // single-row GET), which would leave
                                // the copied form's Line items row
                                // blank. Fetch the full invoice first
                                // so the pre-fill has real rows to
                                // copy. Fall back to the list row on
                                // error rather than blocking.
                                try {
                                  const full = await invoicesApi.get(inv.id);
                                  setFormKind(full.kind);
                                  setFormEditing(null);
                                  setFormCopyFrom(full);
                                } catch {
                                  setFormKind(inv.kind);
                                  setFormEditing(null);
                                  setFormCopyFrom(inv);
                                }
                                setFormOpen(true);
                              }}
                              title="Copy — new invoice, same items">
                              <Copy className="h-3 w-3" />
                            </Button>
                          )}
                          {/* Only root invoices (commercial / tax) can
                              carry adjustments; voided rows are sealed.
                              The dropdown skips the parent-picker step
                              in the form by setting formParentPrefill.
                              Encounters / Tuition rows omit the CN/DN
                              button — their parent-kind isn't in the
                              rootInvoiceOptions filter, and the backend
                              CHECK constraint restricts adjustment
                              parents to commercial/tax anyway. */}
                          {canAdd && !isAdjustment && inv.status !== 'void'
                            && (inv.kind === 'commercial' || inv.kind === 'tax')
                            && (showCreditNote || showDebitNote) && (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button size="sm" variant="ghost" className="h-7 px-2" title="Add adjustment note">
                                  <Plus className="h-3 w-3" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                {showCreditNote && (
                                  <DropdownMenuItem onClick={() => openAdjustment(inv, 'credit_note')}>
                                    <CornerDownRight className="h-3.5 w-3.5 mr-2 text-emerald-600" /> Credit Note
                                  </DropdownMenuItem>
                                )}
                                {showDebitNote && (
                                  <DropdownMenuItem onClick={() => openAdjustment(inv, 'debit_note')}>
                                    <CornerUpRight className="h-3.5 w-3.5 mr-2 text-amber-600" /> Debit Note
                                  </DropdownMenuItem>
                                )}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          )}
                          {canRemove && inv.status === 'draft' && (
                            <Button
                              size="sm" variant="ghost"
                              className="h-7 text-red-600 hover:text-red-700 hover:bg-red-50"
                              onClick={() => setDeleteTarget(inv)}
                              title="Delete draft"
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                    );
                  })}
                </TableBody>
                {totalsByCurrency.length > 0 && (
                  <TableFooter>
                    {totalsByCurrency.map(t => (
                      <TableRow key={t.currency}>
                        <TableCell colSpan={4} className="text-right text-xs font-semibold text-gray-600">
                          Totals ({t.currency})
                        </TableCell>
                        <TableCell className="text-right text-sm font-semibold tabular-nums">
                          {fmtMoney(t.total, t.currency)}
                        </TableCell>
                        {/* Exchange Rate has no meaningful sum across rows —
                            filler to keep the Received/AR cells aligned
                            under their own headers. */}
                        {showRateCol && <TableCell />}
                        {receivedCurrencies.map(c => (
                          <TableCell key={c} className="text-right text-sm font-semibold tabular-nums text-emerald-700">
                            {fmtMoney(t.paidByCur[c] ?? 0, c)}
                          </TableCell>
                        ))}
                        <TableCell className={`text-right text-sm font-semibold tabular-nums ${
                          t.remain > 0 ? 'text-red-700' : 'text-gray-500'
                        }`}>
                          {fmtMoney(t.remain, t.currency)}
                        </TableCell>
                        {/* Trailing filler must span Status + Seller/Cashier +
                            Actions — 3 cells. Was 2, leaving the Actions
                            column as a visible empty rectangle on the totals
                            rows. */}
                        <TableCell colSpan={3} />
                      </TableRow>
                    ))}
                  </TableFooter>
                )}
              </ListTable>
              {groupedRows.length > 0 && (
                <Pagination
                  currentPage={pagination.currentPage}
                  totalPages={pagination.totalPages}
                  onPageChange={pagination.goToPage}
                  startIndex={pagination.startIndex}
                  endIndex={pagination.endIndex}
                  totalItems={pagination.totalItems}
                />
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Create / edit dialog — Encounter lens uses a purpose-built
          medical form (Prescription / Services / Lab / Imaging
          sections + Diagnosis) via EncounterFormDialog; every other
          kind stays on the shared InvoiceFormDialog. */}
      {isEncounter ? (
        <EncounterFormDialog
          open={formOpen}
          onOpenChange={(o) => { setFormOpen(o); if (!o) { setFormEditing(null); setFormParentPrefill(null); } }}
          customers={customers}
          editing={formEditing}
          onCreated={async (created) => {
            setFormOpen(false);
            setFormEditing(null);
            setFormParentPrefill(null);
            await load();
            // Encounters don't chain to the Telegram auto-send — the
            // detail dialog still exposes the manual send option.
            void created;
          }}
        />
      ) : (
      <InvoiceFormDialog
        open={formOpen}
        onOpenChange={(o) => { setFormOpen(o); if (!o) { setFormEditing(null); setFormCopyFrom(null); setFormParentPrefill(null); } }}
        kind={formKind}
        customers={customers}
        setCustomers={setCustomers}
        invoices={rows}
        editing={formEditing}
        copyFrom={formCopyFrom}
        parentPrefill={formParentPrefill}
        settings={settings}
        onCreated={async (created) => {
          setFormOpen(false);
          setFormEditing(null);
          setFormCopyFrom(null);
          setFormParentPrefill(null);
          await load();
          // Chain to the image-based Telegram send when the form
          // returns a freshly-issued (status=progress) primary
          // document. Opens the detail dialog with autoSendTelegram=true
          // — the dialog mounts the print template, captures it as
          // PNG, and fires sendTelegram. Adjustments (CN/DN) and
          // anything still in draft skip this chain.
          // v-pay-now — an invoice paid on creation goes out too, PAID.
          if (created && (created.status === 'progress' || created.status === 'paid')
              && (created.kind === 'commercial' || created.kind === 'tax')) {
            setAutoSendTelegram(true);
            setDetailId(created.id);
          }
        }}
      />
      )}

      {/* Sale-side Accountant settings popup. Independent from the
          Bill page's popup — each scope has its own row + audit. */}
      <AccountingSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        scope="sale"
        onSaved={setSettings}
      />

      {/* Bulk upload from Excel — parses on the FE and POSTs each
          invoice through the standard create endpoint with the
          concurrency cap used by the Employee importer. */}
      <BulkUploadInvoicesDialog
        open={bulkUploadOpen}
        onOpenChange={setBulkUploadOpen}
        customers={customers}
        existingInvoiceNos={rows.map(r => r.invoiceNo)}
        onImported={() => { void load(); }}
      />

      {/* Detail dialog */}
      {detailId && (
        <InvoiceDetailDialog
          invoiceId={detailId}
          customers={customers}
          canEdit={canEdit}
          settings={settings}
          autoSendTelegram={autoSendTelegram}
          onAutoSendConsumed={() => setAutoSendTelegram(false)}
          onClose={() => { setDetailId(null); setAutoSendTelegram(false); }}
          onChanged={() => { void load(); }}
          onEdit={openEdit}
          onOpenInvoice={id => { setAutoSendTelegram(false); setDetailId(id); }}
        />
      )}

      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleteTarget?.invoiceNo}?</AlertDialogTitle>
            <AlertDialogDescription>
              Hard delete is only allowed on drafts — the row is removed completely.
              For issued invoices use Void instead so the legal record stays auditable.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-red-600 text-white hover:bg-red-700">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* v-recurring-items — repeating lines                                        */
/* -------------------------------------------------------------------------- */
/** Only these kinds may carry repeating lines (the server refuses the rest). */
const canRepeatKind = (kind: invoicesApi.InvoiceKind): boolean => kind === 'commercial' || kind === 'tax';

const freqLabel = (t: (key: string, fallback?: string) => string, f: invoicesApi.InvoiceItemFrequency): string =>
  t(`invoice.recurring.freq.${f}`, invoicesApi.INVOICE_ITEM_FREQUENCY_LABELS[f]);

/** Line-item grid spans. Header and rows read the same map, so they
 *  cannot drift apart. The plain set is the long-standing 12-column
 *  layout; the STOCK set adds a one-track "Stock" column right before Qty
 *  (what is left of a stock-capped line's item — v-invoice-stock-column)
 *  on 24 tracks with the same proportions, taking one track from Total.
 *
 *  v-recurring-invoice — there is no Frequency column: an invoice repeats
 *  as a whole (the Recurring switch above the lines), never per line. */
const LINE_COLS_PLAIN = {
  grid: 'grid-cols-12', name: 'col-span-3', spec: 'col-span-2', stock: '',
  qty: 'col-span-1', uom: 'col-span-1', price: 'col-span-2', total: 'col-span-3',
} as const;
const LINE_COLS_STOCK = {
  grid: 'grid-cols-24', name: 'col-span-6', spec: 'col-span-4', stock: 'col-span-1',
  qty: 'col-span-2', uom: 'col-span-2', price: 'col-span-4', total: 'col-span-5',
} as const;

/** The After-name list's "None" — a Select item cannot carry ''. */
const SUFFIX_NONE = '__none__';

/** Mirrors the server's title check for a recurring line (a loaded custom
 *  template, or a name typed with a placeholder): names are
 *  case-insensitive and may carry inner spaces; anything else between
 *  double braces, or an unclosed pair, is refused. */
const TITLE_TOKEN = /\{\{\s*([A-Za-z_]*)\s*\}\}/g;
const KNOWN_PLACEHOLDERS = new Set<string>(invoicesApi.RECURRING_TITLE_PLACEHOLDERS);
function titleProblem(name: string): { unknown: string } | { unclosed: true } | null {
  const unknown: string[] = [];
  const rest = name.replace(TITLE_TOKEN, (tok: string, key: string) => {
    if (!KNOWN_PLACEHOLDERS.has(key.toUpperCase())) unknown.push(tok.replace(/\s+/g, ''));
    return '';
  });
  if (unknown.length > 0) return { unknown: unknown[0] };
  if (rest.includes('{{') || rest.includes('}}')) return { unclosed: true };
  return null;
}

/** Schedule state colours (statusTones): Active green, Paused amber,
 *  Cancelled / Completed slate. */
const SCHEDULE_STATUS_CLASS: Record<invoicesApi.RecurringScheduleStatus, string> = {
  ACTIVE:    TONE_CLASS.success,
  PAUSED:    TONE_CLASS.attention,
  CANCELLED: TONE_CLASS.neutral,
  COMPLETED: TONE_CLASS.neutral,
};
const SCHEDULE_STATUS_LABEL: Record<invoicesApi.RecurringScheduleStatus, string> = {
  ACTIVE: 'Active', PAUSED: 'Paused', CANCELLED: 'Cancelled', COMPLETED: 'Completed',
};
const DELIVERY_STATUS_LABEL: Record<invoicesApi.RecurringDeliveryStatus, string> = {
  SENT: 'Sent', PENDING: 'Pending', FAILED: 'Failed',
};

/* -------------------------------------------------------------------------- */
/* Create-invoice dialog                                                      */
/* -------------------------------------------------------------------------- */
interface FormItem {
  name: string;
  /** Free-form specification (DB column: description). */
  description?: string;
  /** UOM string. */
  unit?: string;
  quantity: string;
  unitPrice: string;
  /** Stock item FK when this line was picked from the catalog. Drives
   *  the V118 Phase-2 server-side decrement of {@code stock_items.stock_qty}.
   *  Lines typed ad-hoc leave this null and don't touch inventory. */
  stockItemId?: string | null;
  /** Holds the raw text the user is typing in the Total cell while
   *  that cell has focus. Lets the input stay controlled without
   *  glitching against the round-trip rounded value (the canonical
   *  state is still {@link #unitPrice}; we back-compute it on every
   *  total keystroke). Cleared on blur. */
  totalEditing?: string;
  /** v-recurring-invoice — the title suffix this line carries ('' for
   *  none); `name` is the name before it. The invoice's suffix
   *  (RecurringInvoice.suffix) is set on every line; it is kept per line
   *  only so a loaded custom template ("Rent {{PERIOD}}", suffix '')
   *  saves back exactly as typed. */
  suffix: string;
  /** The schedule the loaded line belongs to — sent back unchanged;
   *  null for new and copied lines. */
  recurringItemId: string | null;
  /** The recurrence this line was loaded with (null = one-time); absent
   *  on a line added here, which follows the invoice's. What a live
   *  invoice keeping its schedules as they are sends (sendPlan 'loaded'). */
  asLoaded?: RecurringInvoice | null;
}

const blankItem: FormItem = {
  name: '', description: '', unit: '', quantity: '1', unitPrice: '0', stockItemId: null,
  suffix: '', recurringItemId: null,
};

// StockItemPicker moved to ../common/StockItemPicker so Quotations
// and Vouchers can mount the same picker without duplicating the
// popover + search logic.

function InvoiceFormDialog({
  open, onOpenChange, kind, customers, setCustomers, invoices, editing, copyFrom, parentPrefill, settings, onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  kind: invoicesApi.InvoiceKind;
  customers: customersApi.Customer[];
  /** v-customer-quickadd — passed through so the inline
   *  "Add customer" flow can extend the parent's cached list. */
  setCustomers: React.Dispatch<React.SetStateAction<customersApi.Customer[]>>;
  invoices: invoicesApi.Invoice[];
  /** When set, the dialog runs in edit mode against this invoice
   *  instead of creating a new one. Submit calls PUT /invoices/{id}
   *  instead of POST /invoices. */
  editing?: invoicesApi.Invoice | null;
  /** Copy source. When set (and {@code editing} is null), the dialog
   *  opens in NEW mode with line items pre-populated from this
   *  invoice's rows plus currency / discount / tax carry-over. The
   *  customer is LEFT BLANK so the operator picks a (possibly
   *  different) recipient. Invoice number is auto-minted. */
  copyFrom?: invoicesApi.Invoice | null;
  /** When set on a create-mode open, seeds parentInvoiceId so the
   *  parent picker is pre-filled. Used by the inline "adjust"
   *  dropdown on commercial / tax rows. */
  parentPrefill?: string | null;
  /** Tenant-wide toggles driving which optional sections of the form
   *  render (Notes / Terms / Discount / Tax). Comes from the
   *  Accountant Settings popup; falls back to "all on" if the
   *  parent didn't pass it. */
  settings: accountingSettingsApi.AccountingSettings;
  /** Fired after Save & Close. The {@code created} arg carries the
   *  just-persisted invoice so the parent can chain a follow-up
   *  (open detail, fire the image-based Telegram). Undefined when
   *  the source path doesn't have a row to forward (e.g. "Save & add
   *  new" which keeps the dialog open). */
  onCreated: (created?: invoicesApi.Invoice) => Promise<void> | void;
}) {
  const isAdjustment = kind === 'credit_note' || kind === 'debit_note';
  const isEdit = !!editing;
  const { t } = useI18n();
  const { formatDate } = useDateFormat();
  /** v-recurring-invoice — whether this invoice may repeat: commercial /
   *  tax only, and never one the server itself billed from a recurring
   *  invoice. Without it there is no Recurring switch and every line goes
   *  out ONE_TIME. Recurring belongs to the WHOLE invoice — one frequency,
   *  end date and title suffix that every item follows, as on mobile
   *  (utils/recurringInvoice mirrors the app's recurringItems). */
  const canRepeat = canRepeatKind(kind) && !editing?.recurringOrigin;
  /** An issued invoice being edited: its schedules change only on the
   *  operator's explicit "Apply" (see askApplyRecurring). */
  const isLive = isEdit && editing?.status !== 'draft';

  const [customerId, setCustomerId] = useState('');
  /** The picked customer's Telegram link: true / false once known, null
   *  while unknown (still asking, or the check failed). The Recurring
   *  switch exists only while it is true. Kept with the customer it is
   *  about, so the render that switches customers never shows the
   *  previous one's. */
  const [tg, setTg] = useState<{ customerId: string; linked: boolean | null } | null>(null);
  /** Bumped to ask again after a failed check. */
  const [tgAttempt, setTgAttempt] = useState(0);
  useEffect(() => {
    const id = customerId;
    if (!open || !canRepeat || !id) return;
    let live = true;
    invoicesApi.recurringEligibility(id)
      .then(r => { if (live) setTg({ customerId: id, linked: !!r.telegramLinked }); })
      // Failed: unknown, so Recurring stays hidden.
      .catch(() => { if (live) setTg({ customerId: id, linked: null }); });
    return () => { live = false; };
  }, [open, canRepeat, customerId, tgAttempt]);
  const tgAnswer = tg && tg.customerId === customerId ? tg : null;
  const tgLinked: boolean | null = tgAnswer ? tgAnswer.linked : null;
  const tgFailed = !!tgAnswer && tgAnswer.linked === null;

  /** v-recurring-invoice — the invoice's recurrence; null = one-time, the
   *  default. Kept while the switch is hidden (customer not linked), so it
   *  comes back when a linked customer is picked again. */
  const [rec, setRec] = useState<RecurringInvoice | null>(null);
  /** What Recurring held when it was last turned off — turning it back
   *  on restores it. */
  const lastRec = useRef<RecurringInvoice | null>(null);
  /** Recurring is off only because the invoice's schedules have all
   *  stopped (see linkedOpen), not because anyone turned it off: a save
   *  then leaves the lines as loaded. Cleared by the switch. */
  const recAutoOff = useRef(false);
  /** Lines that point at a schedule — the invoice has been live with a
   *  recurrence. */
  const hadSchedule = !!editing?.items.some(it => it.recurringItemId != null);
  /** For a live invoice whose lines point at schedules: whether any of
   *  those is still open (ACTIVE / PAUSED). A cancelled one's lines still
   *  say MONTHLY; shown on here, the "Apply" of the next typo fix would
   *  start billing the customer again. So a recurrence that has stopped
   *  loads OFF, and turning it on is a choice. Null while unknown; a
   *  failed read counts as open (asked, as before). Kept with its invoice. */
  const [overview, setOverview] = useState<{ of: invoicesApi.Invoice; open: boolean } | null>(null);
  useEffect(() => {
    const inv = editing;
    if (!open || !inv || inv.status === 'draft') return;
    const ids = new Set(inv.items.map(i => i.recurringItemId).filter((x): x is string => !!x));
    if (ids.size === 0) return;
    let live = true;
    invoicesApi.recurringOverview(inv.id)
      .then(o => {
        if (!live) return;
        const stillOpen = (o.schedules ?? []).some(s => ids.has(s.id) && isOpenSchedule(s));
        if (!stillOpen) {
          lastRec.current = recurringOf(inv.items);
          recAutoOff.current = true;
          setRec(null);
        }
        setOverview({ of: inv, open: stillOpen });
      })
      .catch(() => { if (live) setOverview({ of: inv, open: true }); });
    return () => { live = false; };
    // `invoices` too: the reset effect below re-runs on it and turns
    // Recurring back on from the lines, so this has to land after it again.
  }, [open, editing, invoices]);
  const linkedOpen: boolean | null = overview && overview.of === editing ? overview.open : null;
  /** Nothing about this invoice's schedules is still to be read. */
  const recOverviewReady = !(isLive && hadSchedule) || linkedOpen !== null;
  /** The Recurring switch (and its fields) exist only for a customer
   *  known to be linked to the bot. No customer, not linked, still asking
   *  or the check failed: hidden — and, on a live invoice, until its
   *  schedules are read. */
  const recVisible = canRepeat && tgLinked === true && recOverviewReady;
  /** The switch is on: the invoice is recurring and its fields show. */
  const recOn = recVisible && rec !== null;
  /** The recurrence the invoice was loaded with (null for one-time). */
  const loadedRec = useMemo(() => recurringOf(editing?.items ?? []), [editing]);
  /** The invoice's recurrence as this save stands. While the switch
   *  shows, what it says; hidden, a new or draft invoice is one-time and a
   *  live one keeps what it was loaded with (its schedules are managed
   *  from the detail dialog, out of sight here). */
  const effective: RecurringInvoice | null = !canRepeat ? null
    : recVisible ? rec
    : isLive ? loadedRec
    : null;
  /** The explicit decision when saving a live invoice with repeating
   *  items: true = Apply, false = Keep as is, null = dismissed (no save). */
  const applyAskRef = useRef<((choice: boolean | null) => void) | null>(null);
  const [applyAskOpen, setApplyAskOpen] = useState(false);
  const askApplyRecurring = () => new Promise<boolean | null>(resolve => {
    applyAskRef.current = resolve;
    setApplyAskOpen(true);
  });
  const settleApplyAsk = (choice: boolean | null) => {
    const resolve = applyAskRef.current;
    applyAskRef.current = null;
    setApplyAskOpen(false);
    resolve?.(choice);
  };
  // v-customer-quickadd — inline "Add customer" flow for the picker,
  // same shape POS uses.
  const quickAdd = useCustomerQuickAdd({
    customers,
    setCustomers,
    onSelect: id => setCustomerId(id),
  });
  const [parentInvoiceId, setParentInvoiceId] = useState('');
  /** Document number — pre-filled from /invoices/next-number on open
   *  for fresh creates and from the row on edit. Free-form input so
   *  HR can override the auto-sequential when needed (e.g. matching
   *  an external paper invoice). */
  const [invoiceNo, setInvoiceNo] = useState('');
  const [issueDate, setIssueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [exchangeRate, setExchangeRate] = useState('');
  // Tenant currency settings (V166). Drives the Currency dropdown
  // options + the default currency / exchange rate for fresh
  // invoices. Read through usePrimaryCurrency — open to every signed-in
  // user, where the full settings need settings:view and a 403 used to
  // leave a riel / won company's invoice in USD. A Settings > Currency
  // save in this tab reaches the hook at once.
  const companyCcy = usePrimaryCurrency();
  const currencySettings = useMemo(() => (companyCcy.known
    ? { primaryCurrency: companyCcy.primary, secondaryCurrency: companyCcy.secondary, secondaryRate: companyCcy.rate }
    : null), [companyCcy.known, companyCcy.primary, companyCcy.secondary, companyCcy.rate]);
  /** The company's rate for a fresh invoice — none at a one-currency
   *  company, which has nothing to convert to. */
  const companyRateText = currencySettings?.secondaryCurrency && currencySettings.secondaryRate
    ? String(currencySettings.secondaryRate) : '';
  // The company's currencies, plus the invoice's own when it is in one
  // the company no longer uses (editing an older invoice).
  const currencyOptions = useMemo(() => {
    const out: string[] = [];
    for (const c of [currencySettings?.primaryCurrency, currencySettings?.secondaryCurrency, currency]) {
      if (c && !out.includes(c)) out.push(c);
    }
    return out;
  }, [currencySettings, currency]);
  const [items, setItems] = useState<FormItem[]>([{ ...blankItem }]);
  // Catalog cache for the per-line stock-item picker (V118 Phase-2).
  // Loaded lazily the first time the user opens the picker so the dialog's
  // initial render stays light when the operator is just adding ad-hoc lines.
  const [stockCatalog, setStockCatalog] = useState<itemsApi.Item[]>([]);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  // Per-tenant gate from the Items → Settings dialog (V120). When
  // false, the catalog picker icon is hidden and lines fall back to
  // the free-text Item column. Soft-fail to false on 403 so a tenant
  // without stock permissions doesn't see a broken picker.
  const [pickerEnabled, setPickerEnabled] = useState(false);
  /** V302 phase 2 — barcode feature gate. When on, a scan input
   *  appears above the line-items table so a physical scanner adds
   *  matching items straight into the invoice. */
  const [barcodeFeatureOn, setBarcodeFeatureOn] = useState(false);
  useEffect(() => {
    itemsApi.getUsageSettings()
      .then(s => {
        setPickerEnabled(s.enabledForInvoice);
        setBarcodeFeatureOn(s.enabledForBarcode);
      })
      .catch(() => { setPickerEnabled(false); setBarcodeFeatureOn(false); });
  }, []);
  // Recent-line-items dropdown — surfaces the last 5 names HR typed
  // across all three doc forms (invoice / quotation / voucher).
  // `focusedItemIdx` tracks which row's Item input is currently
  // active; the dropdown only renders for that row + only when the
  // name is empty (no point suggesting recents over their own typing).
  const [focusedItemIdx, setFocusedItemIdx] = useState<number | null>(null);
  const [recentItems, setRecentItems] = useState(() => getRecentLineItems());
  const ensureCatalog = async () => {
    if (catalogLoaded) return;
    try {
      const res = await itemsApi.list({ size: 1000, images: 'ref' });
      setStockCatalog(res.content ?? []);
    } catch {
      // Silent fail: a 403 (no stock perm) just leaves the picker empty —
      // free-text lines still work.
    } finally {
      setCatalogLoaded(true);
    }
  };
  const [taxType, setTaxType] = useState<invoicesApi.InvoiceTaxType | ''>('');
  const [taxAmount, setTaxAmount] = useState('0');
  const [discountType, setDiscountType] = useState<invoicesApi.DiscountType>('amount');
  const [discountValue, setDiscountValue] = useState('0');
  const [notes, setNotes] = useState('');
  const [terms, setTerms] = useState('');
  /** V-invoice-purpose — controlled by the Sale-scope `showPurpose`
   *  toggle in Accountant Settings. Reset on cancel / new / copy;
   *  seeded from the row on edit; sent as trimmed value or omitted
   *  on save. Rendered next to Notes/Terms below the line-items
   *  block. */
  const [purpose, setPurpose] = useState('');
  /** V-invoice-purpose-picker — distinct purposes the tenant has
   *  used before, fed to the Purpose SearchablePicker below.
   *  Loaded once when the dialog mounts (see the useEffect further
   *  down) so subsequent form opens hit the network again and pick
   *  up any newly-typed values. Empty list is fine — the picker's
   *  inline "create" affordance handles first-use tenants. */
  const [purposeOptions, setPurposeOptions] = useState<string[]>([]);
  /** The active template's default note — a new invoice's Notes start
   *  with it, so it can be read and edited per invoice before it
   *  prints. Empty when the template has none or hides notes. */
  const [templateNote, setTemplateNote] = useState('');
  /** The note last filled in automatically — Notes still holding it
   *  means nothing was typed, so a newer template note may replace it. */
  const autoNoteRef = useRef('');
  const [saving, setSaving] = useState(false);

  // Reset whenever the dialog opens. In edit mode, hydrate from the
  // invoice being edited; otherwise blank state for a fresh create,
  // and kick off a /next-number fetch so the doc-number input shows
  // the auto-generated default without waiting for the user to type.
  useEffect(() => {
    if (!open) return;
    // v-recurring-invoice — every open starts from what it loads: no
    // Recurring carried over from the last invoice this dialog showed.
    setRec(null);
    lastRec.current = null;
    recAutoOff.current = false;
    if (editing) {
      setCustomerId(editing.customerId);
      setParentInvoiceId(editing.parentInvoiceId ?? '');
      setInvoiceNo(editing.invoiceNo);
      setIssueDate(editing.issueDate);
      setDueDate(editing.dueDate ?? '');
      setCurrency(editing.currency);
      setExchangeRate(String(editing.exchangeRate));
      // v-recurring-invoice — recurring if any line repeats, with the first
      // repeating line's frequency, end date and suffix. (A live one whose
      // schedules have all stopped is turned off once they are read.)
      setRec(recurringOf(editing.items));
      setItems(editing.items.length === 0
        ? [{ ...blankItem }]
        : editing.items.map(it => {
            // A repeating line edits its title AS TYPED ("Fee for
            // {{MONTH_NAME}}"), not this period's resolved one — saving that
            // would bake "January" into every future invoice. A known suffix
            // at its end goes to the Recurring fields; anything else (a
            // custom template) stays in the name and saves as typed.
            const { base, suffix } = splitSavedTitle(it.nameTemplate ?? it.name, it.frequencyType);
            const f = toFrequency(it.frequencyType);
            return {
              name: base,
              suffix,
              description: it.description ?? '',
              unit: it.unit ?? '',
              quantity: String(it.quantity),
              unitPrice: String(it.unitPrice),
              stockItemId: it.stockItemId ?? null,
              recurringItemId: it.recurringItemId ?? null,
              asLoaded: isRepeating(f) ? { frequency: f, endDate: it.recurringEndDate ?? '', suffix } : null,
            };
          }));
      setTaxType((editing.taxType ?? '') as invoicesApi.InvoiceTaxType | '');
      setTaxAmount(String(editing.taxAmount));
      setDiscountType(editing.discountType ?? 'amount');
      setDiscountValue(String(editing.discountValue ?? editing.discountAmount));
      setNotes(editing.notes ?? '');
      setTerms(editing.terms ?? '');
      setPurpose(editing.purpose ?? '');
    } else if (copyFrom) {
      // Copy source: mint a fresh invoice carrying every line item +
      // currency / discount / tax from the source, but WITHOUT the
      // customer (operator picks fresh) and with a server-minted
      // invoice number. Parent-adjustment linkage isn't carried over
      // — a copied CN/DN would need a fresh parent pick anyway.
      setCustomerId('');
      setParentInvoiceId('');
      setInvoiceNo('');
      setIssueDate(new Date().toISOString().slice(0, 10));
      setDueDate('');
      setCurrency(copyFrom.currency);
      setExchangeRate(String(copyFrom.exchangeRate));
      setItems(copyFrom.items.length === 0
        ? [{ ...blankItem }]
        : copyFrom.items.map(it => ({
            name: it.name,
            description: it.description ?? '',
            unit: it.unit ?? '',
            quantity: String(it.quantity),
            unitPrice: String(it.unitPrice),
            stockItemId: it.stockItemId ?? null,
            // A copy never starts a second schedule for the same work:
            // resolved title, one-time, linked to no schedule — until
            // someone turns Recurring on again on purpose.
            suffix: '',
            recurringItemId: null,
          })));
      setTaxType((copyFrom.taxType ?? '') as invoicesApi.InvoiceTaxType | '');
      setTaxAmount(String(copyFrom.taxAmount));
      setDiscountType(copyFrom.discountType ?? 'amount');
      setDiscountValue(String(copyFrom.discountValue ?? copyFrom.discountAmount));
      setNotes(copyFrom.notes || templateNote);
      autoNoteRef.current = copyFrom.notes ? '' : templateNote;
      setTerms(copyFrom.terms ?? '');
      setPurpose(copyFrom.purpose ?? '');
      let cancelled = false;
      invoicesApi.nextNumber(kind)
        .then(res => { if (!cancelled) setInvoiceNo(res.invoiceNo); })
        .catch(() => { /* non-fatal — user can type their own */ });
      return () => { cancelled = true; };
    } else {
      // For a CN/DN opened via the inline dropdown, seed the parent
      // (and customer + currency + taxType) from the parent invoice
      // so HR doesn't re-pick them.
      const seedParent = parentPrefill ? invoices.find(i => i.id === parentPrefill) : undefined;
      setCustomerId(seedParent?.customerId ?? '');
      setParentInvoiceId(parentPrefill ?? '');
      setInvoiceNo('');
      setIssueDate(new Date().toISOString().slice(0, 10));
      setDueDate('');
      setCurrency(seedParent?.currency ?? currencySettings?.primaryCurrency ?? 'USD');
      setExchangeRate(seedParent
        ? String(seedParent.exchangeRate)
        : companyRateText);
      setItems([{ ...blankItem }]);
      setTaxType((seedParent?.taxType ?? '') as invoicesApi.InvoiceTaxType | '');
      setTaxAmount('0');
      setDiscountType('amount');
      setDiscountValue('0');
      setNotes(templateNote);
      autoNoteRef.current = templateNote;
      setTerms('');
      setPurpose('');
      // Fetch the preview after state resets — race-protected so a
      // rapid kind switch doesn't land the wrong value.
      let cancelled = false;
      invoicesApi.nextNumber(kind)
        .then(res => { if (!cancelled) setInvoiceNo(res.invoiceNo); })
        .catch(() => { /* non-fatal — user can type their own */ });
      return () => { cancelled = true; };
    }
    // templateNote is left out on purpose: when it arrives late, the
    // follow-up below fills it in instead of resetting the whole form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, kind, editing, copyFrom, parentPrefill, invoices]);

  // The active template's note, fetched each time the dialog opens so
  // a note just changed in Templates is the one used.
  useEffect(() => {
    if (!open) return;
    let live = true;
    invoiceTemplates.getDefault('invoice')
      .then(t => {
        const f = t.config?.footer;
        if (live) setTemplateNote(f?.showNotes === false ? '' : (f?.notesText ?? '').trim());
      })
      .catch(() => { if (live) setTemplateNote(''); });
    return () => { live = false; };
  }, [open]);

  // Follow-up sync: the note arrives after the reset above ran. A new
  // invoice whose Notes are empty or still the auto-filled text gets
  // it; typed notes, and an invoice being edited, keep their own.
  useEffect(() => {
    if (!open || editing) return;
    const prev = autoNoteRef.current;
    autoNoteRef.current = templateNote;
    setNotes(n => (!n || n === prev ? templateNote : n));
  }, [open, editing, templateNote]);

  // Follow-up sync: when the tenant currency settings arrive AFTER
  // the reset effect above ran (network race on first open), pin the
  // form's currency + exchange rate to the tenant defaults. Skip in
  // edit mode (row's own currency wins), CN/DN parent-prefill
  // (parent's currency wins), and copy mode (source's currency wins).
  useEffect(() => {
    if (!open || editing || copyFrom || parentPrefill || !currencySettings) return;
    setCurrency(currencySettings.primaryCurrency);
    setExchangeRate(companyRateText);
  }, [open, editing, copyFrom, parentPrefill, currencySettings, companyRateText]);

  // V-invoice-purpose-picker — pull the tenant's distinct saved
  // purposes each time the dialog opens so a purpose the operator
  // added in a previous open shows up as a one-click option. Silent
  // failure — the picker still supports free-type create.
  useEffect(() => {
    if (!open) return;
    invoicesApi.listPurposes()
      .then(setPurposeOptions)
      .catch(() => setPurposeOptions([]));
  }, [open]);

  const rootInvoiceOptions = useMemo(() =>
    invoices.filter(i => (i.kind === 'commercial' || i.kind === 'tax') && i.status !== 'void'),
    [invoices]
  );

  const subtotal = useMemo(() =>
    items.reduce((s, it) => s + (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0), 0),
    [items]
  );
  // When a Taxation pattern is selected, tax = subtotal × rate (server
  // applies the same formula on save); the manual Tax input is locked.
  // Otherwise fall back to whatever the user typed.
  const computedTax = taxType
    ? subtotal * (TAX_TYPE_BY_KEY[taxType]?.rate ?? 0) / 100
    : (Number(taxAmount) || 0);
  // Discount is either a flat amount or a % of subtotal. The toggle
  // determines which; server applies the same formula on save.
  const computedDiscount = discountType === 'percent'
    ? subtotal * (Number(discountValue) || 0) / 100
    : (Number(discountValue) || 0);
  const total = subtotal + computedTax - computedDiscount;

  const updateItem = (idx: number, patch: Partial<FormItem>) => {
    setItems(prev => prev.map((it, i) => i === idx ? { ...it, ...patch } : it));
  };
  // A new line follows the invoice: it takes the recurring suffix too.
  const addItem = () => setItems(prev => [...prev, { ...blankItem, suffix: rec?.suffix ?? '' }]);
  const removeItem = (idx: number) => setItems(prev => prev.length === 1 ? prev : prev.filter((_, i) => i !== idx));

  /* v-recurring-invoice — the Recurring switch and its fields. The suffix
   * is the invoice's, set on every line whenever it changes (a line keeps
   * its own only so a loaded custom template saves back untouched). */
  const suffixEverywhere = (suffix: string) =>
    setItems(prev => prev.map(it => (it.suffix === suffix ? it : { ...it, suffix })));
  /** On: the last values of this session, else monthly / no end /
   *  monthly's suffix. Off: one-time again — nothing saved is deleted
   *  here; a live invoice still gets Apply / Keep as is on save. */
  const toggleRecurring = () => {
    recAutoOff.current = false;
    if (rec) { lastRec.current = rec; setRec(null); return; }
    const next = lastRec.current ?? defaultRecurring();
    setRec(next);
    suffixEverywhere(next.suffix);
  };
  /** A frequency's own suffix list: an option of the old one becomes the
   *  new one's default; None stays None. */
  const pickFrequency = (f: RepeatFrequency) => {
    if (!rec || rec.frequency === f) return;
    const suffix = suffixAfterFrequencyChange(rec.suffix, rec.frequency, f);
    setRec({ ...rec, frequency: f, suffix });
    if (suffix !== rec.suffix) suffixEverywhere(suffix);
  };
  const pickSuffix = (suffix: string) => {
    setRec(r => (r ? { ...r, suffix } : r));
    suffixEverywhere(suffix);
  };
  const setRecEnd = (endDate: string) => setRec(r => (r ? { ...r, endDate } : r));
  /** The After-name choices: the frequency's own, plus a loaded suffix
   *  that belongs to another frequency's list (so it still shows). */
  const suffixChoices: readonly string[] = !rec ? []
    : !rec.suffix || SUFFIX_OPTIONS[rec.frequency].includes(rec.suffix)
      ? SUFFIX_OPTIONS[rec.frequency]
      : [rec.suffix, ...SUFFIX_OPTIONS[rec.frequency]];

  /** Row index whose scan icon opened the camera. On decode we look
   *  the code up and fill THIS row, not a fresh one — mirrors the
   *  per-row barcode UX on Quotation for consistency. */
  const [scanTargetIdx, setScanTargetIdx] = useState<number | null>(null);

  /** Fill an existing item row with the scanned catalog entry. Same
   *  field shape as the StockItemPicker's onPick. */
  const fillItemFromBarcode = async (idx: number, code: string) => {
    try {
      const si = await itemsApi.getByBarcode(code.trim());
      // v-item-currency — a Quick Item sells from Quick Order only.
      if (si.quick) { toast.error(`${si.name} is a Quick Item — sold from Quick Order only.`); return; }
      updateItem(idx, {
        stockItemId: si.id,
        name: si.name,
        unit: si.unit ?? '',
        // v-item-price-in-doc — in the invoice's currency, at its rate.
        unitPrice: String(itemPriceInDoc(si.unitPrice, si.currency, currency, exchangeRate, companyCcy)),
        totalEditing: undefined,
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : `No item found for barcode ${code}`);
    }
  };

  /** v-recurring-invoice — the date the invoice first bills again, and
   *  the one refusal the fields can still hit: an end date before that.
   *  Before the invoice is live only — after that the server measures the
   *  end from each schedule, which the form cannot see. (No customer / no
   *  Telegram cannot happen: the fields only exist for a linked customer.) */
  const recFirstRepeat = recOn && rec && !isLive ? firstRepeatDate(issueDate, rec.frequency) : null;
  const recEndsTooSoon = recOn && !!rec && !isLive && endsBeforeFirstRepeat(rec.endDate, issueDate, rec.frequency);

  /** Whether a live invoice has a recurrence at stake in this save:
   *  schedules still billing, or lines that will repeat. (Schedules that
   *  have all stopped leave nothing for "Apply" to change.) */
  const hasOpenSchedule = hadSchedule && linkedOpen !== false;
  const recurringAtStake = isLive && (hasOpenSchedule || (!!effective && items.some(it => it.name.trim())));
  /** Saving a LIVE invoice that has (or had) a recurrence asks whether
   *  future invoices follow the edit. A draft never asks — it has no
   *  schedules yet — nor does one whose Recurring is hidden here: it
   *  keeps its schedules as they are. */
  const needsRecurringDecision = (): boolean => recurringAtStake && recVisible;
  /** How the lines' recurrence goes out on a save:
   *  'rec'    — the Recurring fields, on every line (switch shown and on);
   *  'loaded' — every line as it was loaded, a line added since following
   *             the loaded recurrence: a live invoice whose Recurring is
   *             hidden here, one turned off but kept as is (sent one-time,
   *             its lines would drop the links to schedules that go on
   *             billing), or one that loaded off because they stopped;
   *  null     — one-time.
   *  `applyRecurring` is the Apply / Keep as is answer, if asked. */
  const sendPlan = (applyRecurring?: boolean): 'rec' | 'loaded' | null => {
    if (!canRepeat) return null;
    if (!recVisible) return isLive ? 'loaded' : null;
    if (rec) return 'rec';
    return isLive && applyRecurring !== true && (applyRecurring === false || recAutoOff.current) ? 'loaded' : null;
  };
  /** The plan validate() can check before the question is answered:
   *  undefined while the answer would change it (checked once given). */
  const planToCheck = (applyRecurring?: boolean): 'rec' | 'loaded' | null | undefined => {
    if (applyRecurring !== undefined || !needsRecurringDecision()) return sendPlan(applyRecurring);
    const applied = sendPlan(true);
    return applied === sendPlan(false) ? applied : undefined;
  };
  /** The recurrence fields line `it` is saved with under `plan`. */
  const lineFields = (it: FormItem, plan: 'rec' | 'loaded' | null) => {
    const line = { itemName: it.name, suffix: it.suffix, recurringItemId: it.recurringItemId };
    if (plan === 'rec') return recurringLineFields(line, rec);
    if (plan === 'loaded') {
      const own = it.asLoaded === undefined ? loadedRec : it.asLoaded;
      return recurringLineFields({ ...line, suffix: own?.suffix ?? '' }, own);
    }
    return recurringLineFields(line, null);
  };
  /** A save waits while Recurring cannot be decided: the customer's
   *  Telegram link is unknown on an invoice with a recurrence (hidden, a
   *  draft would go out one-time and a live one would skip the question),
   *  or a live invoice's schedules are still being read. Says so — and
   *  after a failed check, asks again. */
  const recNotReady = (): boolean => {
    const tgPending = canRepeat && !!customerId && tgLinked === null && (!!loadedRec || !!rec);
    const overviewPending = canRepeat && tgLinked === true && !recOverviewReady;
    if (!tgPending && !overviewPending) return false;
    toast.info(t('invoice.recurring.checking', 'Checking Telegram link — try again'));
    if (tgPending && tgFailed) setTgAttempt(n => n + 1);
    return true;
  };

  /** Build the request payload from the current form state. Used by
   *  every save flow (create / update / save & add new).
   *  `applyRecurringChanges` is the Apply / Keep-as-is decision on a live
   *  invoice; every other save leaves it out. */
  const buildPayload = (applyRecurringChanges?: boolean): invoicesApi.InvoiceRequest => {
    const plan = sendPlan(applyRecurringChanges);
    return {
      ...(applyRecurringChanges !== undefined ? { applyRecurringChanges } : {}),
      kind,
      parentInvoiceId: isAdjustment ? parentInvoiceId : undefined,
      invoiceNo: invoiceNo.trim() || undefined,
      customerId,
      issueDate,
      dueDate: dueDate || undefined,
      currency,
      // A one-currency company has no rate: send none rather than a
      // made-up 4100 / 1 (the server keeps what it has).
      exchangeRate: currencySettings?.secondaryCurrency
        ? (Number(exchangeRate) || 1)
        : (Number(exchangeRate) || undefined),
      taxType: (taxType || null) as invoicesApi.InvoiceTaxType | null,
      // computedTax mirrors what the server will write — sending it
      // keeps the printed amount in sync if someone reads the request
      // body before the server's recompute lands.
      taxAmount: computedTax,
      discountType,
      discountValue: Number(discountValue) || 0,
      discountAmount: computedDiscount,
      notes: notes || undefined,
      terms: terms || undefined,
      // V-invoice-purpose — blank-to-undefined keeps the backend's
      // `blank → null` normalisation from having to run on the wire.
      purpose: purpose.trim() || undefined,
      items: items.map(it => ({
        description: it.description?.trim() || undefined,
        unit: it.unit?.trim() || undefined,
        quantity: Number(it.quantity) || 0,
        unitPrice: Number(it.unitPrice) || 0,
        stockItemId: it.stockItemId || undefined,
        // v-recurring-invoice — every line carries the invoice's
        // recurrence: frequencyType always sent (absent reads to the
        // server as an old client), the name with the suffix on a
        // recurring invoice, the schedule id exactly as loaded. See
        // sendPlan.
        ...lineFields(it, plan),
      })),
    };
  };

  /** v-invoice-stock-cap — how many units line idx may still take: the
   *  picked item's on hand less what other lines of the same item hold.
   *  Infinity when nothing caps it: an untracked or free-text line, an
   *  edit (the server draws stock down on create only), or a credit /
   *  debit note — a credit note puts goods back. */
  const capsStock = !isEdit && (kind === 'commercial' || kind === 'tax');
  const stockLimit = (idx: number): { cap: number; remaining: number } => {
    const it = items[idx];
    const none = { cap: Infinity, remaining: Infinity };
    if (!capsStock || !it?.stockItemId) return none;
    const src = stockCatalog.find(c => c.id === it.stockItemId);
    if (!src || !src.deductionEnabled) return none;
    const cap = Math.max(0, src.stockQty ?? 0);
    const others = items.reduce((sum, other, oi) => (
      oi === idx || other.stockItemId !== it.stockItemId ? sum : sum + (Number(other.quantity) || 0)
    ), 0);
    return { cap, remaining: Math.max(0, cap - others) };
  };
  /** v-invoice-stock-column — the Stock column shows whenever this form can
   *  cap stock and lines can link to catalog items, so picking an item
   *  doesn't reflow the row; also if a line is already capped (barcode). */
  const showStockCol = capsStock
    && (pickerEnabled || items.some((_, i) => Number.isFinite(stockLimit(i).remaining)));
  const LINE = showStockCol ? LINE_COLS_STOCK : LINE_COLS_PLAIN;

  /** `applyRecurring` is the Apply / Keep as is answer on a live
   *  invoice, once given (see submit). */
  const validate = (applyRecurring?: boolean): boolean => {
    if (recNotReady()) return false;
    if (!invoiceNo) { toast.error('Invoice No. is required'); return false; }
    if (!issueDate) { toast.error('Issue date is required'); return false; }
    if (!dueNotBeforeIssue(issueDate, dueDate)) { toast.error("Due date can't be before the issue date"); return false; }
    if (isAdjustment && !parentInvoiceId) { toast.error('Pick the invoice this note adjusts'); return false; }
    if (items.length === 0 || items.some(it => !it.name.trim())) {
      toast.error('Each line item needs a name');
      return false;
    }
    const badQty = items.findIndex(it => !(toNum(it.quantity) > 0));
    if (badQty !== -1) { toast.error(`Line ${badQty + 1}: quantity must be more than 0`); return false; }
    // v-invoice-stock-cap — typing is capped, but an item picked onto a
    // line that already held a larger quantity is not; stop it here
    // rather than at the server.
    const over = items.findIndex((it, idx) => (toNum(it.quantity) || 0) > stockLimit(idx).remaining);
    if (over !== -1) {
      toast.error(`Line ${over + 1}: only ${stockLimit(over).remaining} left of "${items[over].name || 'this item'}"`);
      return false;
    }
    // v-recurring-invoice — what the save will send for each line, checked
    // before the round trip (the server's refusals).
    const plan = planToCheck(applyRecurring);
    if (plan !== undefined) {
      for (let idx = 0; idx < items.length; idx++) {
        const line = String(idx + 1);
        const sent = lineFields(items[idx], plan);
        // The name and its suffix are saved as one title, capped at LEN.name.
        if (sent.name.length > LEN.name) {
          toast.error(t('invoice.recurring.err.name_too_long', 'Line {n}: the item name is too long').replace('{n}', line));
          return false;
        }
        if (sent.frequencyType === 'ONE_TIME') {
          // A one-time name is saved exactly as typed: a placeholder in it
          // would print as braces.
          if (hasToken(sent.name)) {
            toast.error(t('invoice.recurring.err.token', 'Line {n}: {{…}} only works on a recurring invoice').replace('{n}', line));
            return false;
          }
          continue;
        }
        const problem = titleProblem(sent.name);
        if (problem && 'unknown' in problem) {
          toast.error(t('invoice.recurring.err.unknown_placeholder', 'Line {n}: unknown placeholder {token}.')
            .replace('{n}', line).replace('{token}', problem.unknown));
          return false;
        }
        if (problem) {
          toast.error(t('invoice.recurring.err.unclosed_placeholder', 'Line {n}: a placeholder is not closed.')
            .replace('{n}', line));
          return false;
        }
      }
    }
    if (recEndsTooSoon && recFirstRepeat) {
      toast.error(`${t('invoice.recurring.err.ends', 'Ends before it repeats')} · ${
        t('invoice.recurring.next', 'Next {date}').replace('{date}', formatDate(recFirstRepeat))}`);
      return false;
    }
    if (discountType === 'percent' && discountValue.trim() !== '' && !isValidPercent(discountValue)) {
      toast.error('Discount % must be between 0 and 100');
      return false;
    }
    return true;
  };

  const submit = async () => {
    if (!validate()) return;
    // v-recurring-invoice — editing a live invoice never touches its
    // schedules unless the operator says so: asked when it has (or had) a
    // recurrence and Recurring shows here. Hidden here, it goes out as
    // "Keep as is". A draft has no schedules yet, so it is never asked.
    let applyRecurringChanges: boolean | undefined;
    if (needsRecurringDecision()) {
      const choice = await askApplyRecurring();
      if (choice === null) return;
      applyRecurringChanges = choice;
      // The answer can change what a line sends — check that too.
      if (!validate(choice)) return;
    } else if (recurringAtStake && !recVisible) {
      applyRecurringChanges = false;
    }
    setSaving(true);
    try {
      let saved: invoicesApi.Invoice;
      if (isEdit && editing) {
        saved = await invoicesApi.update(editing.id, buildPayload(applyRecurringChanges));
        toast.success(`${editing.invoiceNo} updated`);
      } else {
        saved = await invoicesApi.create(buildPayload());
        toast.success(`${KIND_LABEL[kind]} created as draft`);
      }
      // Push the just-saved names into the cross-doc "recent items"
      // cache so the typeahead surfaces them on the next form open.
      // A repeating line's title template ("… {{MONTH_NAME}}") is not a
      // name to suggest on other documents, so it stays out.
      addRecentLineItems(items.filter(it => !it.name.includes('{{')).map(it => ({
        name: it.name,
        unit: it.unit,
        unitPrice: Number(it.unitPrice) || undefined,
      })));
      setRecentItems(getRecentLineItems());
      // Auto-send via Telegram when the Invoice Settings toggle is
      // on. Text-only path here — the print template isn't mounted
      // in the form context so html2canvas would find no element.
      // The detail dialog's Send → Telegram button still captures
      // the image when the operator triggers it manually.
      if (settings.autoSendTelegram) {
        try {
          const res = await invoicesApi.sendTelegram(saved.id);
          if (res.status === 'sent') {
            toast.success('Sent to customer via Telegram');
          } else if (res.status === 'not_linked') {
            toast.info('Customer hasn\'t connected their Telegram yet — saved without sending.');
          } else if (res.status === 'failed') {
            toast.error(`Telegram send failed: ${res.message ?? 'unknown error'}`);
          }
        } catch (e) {
          // Auto-send failures shouldn't block the save flow — the
          // invoice already persisted, only the side-channel
          // delivery missed. Surface as a warning, then continue.
          toast.error(e instanceof Error ? e.message : 'Telegram auto-send failed');
        }
      }
      await onCreated();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to save invoice');
    } finally {
      setSaving(false);
    }
  };

  // v-primary-currency — the form's total in the company's other
  // currency. Was total × rate whatever the direction, so a riel
  // invoice showed "Total USD" 4,100 times too big.
  const otherCur = otherCompanyCurrency(currency, currencySettings);
  const totalOther = otherCur ? convertAmount(total, currency, otherCur, Number(exchangeRate) || 0) : null;

  /** Create → issue chain, used by both "Save & add new" and
   *  "Save & close" so the two share the exact same skip-draft path.
   *  Returns the created row (with status flipped to progress when
   *  the issue step succeeds) so the caller can decide what to do
   *  with the dialog afterwards.
   *
   *  <p>Both legs pass {@code notifyTelegram=false} — when the tenant
   *  has the auto-issue setting on, the BE creates the row directly
   *  in {@code progress} and would otherwise text-only-Telegram the
   *  customer. We suppress that here so the parent can follow up
   *  with the image-based sendPhoto (matching the Send → Telegram
   *  button). The double-issue guard checks the returned status —
   *  the BE may have already issued, in which case calling issue()
   *  a second time would 409 with "Only draft can be issued".</p> */
  const createAndIssue = async (teamPost = true) => {
    const created = await invoicesApi.create(buildPayload(), false, teamPost);
    if (created.status === 'progress') {
      // BE auto-issued at create time (tenant has auto-issue on).
      // Nothing else to do — return the already-issued row.
      toast.success(`${KIND_LABEL[kind]} ${created.invoiceNo} issued`);
      return created;
    }
    try {
      const issued = await invoicesApi.issue(created.id, false, teamPost);
      toast.success(`${KIND_LABEL[kind]} ${issued.invoiceNo} issued`);
      return issued;
    } catch (e) {
      toast.warning(`${created.invoiceNo} created as draft (issue failed: ${e instanceof Error ? e.message : 'unknown'})`);
      return created;
    }
  };

  /** Save the current entry as a *progress* invoice and keep the
   *  dialog open with a freshly-armed form so the bookkeeper can
   *  chain entries without re-opening. Customer + dates carry over;
   *  lines + amounts reset. onCreated is intentionally NOT called
   *  here — the parent uses it to close the dialog, and we want it
   *  to stay open. The list is refreshed when the dialog is closed
   *  via Cancel / Save & close. */
  const submitAndNew = async () => {
    if (!validate()) return;
    setSaving(true);
    try {
      await createAndIssue();
      setItems([{ ...blankItem, suffix: rec?.suffix ?? '' }]);
      setTaxAmount('0');
      setDiscountValue('0');
      setNotes(templateNote);
      autoNoteRef.current = templateNote;
      setTerms('');
      setPurpose('');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to create invoice');
    } finally {
      setSaving(false);
    }
  };

  /** Save the current entry as a *progress* invoice and close the
   *  dialog. Same skip-draft path as Save & add new; only the
   *  follow-up differs. Forwards the just-created invoice to the
   *  parent so it can decide whether to chain the auto-send-Telegram
   *  flow (open the detail dialog briefly to capture the print
   *  template into a PNG and sendPhoto). */
  /* v-pay-now — create, issue and record the payment in one go: a sale
   * paid on the spot. Invoices / tax invoices in a payable currency;
   * not on edit, and not for notes. */
  const [payNowOpen, setPayNowOpen] = useState(false);
  const payCurrency: paymentsApi.PaymentCurrency | null =
    currency === 'USD' || currency === 'KHR' || currency === 'KRW' ? currency : null;
  const canPayNow = !isEdit && (kind === 'commercial' || kind === 'tax') && payCurrency != null && total > 0;

  const submitAndPay = async (p: PayNowValue) => {
    if (!validate() || !payCurrency) return;
    setSaving(true);
    try {
      // No team-group post for create / issue: the payment post is the
      // sale's one message, as a POS checkout's is (v-pay-now-one-post).
      const created = await createAndIssue(false);
      if (created.status === 'draft') {
        // Issue failed (createAndIssue said why) — a draft takes no payment.
        setPayNowOpen(false);
        await onCreated(created);
        return;
      }
      try {
        await paymentsApi.create({
          invoiceId: created.id,
          paymentDate: new Date().toISOString().slice(0, 10),
          amount: p.amount,
          currency: p.currency,
          exchangeRate: p.exchangeRate,
          method: p.method,
          direction: 'credit',
          referenceNo: p.referenceNo,
        });
        toast.success(`${created.invoiceNo} paid`);
      } catch (e) {
        // The invoice stands; only the payment is missing.
        toast.error(`${created.invoiceNo} was created, but the payment was not saved: ${
          e instanceof Error ? e.message : 'unknown error'}. Record it from the invoice.`);
      }
      const fresh = await invoicesApi.get(created.id).catch(() => created);
      setPayNowOpen(false);
      await onCreated(fresh);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to create invoice');
    } finally {
      setSaving(false);
    }
  };

  const submitAndClose = async () => {
    if (!validate()) return;
    setSaving(true);
    try {
      const created = await createAndIssue();
      await onCreated(created);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to create invoice');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* sm:max-w-[1260px] beats the dialog default `sm:max-w-lg` —
          without the sm: prefix the variant rule keeps winning above
          the 640px breakpoint. */}
      <DialogContent className="sm:max-w-[1260px] w-[90vw] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          {/* Tooltip hosts the long copy on hover so the title bar
              stays compact. Visible label is the short title; the
              DialogDescription below is sr-only for Radix' a11y. */}
          <DialogTitle className="flex items-center gap-1.5">
            {isEdit
              ? `Edit ${editing?.invoiceNo}`
              : copyFrom
                ? `Copy of ${copyFrom.invoiceNo}`
                : `New ${KIND_LABEL[kind]}`}
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="text-gray-400 hover:text-gray-600"
                  aria-label={`${KIND_LABEL[kind]} form description`}
                >
                  <Info className="h-3.5 w-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right" className="max-w-xs">
                {isAdjustment
                  ? 'Adjustment note against the parent invoice. Totals re-compute as you change line items.'
                  : 'Capture the line items, taxation, and discount. Totals re-compute as you type.'}
              </TooltipContent>
            </Tooltip>
          </DialogTitle>
          <DialogDescription className="sr-only">
            {isAdjustment
              ? 'Adjustment note against the parent invoice. Totals re-compute as you change line items.'
              : 'Capture the line items, taxation, and discount. Totals re-compute as you type.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {isAdjustment && (
            <div className="space-y-1.5">
              <Label className="text-xs">Adjusts invoice *</Label>
              <Select value={parentInvoiceId} onValueChange={setParentInvoiceId}>
                <SelectTrigger><SelectValue placeholder="Pick the original invoice" /></SelectTrigger>
                <SelectContent>
                  {rootInvoiceOptions.length === 0 ? (
                    <SelectItem value="_none" disabled>
                      No commercial or tax invoices to adjust
                    </SelectItem>
                  ) : rootInvoiceOptions.map(i => (
                    <SelectItem key={i.id} value={i.id}>
                      {i.invoiceNo} — {KIND_LABEL[i.kind]} — {fmtMoney(i.total, i.currency)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* Customer picker on the left, document number on the
              right. The number input is pre-filled by /next-number
              when the dialog opens — HR can keep the sequential default
              or type their own (e.g. matching a paper invoice). Edit
              mode shows the number read-only: InvoiceService.update
              never writes invoiceNo, so an editable box there would
              accept a change, drop it, and still report success. On
              create the number is re-checked server-side and a clash
              comes back as a 409 naming the number. */}
          <div className="grid grid-cols-[1fr_280px] gap-3">
            <div className="space-y-1.5">
              {/* Optional since V357. No asterisk, and clearing is
                  allowed — an invoice with no customer is a walk-in
                  sale, not an incomplete form. */}
              <Label className="text-xs">Customer</Label>
              <SearchablePicker
                value={customerId}
                onChange={setCustomerId}
                placeholder="Walk-in — pick to attach a customer"
                searchPlaceholder="Search by name, phone, or TIN…"
                emptyResultsLabel="No customer matches — type a name to create."
                createLabel={q => `Add "${q}" as a new customer`}
                onCreate={quickAdd.onCreate}
                allowClear
                options={customers.map(c => ({
                  value: c.id,
                  label: c.name,
                  secondary: c.type === 'business'
                    ? `Business · ${c.tin ?? c.phone ?? ''}`
                    : `Individual · ${c.phone ?? ''}`,
                  searchKey: `${c.name} ${c.phone ?? ''} ${c.tin ?? ''} ${c.representative ?? ''}`,
                }))}
              />
              {/* Business customers carry extra info that HR needs to
                  see on the invoice (TIN / representative / address);
                  individuals show their phone + address. The card is
                  a quick-glance review so the bookkeeper can confirm
                  the right party is selected before saving. */}
              <CustomerInfoCard customer={customers.find(c => c.id === customerId)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">
                {kind === 'credit_note' ? <>Credit Note No. <span className="text-red-600">*</span></>
                  : kind === 'debit_note' ? <>Debit Note No. <span className="text-red-600">*</span></>
                  : <>Invoice No. <span className="text-red-600">*</span></>}
              </Label>
              <Input
                value={invoiceNo}
                onChange={e => setInvoiceNo(e.target.value)}
                className="tabular-nums"
                maxLength={LEN.docNo}
                placeholder="Auto-generated"
                readOnly={isEdit}
                disabled={isEdit}
              />
              <p className="text-[11px] text-muted-foreground">
                {isEdit
                  ? 'A invoice keeps the number it was issued with.'
                  : 'Prefilled with the next free number — change it if you need a specific one.'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Issue date <span className="text-red-600">*</span></Label>
              <DateInput value={issueDate || null} onChange={v => setIssueDate(v ?? '')} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Due date</Label>
              <DateInput value={dueDate || null} onChange={v => setDueDate(v ?? '')} min={issueDate || undefined} clearable />
            </div>
            {/* Gated on `currencySettings` being loaded to avoid a
                brief USD/KHR flash from the enabledCurrencies fallback
                while the fetch is in flight. */}
            {currencySettings && currencyOptions.length > 1 && (
              <div className="space-y-1.5">
                <Label className="text-xs">Currency</Label>
                <Select value={currency} onValueChange={setCurrency}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {currencyOptions.map(c => (
                      <SelectItem key={c} value={c}>{currencyApi.currencyLabel(c)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {/* Exchange-rate field renders only when the tenant has
                a secondary currency AND it differs from the form's
                selected currency. Same-currency conversion has no
                meaning, so hide the field to keep the form focused. */}
            {currencySettings?.secondaryCurrency && currency !== currencySettings.secondaryCurrency && (
              <div className="space-y-1.5">
                {/* v-numeric-input-common — uses the shared NumericInput
                    so Exchange rate on Invoice matches Quotation and
                    every other numeric field system-wide: digits only,
                    comma format when blurred, raw digits when focused,
                    tabular-nums + right-align by default. */}
                <Label className="text-xs block text-right">
                  Exchange rate ({currencySettings.secondaryCurrency} per 1 {currency || 'USD'})
                </Label>
                <NumericInput
                  value={exchangeRate}
                  onChange={setExchangeRate}
                  decimals={4}
                  placeholder={companyRateText || undefined}
                />
              </div>
            )}
          </div>

          {/* v-recurring-invoice — the invoice repeats as a whole or not at
              all, as on mobile: one switch, there only once the customer is
              known to be linked to the Telegram bot. On, it asks for the one
              frequency, end date and title suffix every item follows;
              nothing is set per line. */}
          {recVisible && (
            <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                role="switch"
                aria-checked={recOn}
                onClick={toggleRecurring}
                className={`h-9 gap-1.5 ${recOn
                  ? 'border-blue-500 bg-blue-50 text-blue-700 hover:bg-blue-100 hover:text-blue-700'
                  : 'text-gray-600'}`}
              >
                {recOn ? <Repeat className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                {t('invoice.recurring.switch', 'Recurring')}
              </Button>
              {recOn && rec && (
                <>
                  <div className="space-y-1.5">
                    <Label className="text-xs">
                      {t('invoice.recurring.frequency', 'Frequency')} <span className="text-red-600">*</span>
                    </Label>
                    <div role="radiogroup" className="flex h-9 items-center gap-0.5 rounded-md border bg-white p-0.5">
                      {REPEAT_FREQUENCIES.map(f => {
                        const active = rec.frequency === f;
                        return (
                          <button
                            key={f}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => pickFrequency(f)}
                            className={`h-full rounded px-3 text-sm transition-colors ${active
                              ? 'bg-blue-600 text-white'
                              : 'text-gray-600 hover:bg-gray-100'}`}
                          >
                            {t(FREQUENCY_LABEL_KEY[f], invoicesApi.INVOICE_ITEM_FREQUENCY_LABELS[f])}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="space-y-1.5 w-44">
                    <Label className="text-xs">{t('invoice.recurring.ends', 'Ends')}</Label>
                    <DateInput
                      value={rec.endDate || null}
                      onChange={v => setRecEnd(v ?? '')}
                      min={recFirstRepeat ?? undefined}
                      placeholder={t('invoice.recurring.never', 'Never')}
                      clearable
                      className={recEndsTooSoon ? 'border-red-400' : undefined}
                    />
                  </div>
                  <div className="space-y-1.5 w-60">
                    <Label className="text-xs">{t('invoice.recurring.suffix', 'After name')}</Label>
                    <Select
                      value={rec.suffix || SUFFIX_NONE}
                      onValueChange={v => pickSuffix(v === SUFFIX_NONE ? '' : v)}
                    >
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={SUFFIX_NONE}>{t('invoice.recurring.suffix_none', 'None')}</SelectItem>
                        {suffixChoices.map(s => (
                          <SelectItem key={s} value={s}>{resolveTitle(s, rec.frequency, issueDate)}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {/* One line: when it first bills again — red when the end
                      comes before that. */}
                  {recFirstRepeat && (
                    <p className={`pb-2.5 text-[11px] ${recEndsTooSoon ? 'text-red-600' : 'text-muted-foreground'}`}>
                      {recEndsTooSoon ? `${t('invoice.recurring.err.ends', 'Ends before it repeats')} · ` : ''}
                      {t('invoice.recurring.next', 'Next {date}').replace('{date}', formatDate(recFirstRepeat))}
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {/* Line items editor — Item / Specification / Qty / UOM /
              Unit price / Line total. Specification is a free-form
              detail ("Coke 330ml can" / "WD-40 1L spray", etc.); UOM
              is the unit it's sold in. Both feed the printed invoice
              line and stay snapshotted on the row at issue time. */}
          <div className="space-y-2 border rounded-md p-3">
            <div className="flex items-center justify-between gap-3">
              <Label className="text-xs font-semibold shrink-0">Line items</Label>
              <Button size="sm" variant="outline" onClick={addItem} className="shrink-0 text-blue-600 hover:text-blue-700">
                <Plus className="h-3 w-3 mr-1" /> Add line
              </Button>
            </div>
            {/* Column widths mirror Quotation's Total column so the
                line-total number has room to breathe (was col-span-1
                which clipped 4-digit thousands). Specification gives
                up one slot to Total. Spans come from LINE so the
                header and the rows always agree — with or without the
                Stock column. */}
            <div className={`grid ${LINE.grid} gap-2 text-[11px] font-medium text-gray-500 px-1`}>
              <div className={LINE.name}>Item Name</div>
              <div className={LINE.spec}>Specification</div>
              {showStockCol && <div className={`${LINE.stock} text-right`}>Stock</div>}
              <div className={`${LINE.qty} text-right`}>Qty</div>
              <div className={LINE.uom}>UOM</div>
              <div className={`${LINE.price} text-right`}>Unit price</div>
              {/* Total header + empty trash header collapsed into one
                  slot so it lines up with the row below. */}
              <div className={`${LINE.total} text-right pr-8`}>Total</div>
            </div>
            {items.map((it, idx) => {
              const lineTotal = (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0);
              // v-invoice-line-stock-cap — mirror the POS cart rule:
              // when the line is linked to a deduction-tracked stock
              // item, the qty input maxes out at the current on-hand
              // minus whatever sibling lines of the same SKU already
              // reserve. Non-deduction items and free-text lines
              // (no stockItemId) stay uncapped. The BE's V270 atomic
              // decrement is the last-word gate at checkout time;
              // this UI cap catches the mistake at data-entry time.
              const { cap: stockCap, remaining: stockRemaining } = stockLimit(idx);
              const overStock = Number.isFinite(stockRemaining)
                && (Number(it.quantity) || 0) > stockRemaining;
              // v-recurring-invoice — what the customer reads for this line
              // on THIS invoice ("Fee for November 2026").
              const recTitle = recOn && rec && it.name.trim()
                ? resolveTitle(composeName(it.name, it.suffix), rec.frequency, issueDate)
                : null;
              return (
                <React.Fragment key={idx}>
                <div className={`grid ${LINE.grid} gap-2 items-center`}>
                  <div className={`${LINE.name} flex items-center gap-1`}>
                    {/* Stock-catalog picker (V118 Phase-2). Gated by
                        the per-tenant Items → Settings toggle (V120) —
                        hidden when the tenant hasn't opted in for
                        Invoice. Free-text Item column always works. */}
                    {pickerEnabled && (
                      <StockItemPicker
                        priceIn={{ currency, rate: exchangeRate, company: companyCcy }}
                        catalog={stockCatalog}
                        loaded={catalogLoaded}
                        onOpen={ensureCatalog}
                        selectedId={it.stockItemId ?? ''}
                        onPick={si => updateItem(idx, {
                          stockItemId: si.id,
                          name: si.name,
                          unit: si.unit ?? it.unit ?? '',
                          unitPrice: String(itemPriceInDoc(si.unitPrice, si.currency, currency, exchangeRate, companyCcy)),
                          totalEditing: undefined,
                        })}
                      />
                    )}
                    <div className="relative flex-1">
                      <Input
                        className="h-8 text-sm w-full"
                        value={it.name}
                        onChange={e => updateItem(idx, {
                          name: e.target.value,
                          // Hand-editing the name unlinks it from the
                          // catalog item — otherwise the server would
                          // still decrement the (now-mismatched) stock row.
                          stockItemId: null,
                        })}
                        onFocus={() => setFocusedItemIdx(idx)}
                        // Delay so a mousedown on a suggestion can
                        // register before the blur tears down the
                        // dropdown. mousedown handler also calls
                        // preventDefault, but the timeout is the safety
                        // net for keyboard / touch focus transitions.
                        onBlur={() => {
                          setTimeout(() => setFocusedItemIdx(p => p === idx ? null : p), 120);
                        }}
                        placeholder="Item or service name"
                        maxLength={LEN.name}
                      />
                      {/* Recent-items typeahead. Renders only when this
                          row is focused AND empty — once HR starts
                          typing we get out of the way (catalog picker
                          icon + free-text input handle the rest). */}
                      {focusedItemIdx === idx && !it.name && recentItems.length > 0 && (
                        <div className="absolute top-full left-0 mt-1 w-72 z-20 bg-white border rounded-md shadow-lg max-h-64 overflow-y-auto">
                          <div className="px-2 py-1 text-[10px] uppercase tracking-wide text-gray-400 border-b">
                            Recent
                          </div>
                          {recentItems.map(r => (
                            <button
                              key={r.name}
                              type="button"
                              className="w-full text-left px-2 py-1.5 text-sm hover:bg-gray-50 border-b last:border-b-0"
                              // mousedown + preventDefault keeps the
                              // input's focus alive long enough for
                              // the click handler to fire reliably.
                              onMouseDown={e => {
                                e.preventDefault();
                                updateItem(idx, {
                                  name: r.name,
                                  unit: r.unit ?? it.unit ?? '',
                                  unitPrice: r.unitPrice != null ? String(r.unitPrice) : it.unitPrice,
                                  totalEditing: undefined,
                                  stockItemId: null,
                                });
                                setFocusedItemIdx(null);
                              }}
                            >
                              <div className="font-medium truncate">{r.name}</div>
                              <div className="text-[11px] text-gray-500 flex justify-between gap-2">
                                <span>{r.unit ?? 'pcs'}</span>
                                <span className="tabular-nums">
                                  {(r.unitPrice ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}
                                </span>
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    {/* v-invoice-barcode-per-row — matches Quotation's
                        per-row scan UX: icon-only button after the Item
                        input opens the camera scanner; decoded barcode
                        fills THIS row via itemsApi.getByBarcode. */}
                    {barcodeFeatureOn && (
                      <Button
                        type="button"
                        size="icon"
                        variant="outline"
                        className="shrink-0 h-8 w-8"
                        onClick={() => setScanTargetIdx(idx)}
                        title="Scan barcode into this row"
                        aria-label="Scan barcode into this row"
                      >
                        <ScanBarcode className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                  <Input
                    className={`${LINE.spec} h-8 text-sm`}
                    value={it.description ?? ''}
                    onChange={e => updateItem(idx, { description: e.target.value })}
                    placeholder="Model, size, variant…"
                    maxLength={LEN.longText}
                  />
                  {/* v-invoice-stock-column — always rendered while the
                      column shows (empty for uncapped lines) so the
                      grid's auto-placement keeps Qty under its header. */}
                  {showStockCol && (
                    <div
                      className={`${LINE.stock} text-right text-sm tabular-nums truncate ${overStock ? 'text-red-600 font-medium' : 'text-gray-500'}`}
                      title={Number.isFinite(stockRemaining)
                        ? (overStock ? `Only ${stockRemaining} left` : `${stockRemaining} in stock`)
                        : undefined}
                    >
                      {Number.isFinite(stockRemaining) ? stockRemaining.toLocaleString('en-US') : ''}
                    </div>
                  )}
                  {/* v-numeric-input-common — NumericInput handles
                      masking + focus-toggle format; the stock-cap
                      side effect lives in onChange as before. */}
                  <NumericInput
                    className={`${LINE.qty} h-8 text-sm ${overStock ? 'border-red-400 text-red-700' : ''}`}
                    value={it.quantity}
                    decimals={2}
                    onChange={raw => {
                      let next = raw;
                      const n = parseFloat(raw);
                      if (Number.isFinite(n) && Number.isFinite(stockRemaining) && n > stockRemaining) {
                        next = String(stockRemaining);
                        toast.error(`Only ${stockCap} on hand for "${it.name || 'this item'}" — capped at ${stockRemaining}.`);
                      }
                      updateItem(idx, {
                        quantity: next,
                        // Changing qty invalidates a stale Total
                        // override — fall back to the canonical
                        // qty × unitPrice display.
                        totalEditing: undefined,
                      });
                    }}
                  />
                  <Input
                    className={`${LINE.uom} h-8 text-sm`}
                    value={it.unit ?? ''}
                    onChange={e => updateItem(idx, { unit: e.target.value })}
                    placeholder="pcs"
                    maxLength={LEN.unit}
                  />
                  <NumericInput
                    className={`${LINE.price} h-8 text-sm`}
                    value={it.unitPrice}
                    // Unit price allows up to 4 fractional digits
                    // (#,###.0000) for tariff / bulk-rate pricing —
                    // qty/total still cap at 2 decimals.
                    decimals={4}
                    onChange={raw => updateItem(idx, {
                      unitPrice: raw,
                      // Switching focus to Unit Price → Total returns
                      // to the computed-from-unitPrice path.
                      totalEditing: undefined,
                    })}
                  />
                  {/* Total input + Trash share one slot with
                      a tight inner gap so the trash sits close to the
                      amount, matching the Item cell's icon spacing. */}
                  <div className={`${LINE.total} flex items-center gap-1`}>
                    <NumericInput
                      className="flex-1 h-8 text-sm"
                      value={it.totalEditing !== undefined
                        ? it.totalEditing
                        : lineTotal.toFixed(isWholeUnitCurrency(currency) ? 0 : 2)}
                      decimals={isWholeUnitCurrency(currency) ? 0 : 2}
                      onChange={raw => {
                        const total = Number(raw);
                        const qty = Number(it.quantity) || 0;
                        // Round to the column's scale, not to the cent.
                        //
                        // This rounded to 2 because unit_price was
                        // numeric(14,2): sending full precision wrote a
                        // row that contradicted itself — qty=3, total=100
                        // sent 33.333333333333336, Postgres kept 33.33,
                        // the server computed line_total from the
                        // unrounded value and stored 100.00, and 3 x
                        // 33.33 is 99.99. Reopening recomputed from 33.33
                        // so a no-op re-save wrote the invoice down a
                        // cent.
                        //
                        // V367 widened the column to numeric(14,4), so
                        // the honest rounding point moved with it: at 4,
                        // 100 / 3 stores as 33.3333 and the row still
                        // agrees with itself. Rounding is still REQUIRED
                        // — full float precision would reintroduce the
                        // same mismatch one scale further out.
                        const nextUnitPrice = qty > 0 && raw !== '' && Number.isFinite(total)
                          ? (total / qty).toFixed(4)
                          : it.unitPrice;
                        updateItem(idx, {
                          unitPrice: nextUnitPrice,
                          totalEditing: raw,
                        });
                      }}
                      onBlur={() => updateItem(idx, { totalEditing: undefined })}
                    />
                    <Button
                      size="sm" variant="ghost"
                      className="text-red-600 shrink-0"
                      onClick={() => removeItem(idx)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
                {/* v-recurring-invoice — nothing to set per line: it repeats
                    with the invoice. Just what the customer reads on THIS
                    invoice ("Fee for November 2026"), on its own row so the
                    inputs above stay aligned. */}
                {recTitle && (
                  <div className="flex items-center gap-1 pl-1 -mt-1 text-[11px] text-gray-500 min-w-0">
                    <Repeat className="h-3 w-3 shrink-0" />
                    <span className="truncate" title={recTitle}>{recTitle}</span>
                  </div>
                )}
                </React.Fragment>
              );
            })}
          </div>

          {/* Tax controls — pick a Taxation pattern from the
              cross-system reference; server applies subtotal × rate.
              Commercial / CN-DN-against-commercial → just VAT 0% +
              Exclusive VAT. Tax / CN-DN-against-tax → all five. */}
          {/* Taxation + Discount row. Each cell is gated by the
              tenant Accountant Settings — flip a toggle off and the
              matching cell vanishes.

              v-tax-discount-align-with-dates — grid is 4 columns so
              the internal gutter between Taxation (cols 1-2) and
              Discount (cols 3-4) sits directly under the Due-date /
              Currency divider on the row above (Issue date | Due
              date | Currency | Exchange rate). Each cell keeps the
              same visual width as a `grid-cols-2` layout, but the
              column boundaries now match the top row for a cleaner
              vertical rhythm.

              v-tax-input-removed — the standalone Tax input was
              dropped one revision back; the final tax figure still
              surfaces on the summary card below (Tax row of the
              totals). Backend still receives `taxAmount` — auto-
              computed from the Taxation dropdown. */}
          {(settings.showTax || settings.showDiscount) && (
          <div className="grid grid-cols-4 gap-3">
            {settings.showTax && (
            <div className={`space-y-1.5 ${settings.showDiscount ? 'col-span-2' : 'col-span-4'}`}>
              <Label className="text-xs">Taxation</Label>
              <Select
                value={taxType || '_none'}
                onValueChange={v => setTaxType(v === '_none' ? '' : v as invoicesApi.InvoiceTaxType)}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="_none">— None —</SelectItem>
                  {TAX_TYPES_FOR_KIND(
                    kind,
                    parentPrefill
                      ? (invoices.find(i => i.id === parentPrefill)?.kind)
                      : (editing?.parentInvoiceId
                          ? invoices.find(i => i.id === editing.parentInvoiceId)?.kind
                          : undefined),
                  )
                    // Tenant-enabled set from the Settings popup acts
                    // as a second filter on top of the kind-based one.
                    // Keep the existing value visible during edit even
                    // if it's since been disabled — preserves the row
                    // without forcing a re-pick on every open.
                    .filter(t => settings.taxTypesEnabled.includes(t.key) || t.key === editing?.taxType)
                    .map(t => (
                    <SelectItem key={t.key} value={t.key}>{t.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            )}
            {settings.showDiscount && (
            <div className={`space-y-1.5 ${settings.showTax ? 'col-span-2' : 'col-span-4'}`}>
              {/* v-discount-label-right-to-input-edge — the label
                  needs to right-align to the INPUT's right edge (i.e.
                  where the "0" value sits), not the CELL's right edge
                  which sits past the $/% toggle — otherwise "Discount"
                  hangs over the toggle and no longer sits above its
                  own value.

                  Invisible $/% spacer reserves the toggle's horizontal
                  slot. Kept at `h-0` (was `py-1.5 text-sm` which added
                  height and pushed the whole cell 4-6 px below Taxation)
                  so the row's vertical extent tracks the Label + its
                  `text-xs` line height only. */}
              <div className="flex items-center gap-2">
                <Label className="text-xs flex-1 block text-right">
                  Discount {discountType === 'percent' && (
                    <span className="text-[10px] text-gray-400">→ {fmtMoney(computedDiscount, currency)}</span>
                  )}
                </Label>
                <div className="shrink-0 inline-flex invisible h-0 overflow-hidden" aria-hidden="true">
                  <span className="px-3 py-1.5 text-sm">{currencyApi.currencySymbol(currency)}</span>
                  <span className="px-3 py-1.5 text-sm border-l">%</span>
                </div>
              </div>
              {/* Input + segmented type toggle. The two used to share
                  a border (rounded-r-none + border-l-0) which pressed
                  the value flush against the $/% chip. Small gap + each
                  control keeping its own rounded border reads cleaner
                  and gives the digits breathing room. */}
              <div className="flex items-center gap-2">
                <NumericInput
                  value={discountValue}
                  onChange={setDiscountValue}
                  decimals={2}
                  className="flex-1"
                />
                <div className="inline-flex border rounded-md overflow-hidden shrink-0">
                  <button
                    type="button"
                    onClick={() => setDiscountType('amount')}
                    className={`px-3 py-1.5 text-sm ${discountType === 'amount'
                      ? 'bg-blue-50 text-blue-700' : 'bg-white text-gray-500 hover:bg-gray-50'}`}
                    title="Flat money-off"
                  >{currencyApi.currencySymbol(currency)}</button>
                  <button
                    type="button"
                    onClick={() => setDiscountType('percent')}
                    className={`px-3 py-1.5 text-sm border-l ${discountType === 'percent'
                      ? 'bg-blue-50 text-blue-700' : 'bg-white text-gray-500 hover:bg-gray-50'}`}
                    title="Percentage of subtotal"
                  >%</button>
                </div>
              </div>
            </div>
            )}
          </div>
          )}

          {/* V-invoice-purpose — one-liner right above the Notes/Terms
              row. Sale-scope toggle in Accountant Settings hides it.
              V-invoice-purpose-picker — reuses the same
              SearchablePicker pattern the Customer picker uses: the
              tenant's previously-used purposes are one-click choices;
              a novel purpose falls through to the "Create" affordance
              and lands on the invoice as free text. The picker owns
              the string identity (value === label === the purpose
              text), so there's no separate lookup table — the
              backend's DISTINCT query IS the source of truth. */}
          {settings.showPurpose && (
            <div className="space-y-1.5">
              <Label className="text-xs">Purpose</Label>
              <SearchablePicker
                value={purpose}
                onChange={setPurpose}
                placeholder='Pick or type a purpose — e.g. "Q3 consulting retainer"'
                searchPlaceholder="Search or type a new purpose…"
                emptyResultsLabel="No match — type a new purpose to add."
                createLabel={q => `Add "${q}" as a new purpose`}
                onCreate={async (label) => {
                  const trimmed = label.trim();
                  // Add locally so the freshly-created value appears
                  // in the dropdown for the rest of this session; the
                  // canonical list refreshes on the next form open
                  // via loadPurposes(). Backend picks up the string
                  // when the invoice saves — no separate persist call.
                  setPurposeOptions(prev =>
                    prev.includes(trimmed) ? prev : [...prev, trimmed].sort(),
                  );
                  return { value: trimmed, label: trimmed };
                }}
                options={purposeOptions.map(p => ({ value: p, label: p }))}
              />
            </div>
          )}

          {/* Two-column layout: Notes on the left (prints under the
              template's Notes heading), Terms + Summary stacked on the
              right (terms above the totals card). Same shape on create,
              edit, and detail surfaces. */}
          {/* Notes / Terms 2-col + summary. Either or both can be hidden
              via the Accountant Settings popup. When only one is on
              we drop to a single-column layout so the visible textarea
              gets full width. */}
          <div className={`grid gap-3 ${
            (settings.showNotes && settings.showTerms) ? 'grid-cols-2' : 'grid-cols-1'
          }`}>
            {settings.showNotes && (
            <div className="space-y-1.5 flex flex-col">
              <Label className="text-xs">Notes</Label>
              <Textarea
                rows={8}
                value={notes} onChange={e => setNotes(e.target.value)}
                placeholder="Printed under Notes on the invoice"
                maxLength={LEN.longText}
                className="flex-1 resize-none"
              />
            </div>
            )}
            <div className="space-y-3 flex flex-col">
              {settings.showTerms && (
              <div className="space-y-1.5 flex-1 flex flex-col">
                <Label className="text-xs">Terms &amp; conditions</Label>
                <Textarea
                  rows={3}
                  value={terms} onChange={e => setTerms(e.target.value)}
                  placeholder="Payment terms, bank details, or disclaimers — printed on the invoice"
                  maxLength={LEN.longText}
                  className="flex-1 resize-none"
                />
              </div>
              )}
              <div className="bg-slate-50 rounded-md p-3 space-y-1 text-sm">
                <div className="flex justify-end gap-6">
                  <span className="text-gray-600">Subtotal</span>
                  <span className="tabular-nums w-32 text-right">{fmtMoney(subtotal, currency)}</span>
                </div>
                {settings.showTax && (
                <div className="flex justify-end gap-6">
                  <span className="text-gray-600">Tax</span>
                  <span className="tabular-nums w-32 text-right">{fmtMoney(computedTax, currency)}</span>
                </div>
                )}
                {settings.showDiscount && (
                <div className="flex justify-end gap-6">
                  <span className="text-gray-600">Discount</span>
                  <span className="tabular-nums w-32 text-right">− {fmtMoney(computedDiscount, currency)}</span>
                </div>
                )}
                <div className="flex justify-end gap-6 font-semibold border-t pt-1 mt-1">
                  <span>Total {currency}</span>
                  <span className="tabular-nums w-32 text-right">{fmtMoney(total, currency)}</span>
                </div>
                {/* The total in the company's other currency, at the
                    rate typed above. Shown only while that rate field is
                    shown (the form's currency is not the secondary). */}
                {currencySettings?.secondaryCurrency && currency !== currencySettings.secondaryCurrency
                  && otherCur && totalOther != null && (
                  <div className="flex justify-end gap-6 text-gray-700">
                    <span>
                      Total {otherCur}
                      {' '}<span className="text-[10px] text-gray-400">@ {Number(exchangeRate) || 0}</span>
                    </span>
                    <span className="tabular-nums w-32 text-right">
                      {fmtMoney(totalOther, otherCur)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* v-invoice-footer-primary-save-close — "Save & close" is
            the primary (blue) affordance on create; "Create draft"
            drops to outline. Rationale: most operators want the
            issued/progress path (skip-draft), not the two-step
            draft-then-issue path — the primary color should point
            at the more-frequent action. Draft stays visible as an
            outline for the "not sure yet, come back later" case.
            Order still matches v-invoice-footer-reorder: Cancel,
            Draft, Save & add new, Save & close.
            Edit mode is unchanged — the two "Save & …" variants
            are hidden, so it stays Cancel + Save changes (which is
            still the natural primary on that path). */}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button variant={isEdit ? undefined : 'outline'} onClick={submit} disabled={saving}>
            {saving ? 'Saving…' : (isEdit ? 'Save changes' : 'Create draft')}
          </Button>
          {/* Save & add new and Save & close both skip Draft and issue
              directly to Progress — only available on create, since on
              edit the row already exists with a final state. */}
          {!isEdit && (
            <>
              <Button variant="outline" onClick={submitAndNew} disabled={saving} title="Save as Progress and reset the form for the next entry">
                {saving ? 'Saving…' : 'Save & New'}
              </Button>
              <Button onClick={submitAndClose} disabled={saving} title="Save as Progress and close the dialog">
                {saving ? 'Saving…' : 'Save & close'}
              </Button>
            </>
          )}
          {canPayNow && (
            <Button
              onClick={() => { if (validate()) setPayNowOpen(true); }}
              disabled={saving}
              className="bg-emerald-600 hover:bg-emerald-700"
              title="Create the invoice and record its payment in one step"
            >
              <Wallet className="h-4 w-4 mr-1.5" /> Pay now
            </Button>
          )}
        </DialogFooter>
        {payNowOpen && payCurrency && (
          <PayNowDialog
            total={total}
            currency={payCurrency}
            docRate={Number(exchangeRate) || null}
            busy={saving}
            onCancel={() => { if (!saving) setPayNowOpen(false); }}
            onConfirm={submitAndPay}
          />
        )}
      </DialogContent>
      {quickAdd.dialog}
      {/* v-recurring-items — the explicit decision when saving a live
          invoice with repeating items: Apply / Keep as is, and Cancel
          (or Esc) saves nothing. */}
      <AlertDialog open={applyAskOpen} onOpenChange={o => { if (!o) settleApplyAsk(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('invoice.recurring.apply.title', 'Apply to future invoices?')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('invoice.recurring.apply.body', 'Repeating items will bill with these changes.')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => settleApplyAsk(null)}>{t('action.cancel', 'Cancel')}</AlertDialogCancel>
            <Button variant="outline" onClick={() => settleApplyAsk(false)}>
              {t('invoice.recurring.apply.keep', 'Keep as is')}
            </Button>
            <Button onClick={() => settleApplyAsk(true)}>
              {t('invoice.recurring.apply.apply', 'Apply')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {/* Per-row barcode scanner — mounted once at the form level.
          Fills whichever row set scanTargetIdx and self-closes. */}
      <CameraBarcodeScanner
        open={scanTargetIdx !== null}
        onOpenChange={o => { if (!o) setScanTargetIdx(null); }}
        onDecoded={code => {
          const target = scanTargetIdx;
          setScanTargetIdx(null);
          if (target !== null) void fillItemFromBarcode(target, code);
        }}
      />
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Detail dialog — read-only view + actions + payments                        */
/* -------------------------------------------------------------------------- */
function InvoiceDetailDialog({
  invoiceId, customers, canEdit, settings, onClose, onChanged, onEdit,
  autoSendTelegram, onAutoSendConsumed, onOpenInvoice,
}: {
  invoiceId: string;
  customers: customersApi.Customer[];
  canEdit: boolean;
  /** Tenant Accountant settings — same flags that drive the create
   *  form gate the View Details popup too, so a section that's
   *  hidden on the form (e.g. Discount off) also disappears here. */
  settings: accountingSettingsApi.AccountingSettings;
  onClose: () => void;
  onChanged: () => void;
  /** Called when the user clicks Edit. The parent should close this
   *  dialog and open the form dialog in edit-mode with the invoice. */
  onEdit: (inv: invoicesApi.Invoice) => void;
  /** When true, the dialog fires a one-shot image-based Telegram
   *  send right after the invoice + company info finish loading.
   *  Used by the Save & Close path so the customer receives the
   *  rendered invoice (sendPhoto) instead of the BE's text-only
   *  fallback. */
  autoSendTelegram?: boolean;
  /** Callback to flip {@code autoSendTelegram} off in the parent so
   *  the send never fires twice (e.g. on a re-render). */
  onAutoSendConsumed?: () => void;
  /** Show another invoice in this dialog — the source invoice of one a
   *  repeating line billed. */
  onOpenInvoice?: (id: string) => void;
}) {
  const { t } = useI18n();
  // Record payment = POST /payments (invoice:create); delete payment =
  // DELETE /payments/{id} (invoice:delete); Bot Link needs telegram:create.
  const { canCreate, canDelete } = useAuth();
  const [invoice, setInvoice] = useState<invoicesApi.Invoice | null>(null);
  const [parentInvoice, setParentInvoice] = useState<invoicesApi.Invoice | null>(null);
  /** v-recurring-items — this invoice's schedules (an original) or its
   *  origin + Telegram delivery (a generated one). Null when the read
   *  failed or the kind cannot repeat; the rest of the dialog stands. */
  const [recurring, setRecurring] = useState<invoicesApi.RecurringOverview | null>(null);
  const { formatDate } = useDateFormat();
  // Tenant-wide currency settings — drives the secondary-total row's
  // visibility + label on the totals block below. The invoice itself
  // stores only its own currency + exchange rate; the secondary code
  // (KHR / KRW / …) comes from the current tenant setting so the
  // detail view uses the same vocabulary the form does. Read through
  // usePrimaryCurrency (any signed-in user), so a one-currency company
  // never prints a second total or the made-up rate.
  const detailCcy = usePrimaryCurrency();
  const currencySettings = useMemo(() => (detailCcy.known
    ? { primaryCurrency: detailCcy.primary, secondaryCurrency: detailCcy.secondary }
    : null), [detailCcy.known, detailCcy.primary, detailCcy.secondary]);
  // Company info drives the print header (logo, Khmer + English name,
  // VAT TIN boxes, address, phone). Loaded once when the dialog opens —
  // soft-fail so the print still renders without it.
  const [companyInfo, setCompanyInfo] = useState<settingsApi.CompanyInfo | null>(null);
  /** Tenant's active default invoice template. Null until the API
   *  responds; the print component falls back to the built-in config
   *  in that window (and permanently when the tenant has no custom
   *  default active). */
  const [invoiceTemplate, setInvoiceTemplate] = useState<InvoiceTemplate | null>(null);
  /* v-receipt-follows-template — the RECEIPT template, for the
   * "print as receipt" path below. Separate from the invoice one
   * above: a tenant can run a different default per kind. Null when
   * they have not made one, which the builder reads as "POS
   * settings alone". */
  const [receiptTemplate, setReceiptTemplate] = useState<TemplateConfig | null>(null);
  // Payments augmented with the source document they were recorded
  // against — so the unified table on a root invoice can show
  // payments + DN receipts + CN refunds in one chronological view.
  const confirm = useConfirm();
  type LedgerPayment = paymentsApi.Payment & {
    documentNo: string;
    documentKind: invoicesApi.InvoiceKind;
  };
  const [payments, setPayments] = useState<LedgerPayment[]>([]);
  /** Pagination over the line items + the unified payments ledger
   *  inside the detail dialog. Same Cash-Advance-style usePagination
   *  hook the list pages use, so the UX feels identical when an
   *  invoice carries a long line list or has been adjusted many
   *  times via CN/DN. Resets to page 1 whenever the source array
   *  reference flips (after a payment add / void). */
  const itemsPagination = usePagination(invoice?.items ?? [], 10);
  const paymentsPagination = usePagination(payments, 10);
  /** Pending payment to show the customer receipt card for. Set on
   *  the row's "Receipt" button; cleared when the dialog closes. */
  const [receiptForPayment, setReceiptForPayment] = useState<LedgerPayment | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [payDialogOpen, setPayDialogOpen] = useState(false);
  const [mailDialogOpen, setMailDialogOpen] = useState(false);
  /** Auto-minted PayWay session for this invoice — populated on load
   *  when the backend has one saved. Used to attach the checkout URL
   *  to outgoing Mail / Telegram invoice sends so the customer
   *  receives a payable link alongside the invoice itself. */
  const [paymentLink, setPaymentLink] = useState<paywayApi.PurchaseSession | null>(null);
  // Dedicated flag for the Telegram send so the dropdown trigger
  // can show a spinner + block double-clicks without also locking
  // out the Edit / Void / Record-payment actions that share `busy`.
  const [telegramBusy, setTelegramBusy] = useState(false);
  // v-send-menu-bot-link-gate — hide "Bot Link" from the Send menu
  // when neither the tenant's own bot nor the platform fallback is
  // configured. Same guard the Quotation dialog uses.
  const [botAvailable, setBotAvailable] = useState<boolean>(false);
  useEffect(() => {
    telegramApi.getStatus()
      .then(s => setBotAvailable(s.source !== 'none'))
      .catch(() => setBotAvailable(false));
  }, []);

  /** Manual "Send via Telegram" trigger. Hits the synchronous
   *  send endpoint so the operator sees an immediate toast for the
   *  three outcomes that matter: delivered, customer not linked,
   *  or agent unreachable.
   *
   *  <p>Captures the currently-mounted print template DOM as a PNG
   *  before calling the API so the customer receives the actual
   *  Cambodian tax-invoice layout via Telegram sendPhoto. Capture failures fall
   *  back silently to a plain text message — never blocks the
   *  send.</p> */
  const sendViaTelegram = async () => {
    if (!invoice || telegramBusy) return;
    setTelegramBusy(true);
    try {
      const imageDataUrl = await capturePrintImage();
      const res = await invoicesApi.sendTelegram(invoice.id, imageDataUrl ?? undefined);
      switch (res.status) {
        case 'sent':
          toast.success(`Invoice ${invoice.invoiceNo} sent via Telegram`);
          break;
        case 'not_linked':
          toast.error('Customer hasn\'t connected their Telegram yet — share the link from the Customers page first.');
          break;
        case 'disabled':
          toast.error('Telegram delivery isn\'t configured on this server.');
          break;
        case 'failed':
          toast.error(`Telegram send failed: ${res.message ?? 'unknown error'}`);
          break;
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Telegram send failed');
    } finally {
      setTelegramBusy(false);
    }
  };

  // v-forward-share — shared hook packages the forward flow. Only
  // the per-doc summary + filename differ from Quotation.
  const forwardCustomer = invoice ? customers.find(c => c.id === invoice.customerId) : undefined;
  const forwardShare = useForwardShare({
    buildConfig: () => invoice ? {
      title: `Invoice ${invoice.invoiceNo}`,
      summary: [
        `Invoice ${invoice.invoiceNo}`,
        forwardCustomer?.name && `Customer: ${forwardCustomer.name}`,
        invoice.issueDate && `Issue date: ${formatDate(invoice.issueDate)}`,
        invoice.dueDate && `Due: ${formatDate(invoice.dueDate)}`,
        `Total: ${fmtMoney(invoice.total, invoice.currency)}`,
      ].filter((s): s is string => typeof s === 'string').join('\n'),
      fileNameStem: invoice.invoiceNo,
    } : null,
    busy: telegramBusy,
    setBusy: setTelegramBusy,
  });

  const customer = invoice ? customers.find(c => c.id === invoice.customerId) : undefined;

  /** Print routing (V135): POS-origin invoices render the thermal
   *  receipt; everything else uses the standard Khmer-fonts invoice
   *  print. Looks up the POS order + POS settings + items catalog
   *  on demand so the receipt has the cash-tendered / change / queue
   *  number / per-line notes the regular Invoice payload doesn't
   *  carry. Falls back to the invoice print if the lookup fails so
   *  the operator always gets a printable artefact. */
  const printInvoiceOrReceipt = async (inv: invoicesApi.Invoice) => {
    if (!inv.posOrderId) {
      await printWithKhmerFonts();
      return;
    }
    try {
      const [order, settings, items] = await Promise.all([
        posApi.getByInvoice(inv.id),
        accountingSettingsApi.get('pos'),
        itemsApi.list({ size: 500, slim: true, images: 'ref' }),   // SKUs only
      ]);
      // Pick the most recent settlement-direction payment against
      // this invoice — its date is what the "next to PAID stamp"
      // line should read. Falls back to undefined so the receipt
      // template lands on the order's checkout date (legacy
      // behaviour) if no payments have posted yet.
      const isCn = inv.kind === 'credit_note';
      const paidWhen = payments
        .filter(p => (isCn ? p.direction === 'debit' : p.direction === 'credit'))
        .map(p => p.paymentDate)
        .filter(Boolean)
        .sort()
        .pop();
      const ok = printPosReceipt({
        order,
        settings,
        items: items.content,
        shopNameFallback: companyInfo?.name ?? undefined,
        // The invoice's issueDate is the authoritative "when this
        // sale is dated" — it may have been shifted via Edit off the
        // raw POS checkout timestamp. Feed it in so the printed
        // receipt matches what the operator sees on the invoice.
        issueDateOverride: inv.issueDate ?? null,
        paidDateOverride: paidWhen ?? null,
        // Company address / phone under the shop name; the customer's
        // own phone / address in the customer block.
        company: companyInfo,
        customer: customer ?? null,
        // v-receipt-follows-template — a re-print from the invoice
        // follows the same Receipt template the POS page uses, so
        // the two produce the same document.
        template: receiptTemplate,
      });
      if (!ok) toast.error('Failed to open the print dialog.');
    } catch (e) {
      console.warn('POS receipt lookup failed, falling back to invoice print', e);
      await printWithKhmerFonts();
    }
  };

  /* Print paper — chosen in PrintPaperChooser (Invoice A5 / A4, or the
   * receipt for a POS sale), with "Set as default" so a counter stops
   * being asked. The page size goes into the print @page below; null
   * until someone picks, which keeps the template's own paper. */
  const [printPaper, setPrintPaper] = useState<'A4' | 'A5' | null>(null);
  const templatePaper: 'A4' | 'A5' = invoiceTemplate?.config?.paperSize === 'A5' ? 'A5' : 'A4';
  const printPage = async (paper: 'A4' | 'A5') => {
    flushSync(() => setPrintPaper(paper));
    await printWithKhmerFonts();
  };
  const receiptPaper = receiptTemplate?.paperSize === '58mm' ? '58mm' : '80mm';
  const paperOptions: PaperOption[] = invoice ? [
    ...(invoice.posOrderId ? [{
      key: 'receipt', label: t('print.receipt', 'Receipt'),
      hint: t('print.receipt_hint', '{size} receipt roll').replace('{size}', receiptPaper),
      short: receiptPaper, icon: <Receipt className="h-4 w-4" />,
      run: () => printInvoiceOrReceipt(invoice),
    }] : []),
    { key: 'invoice-a5', label: t('print.invoice_a5', 'Invoice A5'), hint: t('print.a5_hint', 'Half sheet, 148 × 210 mm'),
      short: 'A5', icon: <FileText className="h-4 w-4" />, run: () => printPage('A5') },
    { key: 'invoice-a4', label: t('print.invoice_a4', 'Invoice A4'), hint: t('print.a4_hint', 'Full sheet, 210 × 297 mm'),
      short: 'A4', icon: <ScrollText className="h-4 w-4" />, run: () => printPage('A4') },
  ] : [];
  const suggestedPaper = invoice?.posOrderId ? 'receipt' : templatePaper === 'A5' ? 'invoice-a5' : 'invoice-a4';

  // v-primary-currency — the invoice's balance, in the INVOICE's own
  // currency: Total (= invoice.total + ΣDN − ΣCN) minus every payment
  // converted at the invoice's saved rate. It was computed as if every
  // invoice were in dollars, so a ៛20,000 invoice paid ៛20,000 read
  // "AR (USD) $19,995.12" (20,000 − 20,000 ÷ 4,100). Feeds the AR
  // figure, the summary rows, the PAID stamp and the Record-payment
  // button (allowed while anything is still owed, even when the
  // server's status already says paid).
  const ledger = (() => {
    if (!invoice) return { total: 0, received: 0, ar: 0, sumDn: 0, sumCn: 0 };
    const nonVoidAdj = (invoice.adjustments ?? []).filter(a => a.status !== 'void');
    const sumDn = nonVoidAdj.filter(a => a.kind === 'debit_note').reduce((s, a) => s + a.total, 0);
    const sumCn = nonVoidAdj.filter(a => a.kind === 'credit_note').reduce((s, a) => s + a.total, 0);
    const total = invoice.total + sumDn - sumCn;
    const received = receivedInDocCurrency(payments, invoice);
    return { total, received, ar: total - received, sumDn, sumCn };
  })();
  const arInv = ledger.ar;
  const arEps = moneyEpsilon(invoice?.currency);

  const load = async () => {
    setLoading(true);
    try {
      const inv = await invoicesApi.get(invoiceId);
      setInvoice(inv);
      // v-recurring-items — read alongside the payments; soft-fail.
      const recurringRead = canRepeatKind(inv.kind)
        ? invoicesApi.recurringOverview(inv.id).catch(() => null)
        : Promise.resolve(null);
      // Build the list of documents that contribute payments to this
      // dialog: the invoice itself + each non-void adjustment if this
      // is a root invoice. For an adjustment view (CN/DN) we just
      // fetch its own payments.
      const sources: { id: string; invoiceNo: string; kind: invoicesApi.InvoiceKind }[] = [
        { id: inv.id, invoiceNo: inv.invoiceNo, kind: inv.kind },
      ];
      if (!inv.parentInvoiceId) {
        for (const a of inv.adjustments ?? []) {
          if (a.status !== 'void') {
            sources.push({ id: a.id, invoiceNo: a.invoiceNo, kind: a.kind });
          }
        }
      }
      const payArrays = await Promise.all(
        sources.map(s =>
          // 4xx is normal when the user has no payment:view; swallow rather
          // than tossing a toast for the read-only audit panel.
          paymentsApi.listForInvoice(s.id).catch(() => [] as paymentsApi.Payment[]),
        ),
      );
      const combined: LedgerPayment[] = [];
      payArrays.forEach((arr, idx) => {
        const src = sources[idx];
        for (const p of arr) {
          combined.push({ ...p, documentNo: src.invoiceNo, documentKind: src.kind });
        }
      });
      // Sort chronological so the table reads like a ledger.
      combined.sort((a, b) => a.paymentDate.localeCompare(b.paymentDate));
      setPayments(combined);
      setRecurring(await recurringRead);
      // If this is an adjustment, follow the parent edge so the
      // "Adjusts invoice" row can show the human-readable number
      // instead of a raw UUID. Soft-fail — a deleted parent
      // (theoretically impossible since we block delete with kids)
      // shouldn't crash the read.
      if (inv.parentInvoiceId) {
        invoicesApi.get(inv.parentInvoiceId)
          .then(setParentInvoice)
          .catch(() => setParentInvoice(null));
      } else {
        setParentInvoice(null);
      }
      // Look up an existing PayWay paylink for this invoice. The
      // server auto-mints on issue when ABA PayWay is configured,
      // so most issued invoices come back with a ready URL. Soft-
      // fail — a missing endpoint or 4xx just means "no link yet"
      // and the operator can still mint manually via the button.
      try {
        const link = await paywayApi.findInvoicePaymentLink(inv.id);
        setPaymentLink(link);
      } catch {
        setPaymentLink(null);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to load invoice');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [invoiceId]);
  useEffect(() => {
    settingsApi.getCompanyInfo().then(setCompanyInfo).catch(() => setCompanyInfo(null));
  }, []);
  /** Fetch the active default template on mount. 404 → null → the
   *  print component uses the built-in config. */
  /* v-forward-waits-for-template — SETTLED, not "has a value". The
   * template is null both while the request is in flight and for a
   * tenant with no default, so anything waiting on a non-null value
   * would wait forever in the second case. The auto-send below
   * needs to know the difference. */
  const [templatesSettled, setTemplatesSettled] = useState(false);
  useEffect(() => {
    void Promise.allSettled([
      invoiceTemplates.getDefault('receipt')
        .then(t => setReceiptTemplate(t.config))
        .catch(() => setReceiptTemplate(null)),
      invoiceTemplates.getDefault('invoice')
        .then(setInvoiceTemplate)
        .catch(() => setInvoiceTemplate(null)),
    ]).then(() => setTemplatesSettled(true));
  }, []);

  // Item codes (SKU) and pictures for the print template's lines, which
  // carry only the stock item's id. A line without one prints its name
  // alone. The lookup already sends each item's image inline, so a
  // picture costs no extra call and never taints the image capture. The
  // full image, not the thumbnail: the evidence photo prints large.
  const [skuById, setSkuById] = useState<Record<string, string>>({});
  const [imageById, setImageById] = useState<Record<string, string>>({});
  useEffect(() => {
    const ids = [...new Set((invoice?.items ?? []).map(l => l.stockItemId).filter((v): v is string => !!v))];
    if (ids.length === 0) { setSkuById({}); setImageById({}); return; }
    let live = true;
    itemsApi.lookup(ids)
      .then(found => {
        if (!live) return;
        setSkuById(Object.fromEntries(found.filter(i => i.sku).map(i => [i.id, i.sku as string])));
        setImageById(Object.fromEntries(found
          .map(i => [i.id, i.imageUrl || i.imageThumbUrl] as const)
          .filter((e): e is readonly [string, string] => !!e[1])));
      })
      .catch(() => { if (live) { setSkuById({}); setImageById({}); } });
    return () => { live = false; };
  }, [invoice]);

  /** Auto-send-Telegram one-shot — used by the Save & Close create
   *  path. Waits for the invoice + company info to load (the print
   *  template needs both to render fully), gives the DOM one paint
   *  cycle, then captures the print template as a PNG and fires
   *  sendTelegram. The {@code autoSentRef} guard makes sure a parent
   *  re-render or a {@code load()} refresh never fires the send
   *  twice. */
  const autoSentRef = React.useRef(false);
  useEffect(() => {
    if (!autoSendTelegram) return;
    if (autoSentRef.current) return;
    if (!invoice || !companyInfo) return;            // wait for both
    // v-forward-waits-for-template — and for the template fetch to
    // settle. Without this the capture raced it: company info and
    // the template are separate requests, and whenever the template
    // lost, the customer was sent an image of the BUILT-IN layout
    // rather than the tenant's own. Silent, and only on slower
    // connections, which is the worst shape for a bug like this.
    if (!templatesSettled) return;
    if (invoice.status !== 'progress') return;       // skip drafts / voids
    autoSentRef.current = true;
    const handle = setTimeout(async () => {
      try {
        const imageDataUrl = await capturePrintImage();
        const res = await invoicesApi.sendTelegram(invoice.id, imageDataUrl ?? undefined);
        if (res.status === 'sent') {
          toast.success(`Invoice ${invoice.invoiceNo} sent via Telegram`);
        } else if (res.status === 'not_linked' || res.status === 'disabled') {
          // Customer has no Telegram link / Telegram not configured —
          // stay quiet on auto-send so the operator isn't nagged on
          // every save.
        } else {
          toast.error(`Telegram send failed: ${res.message ?? 'unknown error'}`);
        }
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Telegram send failed');
      } finally {
        onAutoSendConsumed?.();
      }
    }, 200);
    return () => clearTimeout(handle);
  }, [autoSendTelegram, invoice, companyInfo, templatesSettled, onAutoSendConsumed]);

  // Overdue invoices: Edit opens a due date + note dialog instead of the
  // full form — the lines and amounts are locked server-side.
  const [termsOpen, setTermsOpen] = useState(false);
  const [termsDue, setTermsDue] = useState('');
  const [termsNote, setTermsNote] = useState('');
  const openTerms = () => {
    if (!invoice) return;
    setTermsDue(invoice.dueDate ?? '');
    setTermsNote(invoice.notes ?? '');
    setTermsOpen(true);
  };

  const doAction = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      toast.success(label);
      await load();
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : `${label} failed`);
    } finally {
      setBusy(false);
    }
  };

  /* v-recurring-invoice — Pause / Resume / Cancel the recurring invoice:
   * the server keeps a schedule per line, so the action goes to each one
   * it applies to, one after another. The first refusal stops the rest
   * and is shown as is (doAction); the dialog reloads either way, so the
   * card shows where every schedule really stands. Cancel confirms first
   * — it cannot be undone. */
  const doSchedules = async (action: 'pause' | 'resume' | 'cancel') => {
    const targets = schedulesFor(action, recurring?.schedules ?? []);
    if (targets.length === 0) return;
    if (action === 'cancel' && !(await confirm({
      title: t('invoice.recurring.cancel_all_title', 'Cancel recurring?'),
      message: t('invoice.recurring.cancel_all_msg', 'No more invoices from it. Billed ones stay.'),
      confirmLabel: t('invoice.recurring.cancel_all_confirm', 'Cancel recurring'),
      cancelLabel: t('invoice.recurring.keep', 'Keep'),
      variant: 'destructive',
    }))) return;
    const label = action === 'pause' ? t('invoice.recurring.status.PAUSED', 'Paused')
      : action === 'resume' ? t('invoice.recurring.resumed', 'Resumed')
      : t('invoice.recurring.status.CANCELLED', 'Cancelled');
    await doAction(label, async () => {
      try {
        for (const s of targets) {
          if (action === 'pause') await invoicesApi.pauseRecurring(s.id);
          else if (action === 'resume') await invoicesApi.resumeRecurring(s.id);
          else await invoicesApi.cancelRecurring(s.id);
        }
      } catch (e) {
        // Some may have moved before the refusal — show where they stand.
        await load().catch(() => { /* the error below says enough */ });
        throw e;
      }
    });
  };

  /** Send a generated invoice to the customer's Telegram again. The call
   *  makes one real attempt and returns how it went. */
  const resendRecurring = async () => {
    if (!invoice) return;
    setBusy(true);
    try {
      const d = await invoicesApi.retryRecurringDelivery(invoice.id);
      setRecurring(r => (r ? { ...r, delivery: d } : r));
      if (d.status === 'SENT') {
        toast.success(t('invoice.recurring.sent', 'Sent via Telegram'));
      } else if (d.lastResult === 'not_linked') {
        toast.error(t('invoice.recurring.not_linked_toast', "Customer hasn't connected their Telegram yet."));
      } else if (d.lastResult === 'disabled') {
        toast.error(t('invoice.recurring.disabled_toast', "Telegram delivery isn't configured on this server."));
      } else {
        toast.error(d.lastError ?? t('invoice.recurring.send_failed', 'Telegram send failed'));
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('invoice.recurring.send_failed', 'Telegram send failed'));
    } finally {
      setBusy(false);
    }
  };

  // AR == 0 (snap-to-zero) means the chain is balanced. Use the
  // same epsilon as fmtMoney so the stamp and the AR figure agree
  // on what "settled" means.
  const isPaid = invoice ? Math.abs(arInv) < arEps && invoice.status !== 'draft' && invoice.status !== 'void' : false;

  return (
    <Dialog open onOpenChange={onClose}>
      {/* DO NOT add `relative` here — shadcn's DialogContent base
          class is `fixed top-[50%] left-[50%]` for centering, and
          `relative` overrides `fixed` (Tailwind later-wins on the
          same property) which causes the dialog to mount off-screen
          below the page flow. The stamp's absolute positioning
          anchors to DialogContent because `fixed` is already a
          positioned ancestor — no extra `relative` needed. */}
      {/* v-invoice-detail-close-inline — Radix's default X (absolute
          top:4 right:4) rendered oddly on narrow mobile screens: the
          header's action row sat next to it and the two visually
          collided / the X appeared on the wrong side after content
          wrapping. Fix: hideClose kills Radix's absolute X; we render
          our OWN X as the LAST item in the action row below, so the
          order is Print → Send → Void → X guaranteed on every screen
          size (and the group wraps as one unit if needed). */}
      <DialogContent className="sm:max-w-[1260px] w-[90vw] max-h-[90vh] overflow-y-auto" hideClose>
        {/* Stamp lives at DialogContent root so it overlays the whole
            preview area regardless of where the user scrolls inside.
            Only shown for non-draft/void invoices with AR ≈ 0. */}
        <PaidStamp show={isPaid} />
        {/* Header is always rendered so Radix' DialogTitle requirement
            is satisfied even during the brief load. Action buttons +
            badges only appear once invoice is in. */}
        <DialogHeader>
          <div className="flex items-start justify-between gap-3">
            <div>
              <DialogTitle className="tabular-nums">{invoice?.invoiceNo ?? 'Invoice details'}</DialogTitle>
              <DialogDescription className="flex items-center gap-2 mt-1">
                {loading || !invoice ? (
                  <span className="text-xs text-gray-500">Loading invoice…</span>
                ) : (
                  <>
                    {/* POS-origin invoices (V135) display "POS" as
                        the type chip — the underlying kind is still
                        commercial / tax for ledger purposes, but for
                        the operator the source matters more than the
                        kind. */}
                    {invoice.posOrderId ? (
                      <Badge variant="outline" className="border-emerald-300 text-emerald-700 bg-emerald-50">
                        POS
                      </Badge>
                    ) : (
                      <Badge variant="outline" className={KIND_BADGE_CLASS[invoice.kind]}>
                        {KIND_LABEL[invoice.kind]}
                      </Badge>
                    )}
                    <Badge variant="outline" className={`capitalize ${STATUS_BADGE_CLASS(invoice.status)}`}>
                      {invoice.status}
                    </Badge>
                    <span className="text-xs text-gray-500">{formatDate(invoice.issueDate)}</span>
                  </>
                )}
              </DialogDescription>
              {/* v-doc-audit-line — creator / last editor under the meta row */}
              {invoice && (
                <DocAuditLine createdBy={invoice.createdByName} updatedBy={invoice.updatedByName} className="mt-1" />
              )}
            </div>
            {/* v-invoice-detail-close-inline — the X is now the last
                button in this row (see below) instead of Radix's
                absolute-positioned close, so no `mr-10` clearance is
                needed anymore. print:hidden drops the whole action
                row from the Print output. Gated on `invoice` so the
                buttons don't render before data is in.

                flex-wrap so on very narrow phones the buttons wrap
                below the title instead of overflowing horizontally. */}
            {invoice && (
              <div className="flex flex-wrap gap-1.5 justify-end print:hidden">
                <PrintPaperChooser kind="invoice" options={paperOptions} suggestedKey={suggestedPaper} />
                {/* v-invoice-void-hide-send — hide the entire Send
                    dropdown for void invoices. A void invoice
                    represents "this document is cancelled and no
                    longer receivable"; emailing or Telegramming it
                    to the customer would give them a broken link
                    (BE public view refuses void invoices with 404)
                    and a confusing message. */}
                {invoice.status !== 'void' && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        size="sm" variant="outline"
                        disabled={invoice.status === 'draft' || telegramBusy}
                        title={invoice.status === 'draft'
                          ? 'Issue the invoice before sending'
                          : 'Send invoice to the customer'}
                      >
                        {telegramBusy ? (
                          <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />
                        ) : (
                          <Send className="h-3.5 w-3.5 mr-1" />
                        )}
                        {telegramBusy ? 'Sending…' : 'Send'}
                        <ChevronDown className="h-3 w-3 ml-1.5 opacity-70" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-44">
                      <DropdownMenuItem onSelect={() => setMailDialogOpen(true)}>
                        <Mail className="h-4 w-4 mr-2 text-blue-600" />
                        Email
                      </DropdownMenuItem>
                      {botAvailable && canCreate('telegram') && (
                        <DropdownMenuItem
                          onSelect={(e) => {
                            // Keep the menu's auto-close from firing the
                            // handler twice, then drive the spinner
                            // ourselves via telegramBusy.
                            e.preventDefault();
                            if (!telegramBusy) void sendViaTelegram();
                          }}
                          disabled={telegramBusy}
                        >
                          <MessageCircle className="h-4 w-4 mr-2 text-sky-600" />
                          Bot Link
                        </DropdownMenuItem>
                      )}
                      {/* v-forward-share — shared "Forward to" chooser. */}
                      <DropdownMenuItem onSelect={(e) => {
                        e.preventDefault();
                        forwardShare.open();
                      }}>
                        <Share2 className="h-4 w-4 mr-2 text-blue-600" />
                        Forward to
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                {/* Edit available only on draft + progress per the
                    legal-document rule — paid / partially / overdue /
                    void rows must be adjusted via a credit or debit
                    note, not by rewriting the original. */}
                {canEdit && (invoice.status === 'draft' || invoice.status === 'progress') && (
                  <Button size="sm" variant="outline" disabled={busy}
                    onClick={() => onEdit(invoice)}
                  >
                    <Pencil className="h-3.5 w-3.5 mr-1" /> Edit
                  </Button>
                )}
                {/* Overdue: issued and past due, so its items and amounts
                    stand — only the due date and note can change. */}
                {canEdit && invoice.status === 'overdue' && (
                  <Button size="sm" variant="outline" disabled={busy} onClick={openTerms}
                    title="Change the due date or note — items and amounts stay as issued">
                    <Pencil className="h-3.5 w-3.5 mr-1" /> Edit
                  </Button>
                )}
                {canEdit && invoice.status === 'draft' && (
                  <Button size="sm" disabled={busy}
                    onClick={() => doAction('Invoice issued', async () => {
                      // Issue with notify=false so the BE skips its
                      // text-only fallback; we follow up below with
                      // an image-based sendPhoto so the customer
                      // receives the rendered invoice instead of a
                      // plain text summary.
                      const issued = await invoicesApi.issue(invoice.id, false);
                      setInvoice(issued);
                      // Give the dialog one paint cycle to swap in
                      // the new status + re-render the print template
                      // before capturePrintImage walks the DOM.
                      await new Promise(r => setTimeout(r, 120));
                      try {
                        const imageDataUrl = await capturePrintImage();
                        await invoicesApi.sendTelegram(invoice.id, imageDataUrl ?? undefined);
                      } catch {
                        // Soft-fail — the issue itself succeeded; a
                        // delivery hiccup is logged on the BE and the
                        // operator can retry from Send → Telegram.
                      }
                    })}
                  >
                    <Send className="h-3.5 w-3.5 mr-1" /> Issue
                  </Button>
                )}
                {canEdit && invoice.status !== 'void' && invoice.status !== 'draft' && (
                  <Button size="sm" variant="outline" disabled={busy}
                    className="text-red-600 border-red-200 hover:bg-red-50"
                    onClick={async () => {
                      if (!(await confirm({
                        title: 'Void this invoice?',
                        message: `${invoice.invoiceNo} stays on file but no longer counts toward receivables or reports. This can't be undone.`,
                        confirmLabel: 'Void',
                        variant: 'destructive',
                      }))) return;
                      void doAction('Invoice voided',
                        () => invoicesApi.voidInvoice(invoice.id).then(setInvoice));
                    }}
                  >
                    <Ban className="h-3.5 w-3.5 mr-1" /> Void
                  </Button>
                )}
                {/* v-invoice-detail-close-inline — X is inline as the
                    LAST item in the action row, so on any screen size
                    it stays visually attached to the button group at
                    the top-right and never collides with the other
                    actions (which is what happened on narrow mobile
                    with Radix's absolute-positioned X). */}
                {/* v-dialog-close-frameless — a bare X, no frame, matching
                    ui/dialog.tsx. This used to be variant="outline", which
                    boxed it like the Print/Send/Void buttons beside it: the
                    app then had a RECTANGLE X here and a CIRCLE X on every
                    shared dialog, two framings of the same control. Keeps
                    h-8 w-8 so the 32 px touch target survives the loss of
                    Button's padding. */}
                <button
                  type="button"
                  onClick={onClose}
                  title="Close"
                  aria-label="Close"
                  className="shrink-0 inline-flex h-8 w-8 items-center justify-center rounded-md opacity-70 transition hover:opacity-100 hover:bg-accent focus:ring-2 focus:ring-ring focus:outline-hidden"
                >
                  <XIcon className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        </DialogHeader>

        {loading || !invoice ? (
          <TableRowsSkeleton rows={6} columns={4} />
        ) : (
          <>
            {/* Two-column header row: meta info on the left, big AR
                callout on the right. The callout sits in the area
                under the action buttons so HR sees the outstanding
                figure at a glance the moment they open the dialog
                — colour-coded by sign so red = customer owes,
                amber = refund pending, emerald = balanced. */}
            <div className="flex items-start justify-between gap-6">
              <div className="grid grid-cols-[140px_1fr] gap-x-4 gap-y-1 text-sm flex-1 min-w-0">
              <div className="text-gray-500">Customer</div>
              <div>
                {invoice.customerId
                  ? (customer?.name ?? <span className="text-gray-400">(unknown)</span>)
                  : <span className="text-gray-400">Walk-in</span>}
              </div>
              <div className="text-gray-500">Due date</div>
              <div>{invoice.dueDate ? formatDate(invoice.dueDate) : '—'}</div>
              <div className="text-gray-500">Currency</div>
              <div>{invoice.currency}</div>
              {settings.showTax && (
                <>
                  <div className="text-gray-500">Taxation</div>
                  <div>
                    {invoice.taxType && TAX_TYPE_BY_KEY[invoice.taxType]
                      ? `${TAX_TYPE_BY_KEY[invoice.taxType].label} (${TAX_TYPE_BY_KEY[invoice.taxType].rate}%)`
                      : <span className="text-gray-400 italic">None</span>}
                  </div>
                </>
              )}
              {invoice.parentInvoiceId && (
                <>
                  <div className="text-gray-500">Adjusts invoice</div>
                  <div className="tabular-nums text-sm">
                    {parentInvoice
                      ? parentInvoice.invoiceNo
                      : <span className="text-gray-400 text-xs italic">loading…</span>}
                  </div>
                </>
              )}
              {/* v-recurring-items — an invoice a repeating line billed:
                  where it came from, the period it bills, and whether
                  it reached the customer's Telegram. */}
              {(() => {
                const origin = recurring?.origin ?? invoice.recurringOrigin ?? null;
                if (!origin) return null;
                const sourceNo = recurring?.origin?.sourceInvoiceNo ?? null;
                return (
                  <>
                    <div className="text-gray-500">{t('invoice.recurring.billed_from', 'Billed from')}</div>
                    <div className="tabular-nums flex items-center gap-1.5">
                      <Repeat className="h-3.5 w-3.5 text-gray-400" />
                      {sourceNo && onOpenInvoice ? (
                        <button
                          type="button"
                          className="text-blue-600 hover:underline"
                          onClick={() => onOpenInvoice(origin.sourceInvoiceId)}
                        >
                          {sourceNo}
                        </button>
                      ) : (sourceNo ?? '—')}
                    </div>
                    <div className="text-gray-500">{t('invoice.recurring.period', 'Period')}</div>
                    <div className="tabular-nums">
                      {formatDate(origin.billingPeriodStart)} – {formatDate(origin.billingPeriodEnd)}
                    </div>
                  </>
                );
              })()}
              {recurring?.delivery && (() => {
                const d = recurring.delivery;
                return (
                  <>
                    <div className="text-gray-500">{t('invoice.recurring.telegram', 'Telegram')}</div>
                    <div className="flex items-center gap-2 min-w-0">
                      <Badge variant="outline" className={statusBadgeClass(d.status)}>
                        {t(`invoice.recurring.delivery.${d.status}`, DELIVERY_STATUS_LABEL[d.status])}
                      </Badge>
                      {d.status !== 'SENT' && d.lastError && (
                        <span className="text-xs text-gray-500 truncate" title={d.lastError}>{d.lastError}</span>
                      )}
                      {canEdit && d.status !== 'SENT' && invoice.status !== 'void' && (
                        <Button
                          size="icon" variant="ghost"
                          className="h-7 w-7 shrink-0 text-sky-600 hover:text-sky-700 print:hidden"
                          disabled={busy}
                          onClick={() => void resendRecurring()}
                          title={t('invoice.recurring.send_again', 'Send again')}
                          aria-label={t('invoice.recurring.send_again', 'Send again')}
                        >
                          <Send className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </>
                );
              })()}
              </div>
              {/* AR callout — top-right corner under the action buttons.
                  mr-8 reserves the same gutter the action-button row
                  uses so the callout's right edge lines up with the
                  buttons and stays clear of the dialog's built-in X
                  (top:1rem right:1rem inside DialogContent).
                  Sign-coloured: red = customer owes, amber = refund
                  pending. Hidden entirely when AR is zero — a
                  balanced invoice already carries the PAID stamp,
                  and rendering "$0.00" behind the stamp was visually
                  noisy + made the number look like the invoice total. */}
              {Math.abs(arInv) >= arEps && (
                <div className="text-right shrink-0 mr-10 print:hidden">
                  <div className="text-[11px] uppercase tracking-wide text-gray-500">AR ({invoice.currency})</div>
                  <div className={`text-3xl font-bold mt-1 tabular-nums ${
                    arInv > 0 ? 'text-rose-700' : 'text-amber-700'
                  }`}>
                    {fmtMoney(arInv, invoice.currency)}
                  </div>
                </div>
              )}
            </div>

            {/* Line items — Specification as its own column; Qty and UOM
                share one ("1 m"), as on the printed invoice. */}
            <div className="border rounded-md overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Item Name</TableHead>
                    <TableHead>Specification</TableHead>
                    <TableHead className="text-right w-[100px]">Qty</TableHead>
                    <TableHead className="text-right">Unit price</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {itemsPagination.paginatedItems.map(it => (
                    <TableRow key={it.id}>
                      <TableCell className="text-sm">
                        {it.name}
                      </TableCell>
                      <TableCell className="text-sm text-gray-600">{it.description || '—'}</TableCell>
                      <TableCell className="text-right text-sm whitespace-nowrap">
                        {it.quantity}{it.unit ? <span className="text-gray-600"> {it.unit}</span> : null}
                      </TableCell>
                      <TableCell className="text-right text-sm">{fmtMoney(it.unitPrice, invoice.currency)}</TableCell>
                      <TableCell className="text-right text-sm tabular-nums">{fmtMoney(it.lineTotal, invoice.currency)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {invoice.items.length > 0 && (
                <Pagination
                  currentPage={itemsPagination.currentPage}
                  totalPages={itemsPagination.totalPages}
                  onPageChange={itemsPagination.goToPage}
                  startIndex={itemsPagination.startIndex}
                  endIndex={itemsPagination.endIndex}
                  totalItems={itemsPagination.totalItems}
                />
              )}
            </div>

            {/* v-recurring-invoice — the invoice repeats as a whole: ONE card,
                as on mobile. How often, where it stands, the next run, the
                end, how many billed, and what the next invoice's items will
                read — the server's, never worked out here. Before it has
                schedules (a draft: they start when it is issued) its own
                lines say how it will repeat. Pause / Resume / Cancel act on
                the whole invoice, for those who may update. */}
            {(() => {
              const schedules = recurring?.schedules ?? [];
              const recSummary = summarizeSchedules(schedules);
              const lineRec = canRepeatKind(invoice.kind) && !invoice.recurringOrigin
                ? recurringOf(invoice.items) : null;
              const recFrequency = recSummary?.frequency ?? lineRec?.frequency ?? null;
              if (!recFrequency) return null;
              const recEnds = recSummary ? recSummary.endDate : (lineRec?.endDate || null);
              const recMeta = [
                // Only while it bills: a paused schedule's next date is not
                // going to happen (resume picks up from today).
                recSummary?.status === 'ACTIVE' && recSummary.nextRunDate
                  ? t('invoice.recurring.next', 'Next {date}').replace('{date}', formatDate(recSummary.nextRunDate))
                  : '',
                recEnds ? t('invoice.recurring.until_date', 'Until {date}').replace('{date}', formatDate(recEnds)) : '',
                recSummary && recSummary.billedCount > 0
                  ? t('invoice.recurring.billed', 'Billed {n}').replace('{n}', String(recSummary.billedCount))
                  : '',
              ].filter(Boolean).join(' · ');
              const nextTitles = schedules.map(s => s.nextTitle).filter((x): x is string => !!x);
              const can = (a: 'pause' | 'resume' | 'cancel') => schedulesFor(a, schedules).length > 0;
              return (
                <div className="border rounded-md print:hidden">
                  <div className="flex items-center gap-3 px-3 py-2 text-sm">
                    <Repeat className="h-4 w-4 shrink-0 text-gray-500" />
                    <div className="flex-1 min-w-0">
                      <div className="font-medium">
                        {t('invoice.recurring.switch', 'Recurring')}
                        <span className="text-gray-500 font-normal"> · {freqLabel(t, recFrequency)}</span>
                      </div>
                      {recMeta && <div className="text-[11px] text-gray-500 truncate">{recMeta}</div>}
                    </div>
                    {recSummary && (
                      <Badge variant="outline" className={`shrink-0 ${SCHEDULE_STATUS_CLASS[recSummary.status]}`}>
                        {t(`invoice.recurring.status.${recSummary.status}`, SCHEDULE_STATUS_LABEL[recSummary.status])}
                      </Badge>
                    )}
                    {canEdit && recSummary && (
                      <div className="flex items-center justify-end gap-0.5 shrink-0">
                        {can('pause') && (
                          <Button
                            size="icon" variant="ghost"
                            className="h-7 w-7 text-amber-600 hover:text-amber-700"
                            disabled={busy}
                            onClick={() => void doSchedules('pause')}
                            title={t('invoice.recurring.pause', 'Pause')}
                            aria-label={t('invoice.recurring.pause', 'Pause')}
                          >
                            <Pause className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {can('resume') && (
                          <Button
                            size="icon" variant="ghost"
                            className="h-7 w-7 text-emerald-600 hover:text-emerald-700"
                            disabled={busy}
                            onClick={() => void doSchedules('resume')}
                            title={t('invoice.recurring.resume', 'Resume')}
                            aria-label={t('invoice.recurring.resume', 'Resume')}
                          >
                            <Play className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {can('cancel') && (
                          <Button
                            size="icon" variant="ghost"
                            className="h-7 w-7 text-red-600 hover:text-red-700"
                            disabled={busy}
                            onClick={() => void doSchedules('cancel')}
                            title={t('invoice.recurring.cancel_all_confirm', 'Cancel recurring')}
                            aria-label={t('invoice.recurring.cancel_all_confirm', 'Cancel recurring')}
                          >
                            <CircleStop className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                  {recSummary?.lastError && (
                    <div className="px-3 pb-2 -mt-1 text-[11px] text-red-600 truncate" title={recSummary.lastError}>
                      {recSummary.lastError}
                    </div>
                  )}
                  {nextTitles.length > 0 && (
                    <div className="border-t px-3 py-2 space-y-0.5">
                      {nextTitles.map((title, i) => (
                        <div key={i} className="text-sm text-gray-700 truncate" title={title}>{title}</div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Notes stays fixed-left; the right column carries the
                Terms & Conditions card (when on) + the summary. So:
                  - Notes ON  → 2-col (left = Notes, right = T&C + Summary)
                  - Notes ON, T&C OFF → still 2-col (Summary shifts up
                    into T&C's slot per operator's expectation).
                  - Notes OFF → 1-col (nothing on the left; T&C + Summary
                    stack in the center). */}
            <div className={`grid gap-3 ${
              settings.showNotes ? 'grid-cols-2' : 'grid-cols-1'
            }`}>
              {settings.showNotes && (
              <div className="bg-slate-50 rounded-md p-3 text-sm">
                <div className="text-xs text-gray-500 mb-1">Notes</div>
                {invoice.notes ? (
                  <LinkifiedText text={invoice.notes} className="whitespace-pre-wrap block" />
                ) : (
                  <div className="text-gray-400 italic text-xs">No notes recorded for this invoice.</div>
                )}
              </div>
              )}
              <div className="space-y-3">
                {settings.showTerms && (
                <div className="bg-slate-50 rounded-md p-3 text-sm">
                  <div className="text-xs text-gray-500 mb-1">Terms &amp; conditions</div>
                  {invoice.terms ? (
                    <div className="whitespace-pre-wrap">{invoice.terms}</div>
                  ) : (
                    <div className="text-gray-400 italic text-xs">No terms recorded for this invoice.</div>
                  )}
                </div>
                )}
                {/* Net-balance summary using the full ledger formula:
                    total + ΣDN − ΣCN − payments. Void children are
                    excluded server-side. When no adjustments exist
                    the DN/CN lines fold away so the summary stays
                    compact for the common single-document case. */}
                {(() => {
                  // v-primary-currency — every figure here is in the
                  // invoice's own currency (ledger, above). Total and AR
                  // are repeated in the company's OTHER currency (the
                  // secondary for a primary-currency invoice, the
                  // primary for a secondary one), at the invoice's rate.
                  // So "AR (USD)" appears only when dollars are the
                  // company's primary or secondary; a riel-only company
                  // never sees a dollar line.
                  const { sumDn, sumCn } = ledger;
                  const cur = invoice.currency || 'USD';
                  const rate = invoice.exchangeRate || 0;
                  const otherCur = otherCompanyCurrency(cur, currencySettings);
                  const totalOther = otherCur ? convertAmount(ledger.total, cur, otherCur, rate) : null;
                  const arOther = otherCur ? convertAmount(arInv, cur, otherCur, rate) : null;
                  return (
                  <div className="bg-slate-50 rounded-md p-3 space-y-1 text-sm">
                    <div className="flex justify-end gap-6"><span className="text-gray-600">Subtotal</span><span className="tabular-nums w-32 text-right">{fmtMoney(invoice.subtotal, invoice.currency)}</span></div>
                    {settings.showTax && (
                    <div className="flex justify-end gap-6"><span className="text-gray-600">Tax</span><span className="tabular-nums w-32 text-right">{fmtMoney(invoice.taxAmount, invoice.currency)}</span></div>
                    )}
                    {settings.showDiscount && (
                    <div className="flex justify-end gap-6">
                      <span className="text-gray-600">
                        Discount
                        {invoice.discountType === 'percent' && (
                          <span className="text-[10px] text-gray-400 ml-1">@ {invoice.discountValue}%</span>
                        )}
                      </span>
                      <span className="tabular-nums w-32 text-right">− {fmtMoney(invoice.discountAmount, invoice.currency)}</span>
                    </div>
                    )}
                    <div className="flex justify-end gap-6 font-semibold border-t pt-1 mt-1"><span>Total {cur}</span><span className="tabular-nums w-32 text-right">{fmtMoney(ledger.total, cur)}</span></div>
                    {/* The same total in the company's other currency,
                        at the invoice's rate. */}
                    {otherCur && totalOther != null && (
                      <div className="flex justify-end gap-6 text-gray-700"><span>Total {otherCur} <span className="text-[10px] text-gray-400">@ {Number(rate).toLocaleString('en-US', { maximumFractionDigits: 4 })}</span></span><span className="tabular-nums w-32 text-right">{fmtMoney(totalOther, otherCur)}</span></div>
                    )}
                    {sumDn > 0 && (
                      <div className="flex justify-end gap-6 text-amber-700"><span>Debit notes</span><span className="tabular-nums w-32 text-right">{fmtMoney(sumDn, invoice.currency)}</span></div>
                    )}
                    {sumCn > 0 && (
                      <div className="flex justify-end gap-6 text-emerald-700"><span>Credit notes</span><span className="tabular-nums w-32 text-right">− {fmtMoney(sumCn, invoice.currency)}</span></div>
                    )}
                    <div className="flex justify-end gap-6 font-semibold border-t pt-1 mt-1">
                      <TooltipProvider>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="inline-flex items-center gap-1 cursor-help">
                              AR ({cur})
                              <Info className="h-3 w-3 text-gray-400" />
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>What the customer still owes — Total minus every payment. Payments in another currency count at this invoice's exchange rate.</TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                      <span className={`tabular-nums w-32 text-right ${arInv >= arEps ? 'text-red-700' : ''}`}>{fmtMoney(arInv, cur)}</span>
                    </div>
                    {otherCur && arOther != null && (
                      <div className="flex justify-end gap-6 text-gray-700">
                        <span>AR ({otherCur}) <span className="text-[10px] text-gray-400">@ {Number(rate).toLocaleString('en-US', { maximumFractionDigits: 4 })}</span></span>
                        <span className={`tabular-nums w-32 text-right ${arOther >= moneyEpsilon(otherCur) ? 'text-red-700' : ''}`}>{fmtMoney(arOther, otherCur)}</span>
                      </div>
                    )}
                  </div>
                  );
                })()}
              </div>
            </div>

            {/* Adjustments panel — Credit / Debit Notes attached to
                this invoice. Shown only on root invoices (CN/DN
                themselves have no children). Void rows render with a
                muted strikethrough so the audit trail stays visible
                without inflating the net-balance math. */}
            {!invoice.parentInvoiceId && (invoice.adjustments ?? []).length > 0 && (
              <div className="space-y-2">
                <Label className="text-xs font-semibold">Credit / Debit Notes</Label>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Document</TableHead>
                      <TableHead className="w-[120px]">Type</TableHead>
                      <TableHead className="w-[120px]">Issue Date</TableHead>
                      <TableHead className="w-[100px]">Status</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(invoice.adjustments ?? []).map(a => {
                      const isVoid = a.status === 'void';
                      const sign = a.kind === 'credit_note' ? '−' : '+';
                      return (
                        <TableRow key={a.id} className={isVoid ? 'text-gray-400' : ''}>
                          <TableCell className={`tabular-nums text-sm ${isVoid ? 'line-through' : ''}`}>{a.invoiceNo}</TableCell>
                          <TableCell>
                            <Badge variant="outline" className={KIND_BADGE_CLASS[a.kind]}>
                              {KIND_LABEL[a.kind]}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-sm text-gray-600">{formatDate(a.issueDate)}</TableCell>
                          <TableCell>
                            <Badge variant="outline" className={`capitalize ${STATUS_BADGE_CLASS(a.status)}`}>
                              {a.status}
                            </Badge>
                          </TableCell>
                          <TableCell className={`text-right text-sm tabular-nums ${isVoid ? 'line-through' : ''} ${
                            !isVoid && a.kind === 'credit_note' ? 'text-emerald-700' : !isVoid && a.kind === 'debit_note' ? 'text-amber-700' : ''
                          }`}>
                            {sign} {fmtMoney(a.total, invoice.currency)}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}

            {/* Payments panel */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold">Payments</Label>
                {/* Allow recording another payment whenever anything is
                    still owed (AR in the invoice's currency) — even if
                    the server-side status flipped to "paid" via the
                    legacy currency-blind sum (a KHR payment counted at
                    face value against a USD invoice). Drafts and voids
                    stay locked since there's nothing to settle against. */}
                {canCreate('invoice') && invoice.status !== 'draft' && invoice.status !== 'void' && arInv >= arEps && (
                  <div className="flex items-center gap-2 print:hidden">
                    {/* The old "Payment Link" button opened an on-screen
                        dialog with the QR + URL — but the ops team wants
                        the link delivered TO THE CUSTOMER via Telegram or
                        email as part of the invoice send, not viewed on
                        the merchant's own screen. The link is still
                        auto-minted on issue in the backend and stitched
                        into outgoing Telegram / mail bodies (see the
                        send handlers), so no manual step is needed. */}
                    <Button size="sm" variant="outline" onClick={() => setPayDialogOpen(true)} className="text-blue-600 hover:text-blue-700">
                      <Plus className="h-3 w-3 mr-1" /> Record payment
                    </Button>
                  </div>
                )}
              </div>
              {payments.length === 0 ? (
                <p className="text-xs text-gray-500">No payments recorded.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead className="w-[140px]">Document</TableHead>
                      <TableHead className="w-[100px]">Type</TableHead>
                      <TableHead>Method</TableHead>
                      <TableHead>Reference</TableHead>
                      <TableHead className="w-[80px]">Currency</TableHead>
                      <TableHead className="text-right w-[120px]">Amount</TableHead>
                      <TableHead className="w-[60px]" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {paymentsPagination.paginatedItems.map(p => {
                      // Label + sign depend on the document the payment
                      // was recorded against, not on the dialog's
                      // current view — so a unified payments table on
                      // a root invoice can label each row correctly:
                      //   Credit Note   → "Refund"   (− outflow)
                      //   Debit Note    → "Received" (+ inflow)
                      //   Invoice/root  → "+ Credit" / "− Debit" per direction
                      const isCnSrc = p.documentKind === 'credit_note';
                      const isDnSrc = p.documentKind === 'debit_note';
                      const isDebit = p.direction === 'debit';
                      const isOutflow = isCnSrc || (!isDnSrc && isDebit);
                      const typeLabel = isCnSrc ? 'Refund'
                        : isDnSrc ? 'Received'
                        : (isDebit ? '− Debit' : '+ Credit');
                      const chipClass = isOutflow
                        ? 'border-red-300 text-red-700 bg-red-50'
                        : 'border-emerald-300 text-emerald-700 bg-emerald-50';
                      return (
                      <TableRow key={p.id}>
                        <TableCell className="text-sm">{formatDate(p.paymentDate)}</TableCell>
                        <TableCell className="text-xs tabular-nums text-gray-600">{p.documentNo}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={chipClass}>
                            {typeLabel}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm capitalize">
                          {p.method === 'khqr' ? 'KHQR' : p.method}
                        </TableCell>
                        <TableCell className="text-sm text-gray-600">{p.referenceNo ?? '—'}</TableCell>
                        {/* Currency badge + single Amount cell — the row
                         *  carries its own captured currency, and the
                         *  Amount renders in that currency (USD 2dp, KHR
                         *  0dp via fmtMoney). Sign / color match the
                         *  outflow logic above. */}
                        <TableCell>
                          <Badge variant="outline" className="tabular-nums text-[10px]">{p.currency}</Badge>
                        </TableCell>
                        <TableCell className={`text-right text-sm tabular-nums ${isOutflow ? 'text-red-700' : ''}`}>
                          {isOutflow ? '− ' : ''}{fmtMoney(p.amount, p.currency)}
                          {paymentRateText(p.exchangeRate) && (
                            <div className="text-[10px] text-gray-400 font-normal">{paymentRateText(p.exchangeRate)}</div>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex items-center gap-0.5">
                            {/* Customer-receipt preview. Opens the card-
                                style template the operator can print
                                or share. Hidden in print so the live
                                receipt itself doesn't carry the
                                action button. */}
                            <Button
                              size="sm" variant="ghost"
                              className="h-7 w-7 p-0 text-blue-600 hover:bg-blue-50 print:hidden"
                              onClick={() => setReceiptForPayment(p)}
                              title="View / print receipt"
                            >
                              <Receipt className="h-3 w-3" />
                            </Button>
                            {canDelete('invoice') && (
                              <Button
                                size="sm" variant="ghost"
                                className="h-7 w-7 p-0 text-red-600 hover:bg-red-50 print:hidden"
                                onClick={async () => {
                                  // Removing a payment changes the balance — never on one click.
                                  if (!(await confirm({
                                    title: 'Delete this payment?',
                                    message: `${fmtMoney(p.amount, p.currency)}${p.paymentDate ? ` on ${formatDate(p.paymentDate)}` : ''} is taken off this invoice and the balance goes back up by that amount. This can't be undone.`,
                                    confirmLabel: 'Delete',
                                    variant: 'destructive',
                                  }))) return;
                                  void doAction('Payment removed', () => paymentsApi.remove(p.id));
                                }}
                                disabled={busy}
                                title="Delete payment"
                              >
                                <Trash2 className="h-3 w-3" />
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
              {payments.length > 0 && (
                <Pagination
                  currentPage={paymentsPagination.currentPage}
                  totalPages={paymentsPagination.totalPages}
                  onPageChange={paymentsPagination.goToPage}
                  startIndex={paymentsPagination.startIndex}
                  endIndex={paymentsPagination.endIndex}
                  totalItems={paymentsPagination.totalItems}
                />
              )}
            </div>

            <div className="border-t pt-3 print:hidden">
              <AttachmentsPanel docType="invoice" docId={invoice.id}
                                readOnly={invoice.status === 'void' || !canEdit} />
            </div>

            {/* v-dialog-close-x-only — the footer that lived here held a
                single "Close" button, which duplicated the inline X this
                dialog already renders as the last item of the action row
                (see v-invoice-detail-close-inline above). Removed whole,
                not just the button: an empty DialogFooter still occupies a
                grid row and would leave a stray gap under Attachments. It
                was print:hidden, so the print layout below never rendered
                it — nothing here is load-bearing for printing. */}

            {/* Print-only Cambodian Tax Invoice (bilingual print layout).
             *  Screen renders the editable dashboard above; window.print()
             *  swaps to the body-level portal below via @media print:
             *  display:none on everything else lets a long invoice flow
             *  top-to-bottom and paginate naturally across sheets.
             *
             *  One layout on any sheet: the template is always laid out
             *  210mm wide and scaled to the paper, so an A5 invoice is
             *  the A4 one shrunk — same lines, same columns — not the
             *  markup squeezed into 148mm. Chrome honours @page size
             *  (the template's paper) and the container query zooms
             *  the column to fit an A5 page. Safari / iOS ignore @page
             *  size and print on the paper picked in the print sheet;
             *  a page narrower than the column is laid out wider and
             *  shrunk to fit, so A5 comes out the same there too. 650px
             *  sits between the A5 (≈525–560px) and A4 / Letter
             *  (≈745–816px) page widths both engines lay out at.
             *  Text prints 30% larger, see largerText().
             *  Mobile mirrors this: hrs-pro-appl src/lib/print.web.ts. */}
            <style>{`
              @media print {
                /* height / overflow: the open dialog locks scrolling
                   with a viewport-tall overflow:hidden body, which
                   cut a long invoice off after the first sheet. */
                html, body { background: white !important; height: auto !important; overflow: visible !important; }
                body { container-type: inline-size; }
                body > *:not(.print-tax-invoice) { display: none !important; }
                body > .print-tax-invoice {
                  /* At least one page tall, with the thank-you band
                     pinned to its foot below. A short invoice used to
                     leave the band floating mid-page above a third of
                     a page of white.
                     min-height, not height: a long invoice still grows
                     and paginates, and the band lands at the bottom of
                     the last sheet. border-box so the 14mm padding
                     counts inside it. 296mm, not 297: Safari rounds
                     the page down a fraction of a pixel, and a full
                     297mm pushed a second, empty sheet.
                     A block, not a flex column with the band pushed
                     down by margin-top:auto: Safari paginates a flex
                     column wrongly — the template's grids (the header,
                     the VAT TIN row) were drawn a third of a page too
                     low and a blank sheet was added. */
                  display: block !important;
                  width: 210mm !important;
                  min-height: 296mm !important;
                  box-sizing: border-box !important;
                  position: relative !important;
                  padding: 14mm !important;
                  color: black !important;
                  /* Print every background we asked for. Browsers drop
                     background colours on print by default to save ink,
                     which silently flattened the tinted thank-you band
                     to white on paper while the same markup rendered
                     correctly on screen and in the forwarded image. The
                     property inherits, so the band and anything else
                     with a fill inside the template is covered. */
                  -webkit-print-color-adjust: exact !important;
                  print-color-adjust: exact !important;
                  /* Khmer body uses Battambang; titles get Moul (a
                   *  Khmer display face) via .kh-title below. Latin
                   *  text falls through to the system stack. */
                  font-family: 'Battambang', 'Noto Sans Khmer', system-ui, sans-serif !important;
                }
                /* Room under the content for the band, which sits in
                   the bottom padding: on a long invoice it follows the
                   last line instead of covering it. The 14mm margin
                   plus the band; one that wraps to two lines reaches
                   only into the signatures' bottom margin. */
                body > .print-tax-invoice:has(> .thank-you-band) { padding-bottom: 28mm !important; }
                body > .print-tax-invoice > .thank-you-band {
                  position: absolute !important;
                  left: 14mm; right: 14mm; bottom: 14mm;
                  margin: 0 !important;
                }
                ${largerText('body > .print-tax-invoice')}
                @container (max-width: 650px) {
                  body > .print-tax-invoice { zoom: ${148 / 210}; }
                }
                .print-tax-invoice .kh-title {
                  font-family: 'Khmer OS Muol Light', 'Moul', 'Battambang', 'Noto Sans Khmer', serif !important;
                  font-weight: 400 !important;
                  letter-spacing: 0.5px;
                }
                @page { margin: 0; size: ${printPaper ?? templatePaper}; }
              }
            `}</style>
            <PrintTaxInvoice invoice={invoice} customer={customer} company={companyInfo} paid={isPaid} received={ledger.received} balance={arInv} currencySettings={currencySettings} template={invoiceTemplate} skuById={skuById} imageById={imageById} paper={printPaper ?? templatePaper} />
          </>
        )}

        {payDialogOpen && invoice && (
          <RecordPaymentDialog
            invoice={invoice}
            onClose={() => setPayDialogOpen(false)}
            onSaved={async () => {
              setPayDialogOpen(false);
              await load();
              onChanged();
            }}
          />
        )}

        {/* PaymentLinkDialog removed — the auto-minted link is now
            delivered via Telegram / mail invoice sends instead of
            through a merchant-side popup. */}

        {mailDialogOpen && invoice && (
          <MailInvoiceDialog
            invoice={invoice}
            customer={customer}
            company={companyInfo}
            paymentLinkUrl={paymentLink?.checkoutUrl ?? null}
            onClose={() => setMailDialogOpen(false)}
          />
        )}

        {receiptForPayment && invoice && (
          <PaymentReceiptDialog
            payment={receiptForPayment}
            invoice={invoice}
            customer={customer}
            company={companyInfo}
            onClose={() => setReceiptForPayment(null)}
          />
        )}

        {/* Overdue edit — due date + note only. */}
        {termsOpen && invoice && (
          <Dialog open onOpenChange={o => { if (!o) setTermsOpen(false); }}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Due date &amp; note — {invoice.invoiceNo}</DialogTitle>
                <DialogDescription>
                  This invoice is overdue, so its items and amounts stay as issued.
                  You can move the due date or update the note.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label>Due date</Label>
                  <DateInput value={termsDue || null}
                    min={invoice.issueDate ?? undefined}
                    onChange={v => setTermsDue(v ?? '')} clearable />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="terms-note">Note</Label>
                  <Textarea id="terms-note" rows={3} value={termsNote}
                    placeholder="e.g. Customer agreed to pay by the 30th"
                    maxLength={LEN.longText}
                    onChange={e => setTermsNote(e.target.value)} />
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setTermsOpen(false)} disabled={busy}>Cancel</Button>
                <Button disabled={busy} onClick={async () => {
                  // Own try/catch rather than doAction: the dialog must
                  // stay open (with what was typed) when the save fails.
                  if (!dueNotBeforeIssue(invoice.issueDate, termsDue)) {
                    toast.error("Due date can't be before the issue date");
                    return;
                  }
                  setBusy(true);
                  try {
                    await invoicesApi.updateTerms(invoice.id, {
                      dueDate: termsDue || null,
                      notes: termsNote.trim() || null,
                    });
                    toast.success('Due date & note saved');
                    setTermsOpen(false);
                    await load();
                    onChanged();
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : 'Failed to save');
                  } finally {
                    setBusy(false);
                  }
                }}>Save</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </DialogContent>
      {forwardShare.dialog}
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Cambodian Tax Invoice print template (bilingual print layout)              */
/* -------------------------------------------------------------------------- */

/** Text prints 1.69x the template's own size — 30% larger, then 30%
 *  more (the forwarded image keeps the template's). Only the text:
 *  widths, spacing and margins stay — zooming the whole template
 *  squeezed the columns and pushed the signatures onto a second sheet.
 *  The template sets its sizes inline in px, so each one it uses is
 *  restated here; the PAID stamp keeps its own, and the VAT TIN digits
 *  stay at 1.3x so the fixed boxes still hold them and the row still
 *  fits beside its label.
 *
 *  Each info column becomes a label | value grid whose labels are as
 *  wide as its widest one: fixed label widths, scaled up, squeezed the
 *  customer column until a phone number ran into the date label. The
 *  customer column takes what the invoice-number column leaves.
 *
 *  To keep a short invoice on one sheet the signing space shrinks from
 *  110px to 70px, its bottom margin left to the band's reserve.
 *  Padding, not margin, and unbroken, so a signature row pushed onto
 *  the next sheet keeps the space to sign above its lines. Mobile has
 *  the same rules (hrs-pro-appl lib/print.web.ts). */
const PRINT_TEXT_SCALE = 1.69;
const TIN_TEXT_SCALE = 1.3;
/** The logo, sized against the sheet the way the template preview shows
 *  it: the preview's page is 459px across inside its padding, the
 *  printed one 688px, so a logo of N px there prints N × 1.5 — which
 *  also keeps it in step with the larger text. */
const PRINT_LOGO_SCALE = 1.5;
const scaled = (px: number) => `${+(px * PRINT_TEXT_SCALE).toFixed(1)}px`;
const largerText = (root: string) => [
  // --book-text-scale: the Book layout's company name grows by it, the same
  // 1.69x as the listed sizes, whatever its px (24 is not in the list).
  `${root} { font-size: ${scaled(12)} !important; --logo-scale: ${PRINT_LOGO_SCALE}; --book-text-scale: ${PRINT_TEXT_SCALE}; }`,
  ...[9, 10, 11, 12, 14, 15, 18, 20].map(px =>
    `${root} [style*="font-size: ${px}px"] { font-size: ${scaled(px)} !important; }`),
  ...[12, 15].map(px => `${root} [style*="line-height: ${px}px"] { line-height: ${scaled(px)} !important; }`),
  `${root} [style*="tabular-nums"][style*="height: 18px"] { font-size: ${+(11 * TIN_TEXT_SCALE).toFixed(1)}px !important; }`,
  `${root} .info-grid { grid-template-columns: minmax(0, 1fr) auto !important; }`,
  `${root} .info-grid > div:not([style*="grid-column"]) { display: grid !important; grid-template-columns: auto auto 1fr; gap: 6px 8px !important; align-content: start; }`,
  `${root} .info-grid > div:not([style*="grid-column"]) > div { display: contents !important; }`,
  `${root} .info-grid [style*="min-width"] { min-width: 0 !important; }`,
  `${root} .signature-row { margin: 0 !important; padding-top: 70px; break-inside: avoid; }`,
].join('\n');

/**
 * Rubber-stamp PAID overlay. Used in both the on-screen invoice
 * detail popup AND the print template — same look, different
 * positioning controlled by the parent's relative container.
 * Renders only when {@code show} is true; an em-pty stamp wastes
 * tree depth. Pure presentation, no hooks.
 *
 * <p>Style choices: double red border + bold serif uppercase +
 * slight rotation mimic a real rubber stamp without needing an
 * SVG asset. {@code pointer-events-none} so it never blocks clicks
 * underneath; {@code select-none} keeps it out of accidental
 * highlight + copy.</p>
 */
function PaidStamp({ show, variant = 'popup' }: { show: boolean; variant?: 'popup' | 'print' }) {
  if (!show) return null;
  // Two anchor positions for the same stamp:
  //   • popup  — top-right of DialogContent, next to the action row.
  //   • print  — lower on the page, over the Invoice N° / Issue
  //     Date / Payment Due Date meta block on the right column of
  //     the customer block, so the title and the body table stay
  //     unobstructed (user spec).
  const positioning: React.CSSProperties = variant === 'print'
    ? { top: '170px', right: '40px' }
    : { top: '40px', right: '60px' };
  return (
    <div
      aria-hidden="true"
      className="paid-stamp pointer-events-none select-none"
      style={{
        position: 'absolute',
        ...positioning,
        transform: 'rotate(-14deg)',
        transformOrigin: 'top right',
        border: '4px double #dc2626',
        borderRadius: '8px',
        padding: '6px 22px',
        color: '#dc2626',
        fontSize: '48px',
        fontWeight: 900,
        letterSpacing: '6px',
        textTransform: 'uppercase',
        fontFamily: '"Times New Roman", Georgia, serif',
        opacity: 0.85,
        lineHeight: 1,
        zIndex: 10,
        WebkitPrintColorAdjust: 'exact',
        printColorAdjust: 'exact',
      }}
    >
      PAID
    </div>
  );
}

/** Split a Cambodian VAT TIN into per-character boxes. Pattern is letter
 *  + 3 digits + "-" + 9 digits (e.g. L001-105018384) but we accept any
 *  string and just render each character — the regulator's only
 *  requirement is one cell per character, the dash included. */
function VatTinBoxes({ tin }: { tin: string }) {
  const chars = tin.trim().split('');
  // Layout switched from inline-flex + inline-block to flex with
  // explicit no-wrap, flex-shrink:0 + box-sizing:border-box on each
  // cell — under html2canvas the previous shape rendered every digit
  // on its own line because inline-block descendants inside an
  // inline-flex parent aren't measured consistently. The new shape
  // also renders identically in native print, so this isn't a
  // capture-only workaround.
  return (
    <span
      style={{
        // v-vat-tin-boxes-center-v2 — parent switched from inline-flex
        // to inline-block. Each child now uses inline-block +
        // vertical-align:middle, which every renderer aligns
        // predictably on the shared baseline; inline-flex kept the
        // on-screen centering intact but html2canvas measured child
        // heights inconsistently there.
        //
        // Whitespace character between children carries the gap so
        // the layout is CSS-free below; using a fixed marginRight on
        // each child instead of gap for maximum renderer coverage.
        display: 'inline-block',
        verticalAlign: 'middle',
        whiteSpace: 'nowrap',
      }}
    >
      {chars.map((c, i) => (
        <span
          key={i}
          style={{
            // v-vat-tin-boxes-center-v2 — earlier fix used inline-flex
            // with alignItems/justifyContent + lineHeight:1 for
            // centering. Reliable on-screen but html2canvas (used for
            // Telegram / Messenger forwards via capturePrintImage)
            // doesn't render flex-centered content consistently — the
            // captured digits landed at the box bottom, mismatched
            // with the dash beside them.
            //
            // Classic block-level centering technique instead:
            //   display: inline-block
            //   width  = box width
            //   height = line-height = box height
            //   text-align: center
            // Renderer-agnostic; the glyph sits on the mid-line in
            // native print, html2canvas, headless-Chromium PDF, and
            // Telegram photo capture alike.
            display: 'inline-block',
            width: '16px',
            height: '18px',
            fontSize: '11px',
            lineHeight: '18px',
            // Tabular numerals + Arial keep each digit + the letter on
            // the same advance width so the cells line up uniformly
            // under html2canvas (different fonts can fall back to
            // proportional metrics and break the grid).
            fontFamily: 'Arial, sans-serif',
            fontVariantNumeric: 'tabular-nums',
            textAlign: 'center',
            verticalAlign: 'middle',
            border: c === '-' ? 'none' : '1px solid #000',
            boxSizing: 'border-box',
            // 2 px right margin on every cell except the last gives
            // the same visual gap the previous flex `gap: 2px`
            // provided. Renders identically under html2canvas.
            marginRight: i < chars.length - 1 ? '2px' : 0,
          }}
        >
          {c}
        </span>
      ))}
    </span>
  );
}

/** Compact bilingual label cell — Khmer above, smaller English under.
 *  v-print-bilabel-shift-fix — html2canvas compresses line-height for
 *  Khmer complex glyphs (subscript stacks + coeng) so the English
 *  line crept up into the Khmer baseline in the captured PNG. Give
 *  each line an explicit block display + a floor line-height + a
 *  1px marginTop on the English row so the two never collide even
 *  when Khmer's rendered box shrinks below its expected metrics. */
function BiLabel({ kh, en, wrapEn = false }: { kh: string; en: string; wrapEn?: boolean }) {
  return (
    <div style={{ lineHeight: 1.35 }}>
      <div style={{
        fontSize: '11px', display: 'block', lineHeight: '15px',
        whiteSpace: 'nowrap',
      }}>{kh}</div>
      <div style={{
        // v-print-accent — falls back to the old grey outside the
        // print root, where the property is not defined.
        fontSize: '9px', color: 'var(--tpl-accent, #555)', display: 'block',
        lineHeight: '12px', marginTop: '1px', whiteSpace: wrapEn ? 'normal' : 'nowrap',
      }}>{en}</div>
    </div>
  );
}

export function PrintTaxInvoice({
  invoice, customer, company, paid, received, balance, currencySettings, template, skuById = {}, imageById = {}, title, partyLabel, paper,
}: {
  /** v-template-book — the paper picked for this print (the chooser's A4 /
   *  A5). The Book layout sizes itself to it; omitted → the template's. */
  paper?: 'A4' | 'A5';
  invoice: invoicesApi.Invoice;
  customer?: customersApi.Customer;
  company: settingsApi.CompanyInfo | null;
  /** When true, overlay the red rubber-stamp "PAID" on the print
   *  output. Driven by the parent's chain-aware AR == 0 check so
   *  the stamp on screen and on paper share the same trigger. */
  paid?: boolean;
  /** v-primary-currency — Deposit / Remain in the invoice's own
   *  currency, worked out by the caller from the payments (each
   *  converted at the invoice's rate). Omitted → the stored paidAmount /
   *  netBalance, converted the same way server-side since V434. */
  received?: number | null;
  balance?: number | null;
  /** Tenant currency settings — decides whether the secondary
   *  Grand Total row prints and what code / symbol it uses. */
  currencySettings?: { primaryCurrency: string; secondaryCurrency: string | null } | null;
  /** Tenant's active default invoice template. Null when the tenant
   *  hasn't promoted a custom template — we then use the built-in
   *  config so the print output stays identical to the pre-template
   *  behaviour. */
  template?: InvoiceTemplate | null;
  /** Item code (SKU) by stock item id, printed ahead of each line's
   *  name. The lines carry only the id; a line without one, or a
   *  free-text line, prints its name alone. */
  skuById?: Record<string, string>;
  /** Item picture (inline image) by stock item id — the first pictured
   *  line prints it under its name when the template's `columns.image`
   *  is on (evidence photo). */
  imageById?: Record<string, string>;
  /** Overrides the per-kind title — Bills print as "PURCHASE BILL" /
   *  ទិញចូល (v-bill-print-title). Omitted, the kind decides as before. */
  title?: { kh: string; en: string };
  /** Overrides the party-name label — a Bill's party is the vendor:
   *  "ឈ្មោះអ្នកលក់ ឬបញ្ចាំ / Vendor Name" (v-bill-print-vendor-label). */
  partyLabel?: { kh: string; en: string };
}) {
  /* Merge the tenant template config with the built-in defaults so
   * every knob has a value regardless of whether the tenant has a
   * partial custom config. Header / columns / footer default groups
   * are merged shallowly (deep enough — none of them nest further). */
  const defaults = defaultTemplateConfig();
  const cfg: TemplateConfig = template?.config ?? {};
  const cfgHeader  = { ...defaults.header,       ...(cfg.header ?? {}) };
  const cfgCols    = { ...defaults.columns,      ...(cfg.columns ?? {}) };
  const cfgLabels  = { ...defaults.columnLabels, ...(cfg.columnLabels ?? {}) };
  const cfgFooter  = { ...defaults.footer,       ...(cfg.footer ?? {}) };
  /* v-print-item-image — the pictures are evidence, not a catalogue: when
   * the template asks, up to 3 different item pictures (in line order)
   * print side by side in the empty space left of the totals. Item rows
   * print their names only. */
  const imageOf = (it: { stockItemId?: string | null }) => (it.stockItemId ? imageById[it.stockItemId] : undefined);
  const photos = cfgCols.image && cfgCols.item
    ? [...new Set(invoice.items.map(imageOf).filter((s): s is string => !!s))].slice(0, 3)
    : [];

  /* v-footer-logo-tint — the thank-you band's background colour.
   *
   * On 'logo' the dominant hue is read off the company mark and
   * washed out to a pale tint, so the band matches the brand without
   * anyone picking a hex by eye. The hook returns null whenever
   * there is nothing to take a colour from — no logo, a mono logo, a
   * remote logo URL that taints the canvas — so the chain falls back
   * through the template's own colour to the stock cream and the
   * band is never left unpainted. */
  const logoTint = useLogoTint(company?.logoUrl, cfgFooter.bandColorMode === 'logo');
  /* Explicit override → a wash of the template's accent → the stock
   * cream. The accent step is what makes "Template colour" mean
   * anything: it is the one colour the editor actually exposes.
   * Washed out rather than used raw — the band carries near-black
   * text, and a saturated accent behind it is unreadable. A
   * malformed hex gives null, not black, so it falls through. */
  const accentRgb  = cfgHeader.accentColor ? hexToRgb(cfgHeader.accentColor) : null;
  const accentTint = accentRgb ? toBandTint(accentRgb) : null;
  const bandBackground = logoTint || cfgHeader.headerBackgroundColor || accentTint || '#F3EFE9';
  // Primary currency comes from the invoice itself (per-doc snapshot);
  // secondary comes from tenant settings so it can be USD/KHR/KRW.
  const primaryCode = invoice.currency || 'USD';
  // v-primary-currency — the second Grand Total is the company's OTHER
  // currency seen from this document: the secondary for a primary-
  // currency document, the primary for a secondary one (the line the
  // invoice window shows). A document in neither keeps the secondary.
  const secondaryCode = otherCompanyCurrency(primaryCode, currencySettings)
    ?? (currencySettings?.secondaryCurrency && currencySettings.secondaryCurrency !== primaryCode
      ? currencySettings.secondaryCurrency : null);
  const showSecondary = !!secondaryCode;
  // v-primary-currency — converted the right way round: riel → dollars
  // divides. It used to multiply whatever the direction, so a riel
  // invoice printed a "Grand Total (USD)" 4,100 times too big.
  const grandSecondaryRaw = showSecondary
    ? convertAmount(invoice.total, primaryCode, secondaryCode, invoice.exchangeRate)
    : null;
  const grandSecondary = grandSecondaryRaw ?? 0;
  const primarySym = currencyApi.currencySymbol(primaryCode);
  const secondarySym = secondaryCode ? currencyApi.currencySymbol(secondaryCode) : '';
  // KHR-family codes print without decimals; other currencies keep 2dp.
  const fmtPrimary = (n: number) =>
    primaryCode === 'KHR' || primaryCode === 'KRW'
      ? `${primarySym} ${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
      : `${primarySym}${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const fmtSecondary = (n: number) =>
    secondaryCode === 'KHR' || secondaryCode === 'KRW'
      ? `${secondarySym} ${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
      : `${secondarySym}${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  // VAT / Discount lines show only when non-zero — the totals block
  // stays tight on zero-VAT exports / no-discount invoices. When
  // either is > 0 the operator MUST see it broken out, otherwise
  // "Sub Total $3 → Grand Total $2" reads like a bug.
  const showVat      = invoice.taxAmount > 0;
  const showDiscount = (invoice.discountAmount ?? 0) > 0;
  const vatPct = invoice.subtotal > 0 ? Math.round((invoice.taxAmount / invoice.subtotal) * 100) : 0;
  const discountPct = invoice.discountType === 'percent'
    ? Math.round(Number(invoice.discountValue ?? 0))
    : (invoice.subtotal > 0 ? Math.round(((invoice.discountAmount ?? 0) / invoice.subtotal) * 100) : 0);
  // Issue / due dates rendered as DD-MM-YYYY to match the reference layout.
  const fmtDate = (iso?: string | null) => {
    if (!iso) return '';
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : iso;
  };
  const companyKh = company?.legalName?.trim() || company?.name || '';
  const companyEn = company?.name || '';
  // Bank info comes from the Settings popup's localStorage store. Render
  // the block only when the admin has actually filled something in — an
  // empty config shouldn't print a "Payment method" header followed by
  // four blank lines.
  // Bank cards from the Settings popup. Filter out the truly-empty rows
  // (newly-added card the admin never filled in) so they don't print as
  // ghost columns. Then narrow to the rows the operator ticked "Show on
  // invoice" — the printed footer only has room for two cards side by
  // side. If nothing is ticked yet (legacy data, pre-V112 setup) we
  // fall back to the first MAX so HR's existing setup keeps printing.
  const filledBanks = useBankAccounts('sale').filter(
    b => b.bankName || b.accountName || b.accountNumber || b.notes || b.qrDataUrl,
  );
  const ticked = filledBanks.filter(b => b.showOnInvoice);
  const banks = (ticked.length > 0 ? ticked : filledBanks).slice(0, MAX_BANK_ACCOUNTS_ON_INVOICE);
  /* v-footer-qr-count — the template decides whether one card or two
   * print, within whatever the bank settings supply. A lone card is
   * drawn wider so the panel does not read as a two-card block with
   * one missing; it stays at the end of the row qrPosition picked,
   * so choosing 1 changes the size and nothing else. */
  const qrCount     = cfgFooter.qrCount === 1 ? 1 : 2;
  const qrCards     = banks.slice(0, qrCount);
  // v-print-compact — the single QR was 56mm, a third of the sheet's
  // width; 35% smaller still scans from a phone at arm's length.
  const qrCardWidth = qrCount === 1 ? '36mm' : '40mm';
  // Banking gated by template config too — a receipt-style template
  // might switch it off even when the tenant has bank cards saved.
  const showBank = qrCards.length > 0 && cfgFooter.showBanking !== false;
  /* v-print-accent — the template's accent colour, which the editor
   * exposes and both previews already paint with, but no print path
   * read: the printed document came out with grey sub-labels and
   * black column headings whatever the operator picked.
   *
   * Published as a CSS custom property on the print root rather than
   * threaded through all fourteen BiLabel call sites and the shared
   * thStyle. Those read it through var() with their old values as
   * the fallback, so anything rendering outside this root is
   * unchanged. Same default as the preview, so the two agree. */
  const accent = cfgHeader.accentColor ?? '#2563eb';

  /* v-template-book — the Book layout's page, from the same figures the
   * standard one prints: title per kind, lines, totals with the same
   * Discount / VAT / second-currency / Deposit-Remain rules. */
  const isBook = cfg.layout === 'book';
  const book: BookInvoiceData | null = isBook ? (() => {
    const templateTitle = (cfgHeader.title ?? '').trim();
    const kindTitle = title ? title
      : invoice.kind === 'tax' ? { kh: 'វិក្កយបត្រអាករ', en: 'TAX INVOICE' }
      : invoice.kind === 'credit_note' ? { kh: 'លិខិតឥណទាន', en: 'CREDIT NOTE' }
      : invoice.kind === 'debit_note' ? { kh: 'លិខិតឥណពន្ធ', en: 'DEBIT NOTE' }
      : { kh: 'វិក្កយបត្រ', en: (templateTitle || 'INVOICE').toUpperCase() };
    const paidAmt = received ?? invoice.paidAmount ?? 0;
    const remainPrimary = balance ?? invoice.netBalance ?? (invoice.total - paidAmt);
    const hasPartialPayment = paidAmt > 0 && invoice.status !== 'paid' && remainPrimary > 0;
    const pct = invoice.discountType === 'percent' && discountPct > 0 ? ` ${discountPct}%` : '';
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(invoice.issueDate ?? '');
    return {
      logo: cfgHeader.showLogo && company?.logoUrl
        ? { src: company.logoUrl, size: Math.min(160, Math.max(24, cfgHeader.logoSize ?? 60)), shape: cfgHeader.logoShape ?? 'rectangle' }
        : undefined,
      size: paper ?? (cfg.paperSize === 'A5' ? 'A5' : 'A4'),
      // The company's own name; its legal name prints on the line under it.
      shopName: (cfgHeader.shopName ?? '').trim() || companyEn || companyKh,
      legalName: cfgHeader.showLegalName === false ? undefined : (company?.legalName?.trim() || undefined),
      tagline: (cfgHeader.tagline ?? '').trim() || undefined,
      accent,
      qrs: cfgFooter.showBanking === false ? [] : banks.filter(b => !!b.qrDataUrl).slice(0, 2)
        // Under each QR: the bank's name, else the account name on the card.
        .map(b => ({ src: b.qrDataUrl as string, caption: b.bankName?.trim() || b.accountName?.trim() || undefined })),
      address: company?.address || undefined,
      phone: company?.phone || undefined,
      title: kindTitle,
      docNo: invoice.invoiceNo,
      dateText: fmtDate(invoice.issueDate),
      customer: String(customer?.name ?? '').trim() || undefined,
      seller: String(invoice.createdByName ?? '').trim() || undefined,
      lines: invoice.items.map(it => ({
        name: [it.stockItemId ? skuById[it.stockItemId] : '', it.name].filter(Boolean).join(' '),
        qty: [it.quantity, it.unit].filter(v => v != null && v !== '').join(' '),
        unitPrice: fmtPrimary(it.unitPrice),
        amount: fmtPrimary(it.lineTotal),
      })),
      totals: [
        ...(showDiscount || showVat ? [{ label: 'សរុប / Sub Total', value: fmtPrimary(invoice.subtotal) }] : []),
        ...(showDiscount ? [{ label: `បញ្ចុះតម្លៃ${pct} / Discount${pct}`, value: `− ${fmtPrimary(invoice.discountAmount ?? 0)}` }] : []),
        ...(showVat ? [{ label: `អាករ ${vatPct}% / VAT ${vatPct}%`, value: fmtPrimary(invoice.taxAmount) }] : []),
        { label: 'សរុប Total:', value: fmtPrimary(invoice.total), bold: true },
        ...(showSecondary && grandSecondaryRaw != null ? [{ label: `សរុប (${secondaryCode}) / Total (${secondaryCode})`, value: fmtSecondary(grandSecondary), bold: true }] : []),
        ...(hasPartialPayment ? [
          { label: 'បានទទួល / Deposit', value: fmtPrimary(paidAmt) },
          { label: 'នៅសល់ / Remain', value: fmtPrimary(remainPrimary), bold: true },
        ] : []),
      ],
      dateParts: iso ? { d: iso[3], m: iso[2], y: iso[1] } : { d: '', m: '', y: '' },
      showBuyer: cfgFooter.showCustomerSignature !== false,
      showSeller: cfgFooter.showSellerSignature !== false,
    };
  })() : null;

  const tree = (
    <div className="print-tax-invoice" style={{
      // Custom property; cast because React's CSSProperties has no
      // index signature for them.
      ...({ '--tpl-accent': accent } as React.CSSProperties),
      fontSize: '12px',
      color: '#000',
      display: 'none',
      position: 'relative',
      // Inline so the print engine applies it regardless of how it
      // ranks @media print rules vs Google-Fonts-supplied @font-face
      // declarations. Battambang has Khmer + Latin coverage so it
      // handles both scripts in the body; titles override to Moul
      // for the heavy display feel.
      fontFamily: "'Battambang', 'Noto Sans Khmer', system-ui, sans-serif",
    }}>
      {/* PAID stamp overlay — gated by the chain-aware AR == 0 check
          passed in from the parent. The "print" variant anchors the
          stamp lower on the page so it sits over the Invoice N° /
          Issue Date / Payment Due Date block on the right column. */}
      <PaidStamp show={!!paid} variant="print" />
      {book ? <BookInvoiceBody d={book} /> : (<>
      {/* Header — driven by the template config so logo position
       *  (left/middle/right) + size + shape reflect the operator's
       *  Templates choices. A logo on the left or right sits flush to
       *  that edge with the company block left-aligned beside it, VAT
       *  TIN / Address / Telephone as labelled rows (the GDT-style
       *  letterhead). Middle, or no logo, keeps the centred stack. */}
      {(() => {
        const logoPos   = cfgHeader.logoPosition ?? 'left';
        const logoShape = cfgHeader.logoShape    ?? 'rectangle';
        const logoSize  = Math.min(160, Math.max(24, cfgHeader.logoSize ?? 60));
        const hasLogo   = !!(cfgHeader.showLogo && company?.logoUrl);
        // Rectangle takes logoSize as the height and lets the width
        // follow the image, capped at the old 90:40 box. That box used
        // to be the fixed size with the image centred in it, so a
        // square mark floated small in a wide empty slot.
        // Printed, --logo-scale (set by the print styles) grows the logo
        // with the text, to the share of the sheet the template preview
        // shows; 1 on screen and in the forwarded image.
        const sized = (n: number) => `calc(${n}px * var(--logo-scale, 1))`;
        const logoStyle: React.CSSProperties =
          logoShape === 'circle'   ? { width: sized(logoSize), height: sized(logoSize), borderRadius: 9999 }
          : logoShape === 'square' ? { width: sized(logoSize), height: sized(logoSize), borderRadius: 4 }
          :                          { width: 'auto', height: sized(logoSize), maxWidth: sized(Math.round(logoSize * 90 / 40)), borderRadius: 4 };
        const Logo   = () => hasLogo ? (
          <img
            src={company!.logoUrl!}
            alt=""
            style={{ ...logoStyle, objectFit: 'contain', flexShrink: 0 }}
          />
        ) : null;
        if (hasLogo && logoPos !== 'middle') {
          return (
            <div style={{
              display: 'flex', alignItems: 'center', gap: '16px',
              flexDirection: logoPos === 'right' ? 'row-reverse' : 'row',
            }}>
              <Logo />
              {cfgHeader.showCompanyBlock && (
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="kh-title" style={{
                    fontSize: '20px', fontWeight: 400, lineHeight: 1.15,
                    fontFamily: "'Khmer OS Muol Light', 'Moul', 'Battambang', 'Noto Sans Khmer', serif",
                  }}>{companyKh}</div>
                  {companyEn && companyEn !== companyKh && (
                    <div style={{ fontSize: '15px', fontWeight: 700, marginTop: '2px' }}>{companyEn}</div>
                  )}
                  {(company?.taxId || company?.address || company?.phone) && (
                    <div style={{
                      display: 'grid', gridTemplateColumns: 'auto auto 1fr',
                      columnGap: '8px', rowGap: '4px', alignItems: 'start',
                      marginTop: '6px', fontSize: '11px', lineHeight: '15px',
                    }}>
                      {company?.taxId && (<>
                        <BiLabel kh="លេខអត្តសញ្ញាណកម្ម អតប" en="VAT TIN" />
                        <div style={{ alignSelf: 'center' }}>:</div>
                        <div style={{ alignSelf: 'center' }}><VatTinBoxes tin={company.taxId} /></div>
                      </>)}
                      {company?.address && (<>
                        <BiLabel kh="អាសយដ្ឋាន" en="Address" />
                        <div>:</div>
                        <div style={{ whiteSpace: 'pre-line' }}>{company.address}</div>
                      </>)}
                      {company?.phone && (<>
                        <BiLabel kh="ទូរស័ព្ទលេខ" en="Telephone" />
                        <div>:</div>
                        <div>{company.phone}</div>
                      </>)}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        }
        const CompanyBlock = () => !cfgHeader.showCompanyBlock ? null : (
          <div style={{ textAlign: 'center' }}>
            <div className="kh-title" style={{
              fontSize: '20px', fontWeight: 400, lineHeight: 1.15,
              fontFamily: "'Khmer OS Muol Light', 'Moul', 'Battambang', 'Noto Sans Khmer', serif",
            }}>{companyKh}</div>
            {companyEn && companyEn !== companyKh && (
              <div style={{ fontSize: '15px', fontWeight: 700, marginTop: '2px' }}>{companyEn}</div>
            )}
            {company?.address && (
              <div style={{ marginTop: '4px', fontSize: '11px', lineHeight: 1.5, whiteSpace: 'pre-line' }}>{company.address}</div>
            )}
            {(company?.phone || company?.taxId) && (
              <div style={{
                marginTop: '2px', fontSize: '11px', lineHeight: 1.5,
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                gap: '16px', flexWrap: 'wrap',
              }}>
                {company?.phone && <span>{company.phone}</span>}
                {company?.taxId && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    <BiLabel kh="លេខអត្តសញ្ញាណកម្ម អតប" en="VAT TIN" />
                    <VatTinBoxes tin={company.taxId} />
                  </span>
                )}
              </div>
            )}
          </div>
        );
        return (
          <div style={{
            display: 'flex', flexDirection: 'column', alignItems: 'center',
            justifyContent: 'center', gap: '6px', minHeight: 60,
          }}>
            <Logo />
            <CompanyBlock />
          </div>
        );
      })()}

      {/* Centered bilingual title with side rules. Per-kind so a
          Commercial invoice prints "INVOICE" / "វិក្កយបត្រ" rather
          than the legacy "TAX INVOICE" header that used to fire for
          every kind. CN / DN carry their own banner so the recipient
          sees at a glance which document this is. */}
      {(() => {
        /* Template config lets the tenant override the printed
         * English title (e.g. "COMMERCIAL INVOICE"). Kh side stays
         * per-doc-kind. Only kicks in on the regular INVOICE kind —
         * CN / DN keep their fixed banners so the recipient still
         * sees at a glance which document this is. */
        const templateTitle = (cfgHeader.title ?? '').trim();
        // A caller-set title (a Bill: "PURCHASE BILL") wins over the kind's.
        const kindTitle = title ? title
          : invoice.kind === 'tax'
          ? { kh: 'វិក្កយបត្រអាករ',     en: 'TAX INVOICE' }
          : invoice.kind === 'credit_note'
          ? { kh: 'លិខិតឥណទាន',         en: 'CREDIT NOTE' }
          : invoice.kind === 'debit_note'
          ? { kh: 'លិខិតឥណពន្ធ',         en: 'DEBIT NOTE' }
          : { kh: 'វិក្កយបត្រ', en: (templateTitle || 'INVOICE').toUpperCase() };
        return (
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', margin: '16px 0' }}>
            <div style={{ flex: 1, borderTop: '1px solid #000' }} />
            <div style={{ textAlign: 'center' }}>
              <div className="kh-title" style={{
                fontSize: '20px',
                fontWeight: 400,
                fontFamily: "'Khmer OS Muol Light', 'Moul', 'Battambang', 'Noto Sans Khmer', serif",
              }}>{kindTitle.kh}</div>
              <div style={{ fontSize: '14px', fontWeight: 600, letterSpacing: '0.5px' }}>{kindTitle.en}</div>
            </div>
            <div style={{ flex: 1, borderTop: '1px solid #000' }} />
          </div>
        );
      })()}

      {/* Customer block (left) + Invoice meta (right) */}
      <div className="info-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: '32px', rowGap: '6px', fontSize: '11px', marginBottom: '12px' }}>
        {/* Two stacked columns, not a left/right-interleaved grid, so a
            row with no value (no address, no phone…) can drop out —
            label included — without shifting the other side. */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {!!String(customer?.name ?? '').trim() && (
            <div style={{ display: 'flex', gap: '8px' }}>
              <div style={{ minWidth: '140px' }}><BiLabel kh={partyLabel?.kh ?? 'ឈ្មោះក្រុមហ៊ុន ឬ អតិថិជន'} en={partyLabel?.en ?? 'Company Name / Customer'} /></div>
              <div>:</div>
              <div style={{ fontWeight: 600 }}>{customer?.name ?? ''}</div>
            </div>
          )}
          {!!String(customer?.address ?? '').trim() && (
            <div style={{ display: 'flex', gap: '8px' }}>
              <div style={{ minWidth: '140px' }}><BiLabel kh="អាសយដ្ឋាន" en="Address" /></div>
              <div>:</div>
              <div>{customer?.address ?? ''}</div>
            </div>
          )}
          {!!String([customer?.phone, customer?.representative].filter(Boolean).join(', ')).trim() && (
            <div style={{ display: 'flex', gap: '8px' }}>
              <div style={{ minWidth: '140px' }}><BiLabel kh="ទូរស័ព្ទលេខ , ឈ្មោះអ្នកតំណាង" en="Telephone No. , Representative" /></div>
              <div>:</div>
              <div>{[customer?.phone, customer?.representative].filter(Boolean).join(', ')}</div>
            </div>
          )}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {!!String(invoice.invoiceNo).trim() && (
            <div style={{ display: 'flex', gap: '8px' }}>
              <div style={{ minWidth: '120px' }}><BiLabel kh="លេខរៀងវិក្កយបត្រ" en="Invoice N°" /></div>
              <div>:</div>
              <div style={{ fontFamily: 'monospace' }}>{invoice.invoiceNo}</div>
            </div>
          )}
          {!!String(fmtDate(invoice.issueDate)).trim() && (
            <div style={{ display: 'flex', gap: '8px' }}>
              <div style={{ minWidth: '120px' }}><BiLabel kh="កាលបរិច្ឆេទ" en="Issue Date" /></div>
              <div>:</div>
              <div>{fmtDate(invoice.issueDate)}</div>
            </div>
          )}
          {!!String(fmtDate(invoice.dueDate)).trim() && (
            <div style={{ display: 'flex', gap: '8px' }}>
              <div style={{ minWidth: '120px' }}><BiLabel kh="ថ្ងៃផុតកំណត់បង់ប្រាក់" en="Payment Due Date" /></div>
              <div>:</div>
              <div>{fmtDate(invoice.dueDate)}</div>
            </div>
          )}
        </div>
        {customer?.tin && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', gridColumn: '1 / span 2' }}>
            <BiLabel kh="លេខអត្តសញ្ញាណកម្ម អតប" en="VAT TIN" />
            <span>:</span>
            <VatTinBoxes tin={customer.tin} />
          </div>
        )}
      </div>

      {/* Items table — bilingual headers, totals folded into the same
       *  table. Cells carry only borderTop+borderLeft; the table tag
       *  closes the perimeter with borderBottom+borderRight. That
       *  guarantees a single 1px line on every edge under both native
       *  rendering and html2canvas (the Telegram photo capture),
       *  whereas relying on borderCollapse:collapse leaves doubled
       *  perimeter lines under html2canvas. */}
      <table style={{
        width: '100%',
        borderCollapse: 'collapse',
        borderSpacing: 0,
        borderBottom: '1px solid #000',
        borderRight: '1px solid #000',
        fontSize: '11px',
      }}>
        <thead>
          {/* Column toggles + custom labels come from the tenant's
              active invoice template. Discount column stays fixed
              per-doc (there's no template knob for it — it prints
              only in the per-line context, not as a togglable
              column). */}
          <tr>
            <th style={{ ...thStyle, ...fitHeadStyle }}><BiLabel kh="ល.រ." en="N°" wrapEn /></th>
            {cfgCols.item      && <th colSpan={photos.length ? 2 : undefined} style={{ ...thStyle, textAlign: 'left' }}><BiLabel kh="បរិយាយមុខទំនិញ ឬ សេវាកម្ម" en={cfgLabels.item ?? 'Description'} /></th>}
            {/* Qty and UOM share one column — "1 m" reads as the quantity it
                is. The template's two toggles still decide what goes in it. */}
            {cfgCols.quantity  && <th style={{ ...thStyle, ...fitHeadStyle }}><BiLabel kh="បរិមាណ" en={cfgLabels.quantity ?? 'Quantity'} wrapEn /></th>}
            {!cfgCols.quantity && cfgCols.uom && <th style={{ ...thStyle, ...fitHeadStyle }}><BiLabel kh="ឯកតា" en={cfgLabels.uom ?? 'UOM'} wrapEn /></th>}
            {cfgCols.unitPrice && <th style={{ ...thStyle, ...fitHeadStyle, textAlign: 'right' }}><BiLabel kh="ថ្លៃឯកតា" en={cfgLabels.unitPrice ?? 'Unit Price'} wrapEn /></th>}
            {cfgCols.total     && <th style={{ ...thStyle, ...fitHeadStyle, textAlign: 'right' }}><BiLabel kh="ថ្លៃទំនិញ" en={cfgLabels.total ?? 'Amount'} wrapEn /></th>}
          </tr>
        </thead>
        <tbody>
          {invoice.items.map((it, idx) => (
            <tr key={it.id}>
              <td style={{ ...tdStyle, ...fitStyle, textAlign: 'center' }}>{idx + 1}</td>
              {cfgCols.item && (
                <td style={tdStyle} colSpan={photos.length ? 2 : undefined}>
                  <div>
                    {it.stockItemId && skuById[it.stockItemId] && (
                      <span style={{ fontFamily: 'monospace', color: '#555', marginRight: '8px' }}>{skuById[it.stockItemId]}</span>
                    )}
                    {it.name}
                  </div>
                  {it.description && <div style={{ fontSize: '10px', color: '#555' }}>{it.description}</div>}
                </td>
              )}
              {(cfgCols.quantity || cfgCols.uom) && (
                <td style={{ ...tdStyle, ...fitStyle, textAlign: 'center' }}>
                  {[cfgCols.quantity ? it.quantity : null, cfgCols.uom ? it.unit : null]
                    .filter(v => v != null && v !== '').join(' ')}
                </td>
              )}
              {cfgCols.unitPrice && <td style={{ ...tdStyle, ...fitStyle, textAlign: 'right' }}>{fmtPrimary(it.unitPrice)}</td>}
              {cfgCols.total     && <td style={{ ...tdStyle, ...fitStyle, textAlign: 'right' }}>{fmtPrimary(it.lineTotal)}</td>}
            </tr>
          ))}
          {/* Totals folded into the same table. colSpan tracks how
              many data columns the template turned on so the label
              stays flush-right and the value lines up with the
              Amount column.

              v-print-item-image — the evidence photos fill the empty
              left of these rows: one cell over N° and the photos' share
              of Description (an extra column the item rows span),
              covering every total row. Up to 3, side by side, each
              100 px tall and fitted (never stretched) — three still
              leave the labels their line. */}
          {(() => {
            const dataCols =
              1 /* N° */ +
              (cfgCols.item ? 1 : 0) + (cfgCols.quantity || cfgCols.uom ? 1 : 0) +
              (cfgCols.unitPrice ? 1 : 0) + (photos.length ? 1 : 0);
            const totalsSpan = cfgCols.total ? dataCols : Math.max(1, dataCols);
            // v-primary-currency — both in the invoice's currency (the
            // "primary" of this document): the caller converts each
            // payment at the invoice's rate. Without that the stored
            // paidAmount adds a $2 payment to a riel invoice as ៛2.
            const paidAmt = received ?? invoice.paidAmount ?? 0;
            const remainPrimary = balance ?? invoice.netBalance ?? (invoice.total - paidAmt);
            // v-invoice-print-deposit-remain — Deposit / Remain only on a
            // partial payment: not when nothing's been paid (a noisy "$0.00"
            // line), not when it's settled (Grand Total is what they owe).
            const hasPartialPayment = paidAmt > 0 && invoice.status !== 'paid' && remainPrimary > 0;
            const pct = invoice.discountType === 'percent' && discountPct > 0 ? ` ${discountPct}%` : '';
            const rows: { key: string; label: string; value: string; bold?: boolean }[] = [
              { key: 'sub', label: `សរុប (${primaryCode}) / Sub Total (${primaryCode})`, value: fmtPrimary(invoice.subtotal) },
              ...(showDiscount ? [{ key: 'discount', label: `បញ្ចុះតម្លៃ${pct} (${primaryCode}) / Discount${pct} (${primaryCode})`, value: `− ${fmtPrimary(invoice.discountAmount ?? 0)}` }] : []),
              ...(showVat ? [{ key: 'vat', label: `អាករលើតម្លៃបន្ថែម ${vatPct}% (${primaryCode}) / VAT ${vatPct}% (${primaryCode})`, value: fmtPrimary(invoice.taxAmount) }] : []),
              { key: 'grand', label: `សរុបរួម (${primaryCode}) / Grand Total (${primaryCode})`, value: fmtPrimary(invoice.total), bold: true },
              ...(showSecondary && grandSecondaryRaw != null ? [{ key: 'grand2', label: `សរុបរួម (${secondaryCode}) / Grand Total (${secondaryCode})`, value: fmtSecondary(grandSecondary), bold: true }] : []),
              ...(hasPartialPayment ? [
                { key: 'deposit', label: `បានទទួល (${primaryCode}) / Deposit (${primaryCode})`, value: fmtPrimary(paidAmt) },
                { key: 'remain', label: `នៅសល់ (${primaryCode}) / Remain (${primaryCode})`, value: fmtPrimary(remainPrimary), bold: true },
              ] : []),
            ];
            return rows.map((r, i) => (
              <tr key={r.key}>
                {photos.length > 0 && i === 0 && (
                  <td rowSpan={rows.length} colSpan={2} style={{ ...tdStyle, padding: '6px', verticalAlign: 'middle' }}>
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                      {photos.map((src, k) => (
                        <img key={k} src={src} alt="" style={{
                          display: 'block', height: '100px', width: 'auto', maxWidth: '100px',
                          objectFit: 'contain', borderRadius: '4px',
                        }} />
                      ))}
                    </div>
                  </td>
                )}
                <td colSpan={photos.length ? totalsSpan - 2 : totalsSpan} style={{ ...tdStyle, textAlign: 'right', ...(r.bold ? { fontWeight: 700 } : {}) }}>{r.label}</td>
                {cfgCols.total && (
                  <td style={{ ...tdStyle, ...fitStyle, textAlign: 'right', ...(r.bold ? { fontWeight: 700 } : {}) }}>{r.value}</td>
                )}
              </tr>
            ));
          })()}
        </tbody>
      </table>

      {/* Notes and payment sit side by side, on OPPOSITE sides. The
       *  template picks where the QR goes and the notes take the other
       *  column — they used to be stacked, so choosing "left" for the
       *  QR left a band of white space to its right and the notes
       *  above it rather than beside it.
       *
       *  row-reverse rather than reordering the JSX: the notes column
       *  stays first in the document, so it is also first for a screen
       *  reader and in a copy-paste, whichever side it is painted on.
       *
       *  Bank info comes from the Settings popup's "Bank Account" tab
       *  and only renders when configured; with it off the notes
       *  column simply takes the full width. */}
      <div style={{
        marginTop: '14px', fontSize: '11px', lineHeight: 1.5,
        display: 'flex',
        flexDirection: cfgFooter.qrPosition === 'left' ? 'row-reverse' : 'row',
        alignItems: 'flex-start',
        gap: '16px',
      }}>
        {/* Notes column, aligned to the outer edge away from the
            QR. It is flex: 1, so without the alignment its text
            starts against the gap between the two blocks and a
            short note reads as floating mid-page. Flips with the
            QR so each block sits on its own margin. */}
        <div style={{
          flex: 1, minWidth: 0,
          textAlign: cfgFooter.qrPosition === 'left' ? 'right' : 'left',
        }}>
          {/* The notes block is the heading and the invoice's notes —
              which a new invoice starts from the template's note — or,
              when it has none (older invoices, POS sales), the
              template's note itself. Printed as a remark: fine print,
              smaller and greyer than the body. The exchange rate below
              is not part of it — the invoice has to state the rate
              whatever the template says about notes. */}
          {cfgFooter.showNotes !== false && (
            <>
              <div style={{ fontWeight: 600 }}>សម្គាល់ / Notes</div>
              {(() => {
                const remark = (invoice.notes ?? '').trim() || (cfgFooter.notesText ?? '').trim();
                return !!remark && (
                  <div style={{ whiteSpace: 'pre-wrap', fontSize: '9px', lineHeight: 1.45, color: '#444' }}>{remark}</div>
                );
              })()}
            </>
          )}
          {/* Only with a second currency: a one-currency company's
              invoice carries the server's default 4100, which means
              nothing on it. */}
          {showSecondary && (invoice.exchangeRate || 0) > 0 && (
            <div style={{ marginTop: '6px' }}>អត្រាប្តូរប្រាក់ / Exchange rate : {invoice.exchangeRate}</div>
          )}
          {cfgFooter.showTerms && (
            <div style={{ marginTop: '6px', fontStyle: 'italic', color: '#666' }}>
              Terms &amp; Conditions apply.
            </div>
          )}
        </div>

        {/* Payment column */}
        {showBank && (
          <div style={{ flexShrink: 0 }}>
            <div style={{
              color: '#555',
              textAlign: cfgFooter.qrPosition === 'left' ? 'left' : 'right',
            }}>
              ** គណនីសម្រាប់បង់ប្រាក់ / Payment method:
            </div>
            {/* KHQR-card layout (customer-facing). The uploaded image
                is the full branded KHQR card so we render it edge-to-
                edge with no extra frame — wrapping it would put a
                white box around a red brand panel and look amateur.
                Bank name sits above (with icon), account number +
                account holder name below in uppercase, matching the
                screenshot HR pinned in chat. */}
            {/* KHQR row — right-aligned so the two-card block sits
                under the Notes / Payment method label with negative
                space on the LEFT, matching where the tenant expects
                the "please pay here" panel. `banks` is already
                capped at MAX_BANK_ACCOUNTS_ON_INVOICE (= 2). */}
            <div style={{
              display: 'flex', flexWrap: 'wrap', gap: '14px', marginTop: '6px',
              // Template-driven. Defaults to the right, which is where
              // these have always printed, so an untouched template is
              // unchanged.
              justifyContent: cfgFooter.qrPosition === 'left' ? 'flex-start' : 'flex-end',
            }}>
              {qrCards.map(b => (
                <div
                  key={b.id}
                  style={{
                    width: qrCardWidth,
                    textAlign: 'center',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                >
                  {b.bankName && (
                    <div style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: '11px',
                      fontWeight: 600,
                      color: '#1e3a8a',
                    }}>
                      <Landmark style={{ width: 12, height: 12 }} />
                      {b.bankName}
                    </div>
                  )}
                  {b.qrDataUrl ? (
                    <img
                      src={b.qrDataUrl}
                      alt="KHQR"
                      style={{ width: '100%', aspectRatio: '1 / 1', objectFit: 'contain' }}
                    />
                  ) : (
                    <div style={{
                      width: '100%', aspectRatio: '1 / 1',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      color: '#999', fontSize: '9px', border: '1px dashed #ddd', borderRadius: '8px',
                    }}>
                      (no QR)
                    </div>
                  )}
                  {b.accountNumber && (
                    <div style={{ fontFamily: 'monospace', fontSize: '11px', color: '#111', letterSpacing: '0.3px' }}>
                      {b.accountNumber}
                    </div>
                  )}
                  {b.accountName && (
                    <div style={{ fontSize: '11px', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.3px' }}>
                      {b.accountName}
                    </div>
                  )}
                  {b.notes && (
                    <div style={{ fontSize: '9px', color: '#666' }}>{b.notes}</div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Signatures — the marginTop is the actual pen-room where the
       *  customer / seller signs. paddingTop under the border keeps
       *  the labels off the line. Template config decides whether to
       *  print each side; when both are off the block is dropped
       *  entirely and the printed page ends after the totals. */}
      {(() => {
        const showCust = cfgFooter.showCustomerSignature !== false;
        const showSell = cfgFooter.showSellerSignature   !== false;
        if (!showCust && !showSell) return null;
        return (
          <div className="signature-row" style={{
            display: 'grid',
            gridTemplateColumns: (showCust && showSell) ? '1fr 1fr' : '1fr',
            // marginBottom guarantees a gap above the thank-you band:
            // the band is pushed down with margin-top:auto, which is 0 on
            // a full page, so the separation has to come from this side.
            gap: '64px', marginTop: '110px', marginBottom: '18px',
            fontSize: '11px', textAlign: 'center',
          }}>
            {showCust && (
              <div style={{ borderTop: '1px solid #000', paddingTop: '6px' }}>
                <div>ហត្ថលេខា និងឈ្មោះអ្នកទិញ</div>
                <div style={{ fontSize: '10px', color: '#555' }}>Customer's Signature &amp; Name</div>
              </div>
            )}
            {showSell && (
              <div style={{ borderTop: '1px solid #000', paddingTop: '6px' }}>
                <div>ហត្ថលេខា និងឈ្មោះអ្នកលក់</div>
                <div style={{ fontSize: '10px', color: '#555' }}>Seller's Signature &amp; Name</div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Thank-you band — the foot of the page, not a line buried in
          the notes. Sized and tinted like a letterhead sign-off: the
          message at one end, who sent it at the other. Omitted whole
          when the template turns the message off, so nothing prints
          an empty stripe. */}
      {cfgFooter.showThankYou !== false && !!((cfgFooter.thankYouText ?? '').trim()) && (
        <div className="thank-you-band" style={{
          // Printing pins the band to the foot of the sheet by its class
          // (the print <style> above); 'auto' pushes it there wherever
          // the template is laid out as a flex column instead (the
          // mobile app's image capture). It collapses to 0 on a full
          // page, so the gap above is the signature block's
          // marginBottom rather than a margin here — a margin-top of
          // both auto and a length is not a thing CSS can express.
          marginTop: 'auto',
          // v-print-compact — 35% smaller than it was: at the print text
          // scale an 18px message printed ~30px tall, a banner rather
          // than a sign-off. A5 gets the same proportions via zoom.
          padding: '6px 9px',
          background: bandBackground,
          display: 'flex',
          alignItems: 'baseline',
          justifyContent: 'space-between',
          gap: '12px',
        }}>
          <div style={{ fontSize: '12px', fontWeight: 600 }}>{cfgFooter.thankYouText}</div>
          {cfgFooter.showPageName !== false && (
            <div style={{ fontSize: '9px', color: '#555', textAlign: 'right' }}>
              {(cfgFooter.pageName ?? '').trim() || companyKh || companyEn}
            </div>
          )}
        </div>
      )}
      </>)}
    </div>
  );
  // createPortal's return type changed between React 17 / 18 type defs
  // and a duplicate @types/react in node_modules trips the JSX check.
  // Cast through React.ReactElement so the caller sees a valid element.
  return createPortal(tree, document.body) as unknown as React.ReactElement;
}

// Borders use a "top + left only" pattern so adjacent cells never
// double up under html2canvas (which doesn't fully honour
// border-collapse: collapse). The table closes the perimeter with
// borderBottom + borderRight in its inline style; the cells fill the
// inside lines. boxSizing: border-box keeps padding from bumping the
// 1px border outside the cell width.
const thStyle: React.CSSProperties = {
  borderTop: '1px solid #000',
  borderLeft: '1px solid #000',
  padding: '4px 6px',
  textAlign: 'center',
  verticalAlign: 'middle',
  fontWeight: 600,
  // v-print-accent — matches the preview's column headings.
  color: 'var(--tpl-accent, #000)',
  boxSizing: 'border-box',
};
const tdStyle: React.CSSProperties = {
  borderTop: '1px solid #000',
  borderLeft: '1px solid #000',
  padding: '4px 6px',
  verticalAlign: 'middle',
  boxSizing: 'border-box',
};
/** N°, Qty, Unit Price and Amount: as narrow as their widest value, on
 *  tighter padding, so the item column takes the rest of the row and long
 *  names wrap less. Their headings may fold the English line ("Unit /
 *  Price") — the heading, not the figures, was what held them wide. */
const fitStyle: React.CSSProperties = { width: '1%', whiteSpace: 'nowrap', paddingLeft: '4px', paddingRight: '4px' };
const fitHeadStyle: React.CSSProperties = { ...fitStyle, whiteSpace: 'normal' };

/* -------------------------------------------------------------------------- */
/* Send-invoice-by-email dialog                                                */
/* -------------------------------------------------------------------------- */
/**
 * Compose + dispatch via the user's own mail client (mailto: URL). Keeps
 * the system free of SMTP plumbing — HR drives the actual send from
 * Gmail / Outlook / Apple Mail, and any signature / template / PDF
 * attachment they normally use just works.
 *
 * The dialog pre-fills To from the existing payments table if the
 * customer's email isn't on file (Customer entity has no email column
 * yet), Subject from the invoice number, and Body from a short summary
 * the seller can edit before sending.
 */
/* -------------------------------------------------------------------------- */
/* Customer payment receipt — card preview + print                            */
/* -------------------------------------------------------------------------- */

/** Card-style "thanks for paying" receipt the cashier hands back to a
 *  customer after they pay against an invoice. The card itself lives
 *  in {@link PaymentReceiptCard}; this dialog wires it to a Print
 *  window and supplies the values from the invoice + payment + tenant
 *  Settings → Company row. */
function PaymentReceiptDialog({
  payment, invoice, customer, company, onClose,
}: {
  payment: paymentsApi.Payment & { documentNo: string };
  invoice: invoicesApi.Invoice;
  customer?: customersApi.Customer;
  company: settingsApi.CompanyInfo | null;
  onClose: () => void;
}) {
  const cardRef = useRef<HTMLDivElement | null>(null);

  // Tenant date format, same as the rest of the invoice screens.
  const { formatDate } = useDateFormat();
  const fmtDate = (raw: string | null | undefined) => (raw ? formatDate(raw) : '');

  // Invoice figures are in the invoice's own currency — a KHR invoice
  // used to print its lines and totals with a "$".
  const money = (v: number, c: string = invoice.currency || 'USD') =>
    formatCurrencyAmount(v, c);

  // Items strip — read from the invoice's lines. Each row carries the
  // line total in the row's currency (the invoice is mono-currency).
  const items = (invoice.items ?? []).map(l => ({
    name: l.name,
    note: l.description ?? null,
    // v-qty-uom-order — "x 5 m": the quantity then its unit. The app
    // showed "m x 5" and this showed "5 x m", so the same line read
    // two different ways depending on the screen it was on.
    quantityHint: l.quantity > 0
      ? `x ${l.quantity}${l.unit ? ` ${l.unit}` : ''}`
      : null,
    amount: money(l.lineTotal ?? 0),
  }));

  const print = () => {
    const node = cardRef.current;
    if (!node) return;
    const ok = printHtmlViaIframe(
      `<!doctype html><html><head><meta charset="utf-8"/><title>Receipt ${payment.documentNo}</title>
      <style>
        @page { size: 80mm auto; margin: 4mm; }
        body { margin: 0; padding: 0; font-family: 'Inter', system-ui, sans-serif; }
      </style></head><body>${node.outerHTML}</body></html>`
    );
    if (!ok) toast.error('Failed to open the print dialog.');
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md p-0 gap-0">
        <DialogHeader className="px-5 py-3 border-b">
          <DialogTitle className="flex items-center gap-2">
            <Receipt className="h-4 w-4 text-blue-600" />
            Customer receipt
          </DialogTitle>
          <DialogDescription className="text-xs">
            Card-style payment slip. Print to hand to the customer or screenshot to share.
          </DialogDescription>
        </DialogHeader>

        <div className="bg-gray-50 px-4 py-4 flex justify-center">
          <PaymentReceiptCard
            ref={cardRef}
            logoUrl={company?.logoUrl ?? null}
            companyName={company?.name ?? 'Your Company'}
            addressLine1={company?.address ?? null}
            addressLine2={company?.phone ?? null}
            totalDue={money(invoice.total ?? 0)}
            dueOn={invoice.dueDate ? `Due on ${fmtDate(invoice.dueDate)}` : null}
            customerName={customer?.name ?? 'Walk-in'}
            customerPhone={customer?.phone ?? null}
            customerAddress={customer?.address ?? null}
            receiptNo={payment.documentNo}
            dateText={fmtDate(payment.paymentDate)}
            items={items}
            subtotal={money(invoice.subtotal ?? 0)}
            totalDueFooter={money(invoice.total ?? 0)}
            paidAmount={money(payment.amount, payment.currency)}
            stampDate={fmtDate(payment.paymentDate)}
            showPaidStamp
          />
        </div>

        {/* v-dialog-close-x-only — "Close" dropped; the top-right X is the
            one close affordance. Footer stays for Print, which is the only
            real action here (non-mutating, so nothing is lost by exiting
            via the X instead). */}
        <DialogFooter className="px-5 py-3 border-t gap-2">
          <Button onClick={print}>
            <Printer className="h-3.5 w-3.5 mr-1.5" />
            Print
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MailInvoiceDialog({
  invoice, customer, company, paymentLinkUrl, onClose,
}: {
  invoice: invoicesApi.Invoice;
  customer?: customersApi.Customer;
  company: settingsApi.CompanyInfo | null;
  /** PayWay hosted-checkout URL for this invoice (if any). Auto-
   *  bundled into the mail body so the customer can pay in one tap
   *  without waiting for a separate share step. Only http(s) URLs
   *  are useful in an email — deep-link schemes are filtered out
   *  earlier in the pipeline. */
  paymentLinkUrl?: string | null;
  onClose: () => void;
}) {
  // Amount in the invoice's own currency (a KHR invoice was mailed as "$"),
  // dates in the tenant format instead of raw ISO.
  const { formatDate } = useDateFormat();
  const fmtAmount = (n: number) => fmtMoney(n, invoice.currency || 'USD');
  const defaultSubject =
    `Invoice ${invoice.invoiceNo}${company?.name ? ` from ${company.name}` : ''}`;
  const payLine = paymentLinkUrl
    ? [`Pay online: ${paymentLinkUrl}`, '']
    : [];
  const defaultBody = [
    `Dear ${customer?.representative || customer?.name || 'Customer'},`,
    '',
    `Please find your invoice ${invoice.invoiceNo} dated ${formatDate(invoice.issueDate)}.`,
    `Amount due: ${fmtAmount(invoice.total)}${invoice.dueDate ? ` — due by ${formatDate(invoice.dueDate)}` : ''}.`,
    '',
    ...payLine,
    'A printed copy is attached. Let us know if you have any questions.',
    '',
    `Regards,${company?.name ? `\n${company.name}` : ''}`,
  ].join('\n');

  // V271 — dialog now drives an SMTP send from the server (see
  // InvoiceEmailService). The body composed here is a "note above the
  // link" — the actual email carries a public view URL the recipient
  // clicks to see + print the rendered invoice.
  const [to, setTo] = useState<string>(customer?.email ?? '');
  const [body, setBody] = useState<string>(defaultBody);
  const [busy, setBusy] = useState(false);

  const handleSend = async () => {
    const trimmed = to.trim();
    if (!trimmed) {
      toast.error('Recipient email is required');
      return;
    }
    setBusy(true);
    try {
      // Capture the mounted print template as a PDF so the customer
      // receives the same document they'd see if we hit browser Print.
      // If html2canvas/jspdf trip up, we send without the attachment
      // — the email body still carries the "View invoice" link so
      // delivery is never blocked on a rendering hiccup.
      const pdf = await capturePrintPdf(`invoice-${invoice.invoiceNo}.pdf`).catch((err) => {
        console.warn('[MailInvoiceDialog] PDF capture threw:', err);
        return null;
      });
      const attachment = pdf
        ? { filename: pdf.filename, contentType: pdf.contentType, base64: pdf.base64 }
        : undefined;
      if (!pdf) {
        // Surface the missing attachment so the operator knows the
        // recipient will only get the link, not the printable PDF.
        toast.warning('Failed to render the invoice PDF — sending link only.');
      } else {
        const kb = Math.round((pdf.base64.length * 3 / 4) / 1024);
        console.info(`[MailInvoiceDialog] Attaching ${pdf.filename} (${kb} KB)`);
      }
      const res = await invoicesApi.sendEmail(invoice.id, { to: trimmed, message: body, attachment });
      if (res.delivered) {
        toast.success(
          pdf
            ? `Invoice ${invoice.invoiceNo} sent to ${res.to} with PDF attachment`
            : `Invoice ${invoice.invoiceNo} sent to ${res.to} (link only)`
        );
        onClose();
      } else {
        // Server accepted the request but SMTP delivery failed. Fall
        // back to a mailto: draft so the operator can hand-send from
        // their own client rather than losing the compose state.
        toast.error('SMTP delivery failed — opening your mail client as a fallback.');
        const params = new URLSearchParams();
        params.set('subject', defaultSubject);
        params.set('body', body);
        const href = `mailto:${encodeURIComponent(trimmed)}?${params.toString()}`;
        window.location.href = href;
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to send email');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Mail className="h-4 w-4" /> Send invoice by email
          </DialogTitle>
          <DialogDescription>
            Sends the customer a PDF of this invoice (rendered from the print
            template) plus a link to view it in the browser. "To" starts with the
            customer's on-file email ({customer?.email ?? 'none'}); change it if needed.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label>To <span className="text-red-500">*</span></Label>
            <Input
              type="email"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder={customer?.email ?? 'customer@example.com'}
              autoFocus
            />
          </div>
          <div className="space-y-1">
            <Label>Subject</Label>
            <Input value={defaultSubject} readOnly className="text-slate-500" />
          </div>
          <div className="space-y-1">
            <Label>Message</Label>
            <Textarea
              rows={8}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
            <p className="text-xs text-slate-500">
              A PDF of the invoice + a "View invoice" link are added automatically.
            </p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={handleSend} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Send className="h-4 w-4 mr-1.5" />}
            {busy ? 'Sending…' : 'Send email'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Record-payment dialog                                                      */
/* -------------------------------------------------------------------------- */
/* v-pay-now — the last step of "Pay now" on a new invoice. Built for
 * speed: the amount is the full total and the method is the one used
 * last time, so the usual path is one click (or Enter). Edit the amount
 * for a part payment; the reference is optional. Same methods as
 * Record payment. */
export interface PayNowValue {
  method: paymentsApi.PaymentMethod;
  amount: number;
  referenceNo?: string;
  /** v-payment-rate — what the money came in: the primary by default. */
  currency: paymentsApi.PaymentCurrency;
  /** Set when {@link currency} is not the company's primary. */
  exchangeRate?: number;
}

const PAY_NOW_METHODS: { key: paymentsApi.PaymentMethod; label: string; Icon: typeof Wallet }[] = [
  { key: 'cash',   label: 'Cash',     Icon: Banknote },
  { key: 'bank',   label: 'Transfer', Icon: Landmark },
  { key: 'khqr',   label: 'KHQR',     Icon: QrCode },
  { key: 'card',   label: 'Card',     Icon: CreditCard },
  { key: 'cheque', label: 'Cheque',   Icon: ScrollText },
  { key: 'other',  label: 'Other',    Icon: MoreHorizontal },
];
const PAY_NOW_LAST = 'hrms:payNowMethod';

function PayNowDialog({ total, currency: docCurrency, docRate, busy, onCancel, onConfirm }: {
  /** The new invoice's total, in its own currency. */
  total: number;
  /** The new invoice's currency. */
  currency: paymentsApi.PaymentCurrency;
  /** The rate saved on the new invoice. */
  docRate: number | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (v: PayNowValue) => void;
}) {
  // v-payment-rate — paid in the company's primary by default; the
  // other currency needs its own rate. The full amount is the total in
  // the chosen currency.
  const pay = usePaymentCurrency({ docCurrency, docRate });
  const currency = pay.currency;
  const whole = isWholeUnitCurrency(currency);
  const fullText = amountText(pay.fromDoc(total) ?? 0, currency);
  const [method, setMethod] = useState<paymentsApi.PaymentMethod>(() => {
    try {
      const v = localStorage.getItem(PAY_NOW_LAST);
      if (v && PAY_NOW_METHODS.some(m => m.key === v)) return v as paymentsApi.PaymentMethod;
    } catch { /* storage blocked */ }
    return 'cash';
  });
  const [amount, setAmount] = useDefaultedPaymentAmount(total, pay);
  const [referenceNo, setReferenceNo] = useState('');
  const amt = Number(amount);
  const valid = Number.isFinite(amt) && amt > 0 && !pay.rateError;
  const partial = valid && amt < Number(fullText) - (whole ? 0.5 : 0.005);

  const confirm = () => {
    if (!valid || busy) return;
    try { localStorage.setItem(PAY_NOW_LAST, method); } catch { /* ignore */ }
    onConfirm({ method, amount: amt, referenceNo: referenceNo.trim() || undefined, currency, exchangeRate: pay.exchangeRate });
  };

  return (
    <Dialog open onOpenChange={o => { if (!o) onCancel(); }}>
      <DialogContent
        className="sm:max-w-md"
        onKeyDown={e => { if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement)) { e.preventDefault(); confirm(); } }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-emerald-600" /> Pay now
          </DialogTitle>
          <DialogDescription>Creates the invoice and records the payment in one step.</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div>
            <Label className="text-xs">Amount received</Label>
            <div className="mt-1 flex items-center gap-2 rounded-md border px-3 h-12 focus-within:ring-2 focus-within:ring-emerald-200">
              <span className="text-lg font-semibold text-gray-400">{currencyApi.currencySymbol(currency)}</span>
              <NumericInput
                decimals={whole ? 0 : 2}
                maxInt={12}
                value={amount}
                onChange={setAmount}
                className="border-0 bg-transparent shadow-none focus-visible:ring-0 text-right text-2xl font-bold tabular-nums h-10 px-0"
              />
            </div>
            {partial && (
              <button type="button" onClick={() => setAmount(fullText)} className="mt-1 text-xs font-medium text-amber-700 hover:underline">
                Part payment · pay full {fmtMoney(Number(fullText), currency)}
              </button>
            )}
            {!partial && pay.equivalent(amt) && (
              <p className="mt-1 text-[11px] text-gray-500 tabular-nums">{pay.equivalent(amt)}</p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <PaymentCurrencyButtons pay={pay} />
            <PaymentRateField pay={pay} />
          </div>

          <div>
            <Label className="text-xs">Method</Label>
            <div className="mt-1 grid grid-cols-3 gap-2" role="radiogroup">
              {PAY_NOW_METHODS.map(({ key, label, Icon }) => {
                const on = key === method;
                return (
                  <button
                    key={key}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setMethod(key)}
                    className={`flex flex-col items-center gap-1 rounded-md border py-2.5 text-xs font-medium transition ${
                      on ? 'border-emerald-500 bg-emerald-50 text-emerald-800 ring-1 ring-emerald-500'
                         : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                  >
                    <Icon className="h-5 w-5" />
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <Input
            value={referenceNo}
            onChange={e => setReferenceNo(e.target.value)}
            placeholder="Reference (optional) — bank ref, cheque no…"
            maxLength={LEN.referenceNo}
          />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button
            autoFocus
            onClick={confirm}
            disabled={!valid || busy}
            className="bg-emerald-600 hover:bg-emerald-700 min-w-[180px]"
          >
            {busy ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <CheckCircle2 className="h-4 w-4 mr-1.5" />}
            Create & pay {valid ? fmtMoney(amt, currency) : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RecordPaymentDialog({
  invoice, onClose, onSaved,
}: {
  invoice: invoicesApi.Invoice;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  // Outstanding uses the ledger's net balance when available; falls
  // back to the simple total - paid otherwise. For a Credit Note the
  // chain net is negative (a refund is pending, e.g. AR=−$55), and
  // the natural default amount to refund is the absolute value of
  // that imbalance. For regular Invoice / Tax / DN rows the net is
  // positive (customer still owes) and the default is the positive
  // outstanding amount. Math.abs() covers both because the dialog's
  // amount field is unsigned — direction is picked by the toggle.
  const net = invoice.netBalance ?? (invoice.total - invoice.paidAmount);
  const isCn = invoice.kind === 'credit_note';
  const outstanding = isCn ? Math.abs(net) : Math.max(0, net);
  // Default direction depends on what's being settled:
  //   Credit Note  → debit  (we refund the customer)
  //   Debit Note   → credit (customer pays extra)
  //   Invoice      → credit (customer pays)
  // HR can still flip it via the toggle for unusual cases.
  const [direction, setDirection] = useState<paymentsApi.PaymentDirection>(
    invoice.kind === 'credit_note' ? 'debit' : 'credit'
  );
  // v-payment-rate — the payment starts in the company's primary
  // currency; the other one needs its own rate (see PaymentCurrencyFields).
  // The amount defaults to the outstanding in the chosen currency.
  const pay = usePaymentCurrency({ docCurrency: invoice.currency, docRate: invoice.exchangeRate });
  const currency = pay.currency;
  const [amount, setAmount] = useDefaultedPaymentAmount(outstanding, pay);
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  // Default to Bank transfer — most invoice payments land via PayWay
  // or a customer wire, so 'bank' matches the operator's typical
  // Record Payment intent. The picker still exposes Cash for
  // over-the-counter cases.
  const [method, setMethod] = useState<paymentsApi.PaymentMethod>('bank');
  const [referenceNo, setReferenceNo] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error('Amount must be greater than zero');
      return;
    }
    if (pay.rateError) {
      toast.error(pay.rateError);
      return;
    }
    setSaving(true);
    try {
      await paymentsApi.create({
        invoiceId: invoice.id,
        paymentDate,
        amount: amt,
        currency,
        exchangeRate: pay.exchangeRate,
        method,
        direction,
        referenceNo: referenceNo || undefined,
        notes: notes || undefined,
      });
      toast.success(direction === 'debit' ? 'Refund recorded' : 'Payment recorded');
      await onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to record payment');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record payment</DialogTitle>
          <DialogDescription>
            Against {invoice.invoiceNo} — outstanding {fmtMoney(outstanding, invoice.currency)}.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {/* Direction toggle — credit is the normal case (customer
              paid us); debit covers refunding a credit note (we paid
              the customer back). The signed sum feeds the invoice's
              net Paid total. */}
          <div className="space-y-1.5">
            <Label className="text-xs">Direction</Label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDirection('credit')}
                className={`flex items-center justify-center gap-2 px-3 py-2 rounded-md border text-sm transition-colors ${
                  direction === 'credit'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                    : 'border-gray-200 hover:bg-gray-50 text-gray-700'
                }`}
              >
                <span className="text-base leading-none">+</span> Credit · money in
              </button>
              <button
                type="button"
                onClick={() => setDirection('debit')}
                className={`flex items-center justify-center gap-2 px-3 py-2 rounded-md border text-sm transition-colors ${
                  direction === 'debit'
                    ? 'bg-red-50 border-red-300 text-red-700'
                    : 'border-gray-200 hover:bg-gray-50 text-gray-700'
                }`}
              >
                <span className="text-base leading-none">−</span> Debit · refund out
              </button>
            </div>
          </div>
          <div className="grid grid-cols-[1fr_120px] gap-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Amount *</Label>
              {/* Step / min track the currency — riel has no sub-units,
               *  so KHR amounts step by 1 and reject decimals; USD keeps
               *  the cents-grade 0.01 step. */}
              <NumericInput
                decimals={isWholeUnitCurrency(currency) ? 0 : 2}
                maxInt={12}
                value={amount}
                onChange={setAmount}
              />
              {pay.equivalent(Number(amount)) && (
                <p className="text-[11px] text-gray-500 tabular-nums">{pay.equivalent(Number(amount))}</p>
              )}
            </div>
            {/* Payment currency — the company's primary first; hidden
                when there is only one to pay in. */}
            <PaymentCurrencyButtons pay={pay} />
          </div>
          <PaymentRateField pay={pay} />
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Date</Label>
              <DateInput value={paymentDate || null} onChange={v => setPaymentDate(v ?? '')} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Method</Label>
              <Select value={method} onValueChange={v => setMethod(v as paymentsApi.PaymentMethod)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {/* KHQR sits at the top — it's what the PayWay push
                      auto-stamps and the operator's typical
                      Record-Payment path when the customer scanned
                      the invoice's QR code. */}
                  <SelectItem value="khqr">KHQR</SelectItem>
                  <SelectItem value="bank">Transfer</SelectItem>
                  <SelectItem value="cash">Cash</SelectItem>
                  <SelectItem value="card">Credit/Debit</SelectItem>
                  <SelectItem value="cheque">Cheque</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Reference number</Label>
            <Input value={referenceNo} onChange={e => setReferenceNo(e.target.value)} placeholder="Bank ref / cheque no / auth code" maxLength={LEN.referenceNo} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Notes</Label>
            <Textarea rows={2} value={notes} onChange={e => setNotes(e.target.value)} maxLength={LEN.longText} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving || !!pay.rateError}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
