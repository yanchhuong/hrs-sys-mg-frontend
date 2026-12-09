import { useEffect, useMemo, useState } from 'react';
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
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '../ui/select';
import {
  ListTable, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '../ui/table';
import {
  Plus, RefreshCw, Ban, Pencil, Eye, FileText, Settings, Trash2, Upload, FileSpreadsheet, Lock, Search,
} from 'lucide-react';
import { format as formatDateFns } from 'date-fns';
import { statusBadgeClass } from '../../utils/statusTones';
import { ListEmpty, ListError } from '../common/ListStates';
import { exportListToExcel } from '../../utils/excelExport';
import { toast } from 'sonner';
import { LEN } from '../../utils/validation';
import { SearchablePicker } from '../common/SearchablePicker';
import { NumericInput } from '../common/NumericInput';
import {
  PaymentCurrencyButtons, PaymentRateField, paymentRateText,
  useDefaultedPaymentAmount, usePaymentCurrency,
} from '../common/PaymentCurrencyFields';
import { convertAmount, primaryFirst } from '../../utils/currencyMath';
import { usePrimaryCurrency } from '../../hooks/usePrimaryCurrency';
import { AttachmentsPanel } from '../common/AttachmentsPanel';
import { DocAuditLine } from '../common/DocAuditLine';
import { AccountingSettingsDialog } from '../common/AccountingSettingsDialog';
import { BulkUploadReceiptsDialog } from '../common/BulkUploadReceiptsDialog';
import { Pagination } from '../common/Pagination';
import { DateInput } from '../common/DateInput';
import { TableRowsSkeleton } from '../common/LoadingSkeletons';
import { usePagination } from '../../hooks/usePagination';
import * as receiptsApi from '../../api/receipts';
import { consumeProfitLossNavIntent } from './ProfitLossReport';
import * as receiptPaymentsApi from '../../api/receiptPayments';
import * as cashAdvancesApi from '../../api/cashAdvances';
import * as vendorsApi from '../../api/vendors';
import * as currencyApi from '../../api/currencySettings';
import * as accountingSettingsApi from '../../api/accountingSettings';
import * as usersApi from '../../api/users';
import { Info } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip';
import { useAuth } from '../../context/AuthContext';
import { useDateFormat } from '../../context/DateFormatContext';
import { useI18n } from '../../i18n/I18nContext';
import { useConfirm } from '../../context/ConfirmContext';
import { formatCurrencyAmount, isWholeUnitCurrency } from '../../utils/format';
import { useOpenIntent } from '../../utils/openIntent';

/** Render an amount with the currency prefix: "$1,234.50",
 *  "៛ 17,488,013", "₩ 1,300". */
const fmtMoney = (n: number, currency: string): string => {
  // Consistent negative format across the app: "− $X" (leading minus
  // + unsigned amount), never "$-X". The Paid column in particular
  // shows signed values from credit-direction refunds; this keeps it
  // visually aligned with explicit "− {fmtMoney(positive)}" labels.
  return formatCurrencyAmount(n, currency);
};

/** V98 simplified the status set to Progress / Paid (+ Void). Legacy
 *  draft / issued values still appear in any unmigrated test data;
 *  the badge map collapses them to the Progress style so the UI
 *  reads consistently. */
const STATUS_BADGE_CLASS: Record<receiptsApi.ReceiptStatus, string> = {
  // App-wide palette (utils/statusTones). Legacy draft / issued read
  // as Progress, so they take the Progress tone too.
  pending:  statusBadgeClass('pending'),
  progress: statusBadgeClass('progress'),
  paid:     statusBadgeClass('paid'),
  void:     statusBadgeClass('void'),
  draft:    statusBadgeClass('progress'),
  issued:   statusBadgeClass('progress'),
};

/** Same rule the detail dialog's Edit button uses: anything not yet
 *  settled or voided is editable. The row pencil used to show only for
 *  the legacy draft / issued values, so progress / pending rows could
 *  never be edited from the list. */
const isReceiptEditable = (s: receiptsApi.ReceiptStatus) => s !== 'void' && s !== 'paid';

/** Local "today" as yyyy-MM-dd. toISOString() is UTC, which reads as
 *  yesterday before 07:00 in Cambodia (UTC+7). */
const todayLocal = () => formatDateFns(new Date(), 'yyyy-MM-dd');
/** Friendly label — collapses legacy draft / issued to "Progress" so
 *  the visible status matches the two-state mental model. */
const STATUS_LABEL: Record<receiptsApi.ReceiptStatus, string> = {
  pending:  'pending',
  progress: 'progress',
  paid:     'paid',
  void:     'void',
  draft:    'progress',
  issued:   'progress',
};

export function Receipts() {
  const { t } = useI18n();
  const { canView, canCreate, canUpdate } = useAuth();
  const { formatDate } = useDateFormat();
  const canAdd  = canCreate('receipt');
  const canEdit = canUpdate('receipt');

  const [rows, setRows] = useState<receiptsApi.Receipt[]>([]);
  const [vendors, setVendors] = useState<vendorsApi.Vendor[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  // Date-range filter — applied client-side. Defaults to empty so the
  // landing view shows every receipt; users pick a range to narrow.
  // Pagination bounds the scroll.
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<receiptsApi.Receipt | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  // A notification (or other page) can ask to open one record here.
  useOpenIntent('receipts', setDetailId);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [bulkUploadOpen, setBulkUploadOpen] = useState(false);
  // Receipt-scope Accountant settings — gates the Approvers picker
  // on the New-Receipt dialog via `settings.showApproval` (V175).
  // Refetched on mount; the settings dialog also pushes the fresh
  // row back through onSaved so a toggle change lands here without
  // a page reload.
  const [settings, setSettings] = useState<accountingSettingsApi.AccountingSettings>(
    accountingSettingsApi.defaultsFor('receipt'));
  useEffect(() => {
    accountingSettingsApi.get('receipt').then(setSettings).catch(() => {
      setSettings(accountingSettingsApi.defaultsFor('receipt'));
    });
  }, []);
  // Per-currency Paid totals for the visible page. Signed the same
  // as sumForReceipt (credit positive, debit negative — debit is the
  // typical "we paid the supplier" case; render flips the sign).
  const [paidByCurrency, setPaidByCurrency] = useState<Record<string, Partial<Record<string, number>>>>({});
  // v-primary-currency-everywhere — the Paid columns follow the
  // company's currencies, primary first (a won-only company gets one
  // "Paid (KRW)"), as on Invoices and Bills; a currency that still
  // holds payments on this page keeps its column.
  const listCompany = usePrimaryCurrency();
  const paidCurrencies = useMemo(() => {
    const out: string[] = [listCompany.primary];
    if (listCompany.secondary) out.push(listCompany.secondary);
    for (const id in paidByCurrency) {
      const m = paidByCurrency[id];
      for (const c in m) if (m[c] && !out.includes(c)) out.push(c);
    }
    return out.sort(primaryFirst(listCompany));
  }, [listCompany, paidByCurrency]);

  const load = async () => {
    if (!canView('receipt')) return;
    setLoading(true);
    setLoadError(null);
    try {
      const [rRes, vRes] = await Promise.all([
        receiptsApi.list({ size: 500 }),
        vendorsApi.list({ size: 500 }),
      ]);
      const list = rRes.content ?? [];
      setRows(list);
      setVendors(vRes.content ?? []);
      receiptPaymentsApi.totalsByCurrency(list.map(r => r.id))
        .then(setPaidByCurrency)
        .catch(() => setPaidByCurrency({}));
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to load expenses';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  // Cross-page nav intent from the P&L report — clicking an expense
  // Receipt row on ProfitLossReport stashes the receipt id in
  // sessionStorage and switches the sidebar view; we pop the intent
  // here and open the detail dialog on mount.
  useEffect(() => {
    const pending = consumeProfitLossNavIntent('receipt');
    if (pending) setDetailId(pending);
  }, []);

  const vendorById = useMemo(() => {
    const m = new Map<string, vendorsApi.Vendor>();
    vendors.forEach(v => m.set(v.id, v));
    return m;
  }, [vendors]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(r => {
      if (dateFrom && r.issueDate < dateFrom) return false;
      if (dateTo   && r.issueDate > dateTo)   return false;
      if (!q) return true;
      const vn = vendorById.get(r.vendorId)?.name?.toLowerCase() ?? '';
      return r.receiptNo.toLowerCase().includes(q)
        || vn.includes(q)
        || (r.taxId ?? '').toLowerCase().includes(q);
    });
  }, [rows, search, dateFrom, dateTo, vendorById]);

  const hasFilters = !!search.trim() || !!dateFrom || !!dateTo;
  const pagination = usePagination(filtered, 25);

  // Reset pagination to page 1 whenever a filter changes so HR
  // doesn't sit on a stale page after narrowing the results.
  useEffect(() => {
    pagination.goToPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateFrom, dateTo, search]);

  const openCreate = () => { setEditing(null); setFormOpen(true); };
  const openEdit   = (r: receiptsApi.Receipt) => { setEditing(r); setFormOpen(true); };

  return (
    <div className="space-y-6">
      <div className="page-header-strip">
        <h1 className="text-3xl font-bold">{t('nav.receipts')}</h1>
        <div className="flex items-center gap-2 shrink-0">
          <Button variant="outline" onClick={() => load()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          {canEdit && (
            <Button variant="outline" size="icon" onClick={() => setSettingsOpen(true)}
                    title="Expense settings">
              <Settings className="h-4 w-4" />
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() => exportListToExcel({
              filename: 'Expenses',
              sheetName: 'Expenses',
              columns: [
                { header: 'Expense No',   value: r => r.receiptNo,                                             width: 18 },
                { header: 'Issue Date',   value: r => r.issueDate,                                             width: 12 },
                { header: 'Vendor',       value: r => vendorById.get(r.vendorId)?.name ?? '',                 width: 30 },
                { header: 'Tax ID',       value: r => r.taxId ?? '',                                          width: 18 },
                { header: 'Supplier Type',value: r => r.supplierType === 'taxable_person' ? 'Taxable Person'
                                                    : r.supplierType === 'non_taxable'    ? 'Non-Taxable'
                                                    : r.supplierType === 'non_resident'   ? 'Non-Resident'
                                                    : (r.supplierType ?? ''),                                 width: 16 },
                { header: 'Currency',     value: r => r.currency,                                             width: 8  },
                { header: 'Exchange Rate',value: r => Number(r.exchangeRate ?? 1),                            width: 10 },
                { header: 'Amount',       value: r => Number(r.amount ?? 0),                                  width: 12 },
                { header: 'Tax Type',     value: r => r.taxType ?? '',                                       width: 10 },
                { header: 'Tax Amount',   value: r => Number(r.taxAmount ?? 0),                               width: 12 },
                { header: 'Paid',         value: r => Number(r.paidAmount ?? 0),                              width: 12 },
                { header: 'Status',       value: r => r.status,                                              width: 10 },
                { header: 'Notes',        value: r => r.notes ?? '',                                         width: 40 },
              ],
              rows: filtered,
            })}
            disabled={filtered.length === 0}
            size="icon"
            title="Download the current expense list as an Excel workbook"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
          </Button>
          {canAdd && (
            <Button
              variant="outline"
              onClick={() => setBulkUploadOpen(true)}
              title="Bulk upload expenses from an Excel workbook"
            >
              <Upload className="h-4 w-4 mr-1.5" /> Bulk Upload
            </Button>
          )}
          {canAdd && (
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4 mr-1.5" /> New Expense
            </Button>
          )}
        </div>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <div className="filter-strip">
            <div className="relative shrink-0">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400" />
              <Input
                placeholder="Search by expense no, vendor, tax id…"
                value={search}
                onChange={e => setSearch(e.target.value)}
                className="h-9 pl-7 w-64 text-sm"
              />
            </div>
            <Label className="text-xs text-gray-500 shrink-0">From</Label>
            <div className="shrink-0">
              <DateInput
                value={dateFrom || null}
                onChange={v => setDateFrom(v ?? '')}
                max={dateTo || undefined}
              />
            </div>
            <Label className="text-xs text-gray-500 shrink-0">To</Label>
            <div className="shrink-0">
              <DateInput
                value={dateTo || null}
                onChange={v => setDateTo(v ?? '')}
                min={dateFrom || undefined}
              />
            </div>
            {hasFilters && (
              <Button variant="ghost" size="sm" className="h-9 shrink-0"
                      onClick={() => { setSearch(''); setDateFrom(''); setDateTo(''); }}>
                Clear
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {loading && rows.length === 0 ? (
            <TableRowsSkeleton rows={8} columns={7} />
          ) : loadError && rows.length === 0 ? (
            <ListError message={loadError} onRetry={() => void load()} />
          ) : filtered.length === 0 ? (
            <ListEmpty noun="expenses" filtered={hasFilters} />
          ) : (
            <ListTable>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-44">Expense No</TableHead>
                  <TableHead>Vendor</TableHead>
                  <TableHead>Type of Supplier</TableHead>
                  <TableHead className="w-28">Date</TableHead>
                  <TableHead className="text-right w-32">Amount</TableHead>
                  <TableHead className="text-right w-32">Tax</TableHead>
                  {paidCurrencies.map(c => (
                    <TableHead key={c} className="text-right w-28">Paid ({c})</TableHead>
                  ))}
                  <TableHead className="w-24">Status</TableHead>
                  <TableHead className="w-40 text-right"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pagination.paginatedItems.map(r => {
                  const v = vendorById.get(r.vendorId);
                  return (
                    <TableRow key={r.id} className="hover:bg-gray-50">
                      <TableCell className="tabular-nums text-sm">{r.receiptNo}</TableCell>
                      <TableCell>{v?.name ?? <span className="text-gray-400">(unknown)</span>}</TableCell>
                      <TableCell className="capitalize text-sm">
                        {(receiptsApi.SUPPLIER_TYPES.find(s => s.key === r.supplierType)?.label) ?? r.supplierType}
                      </TableCell>
                      <TableCell className="text-sm">
                        {formatDate(r.issueDate)}
                        {/* v-doc-audit-line — creator / last editor */}
                        <DocAuditLine compact createdBy={r.createdByName} updatedBy={r.updatedByName} className="max-w-[180px]" />
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{fmtMoney(r.amount, r.currency)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtMoney(r.taxAmount, r.currency)}</TableCell>
                      {/* Per-currency Paid columns. Signed the same as
                       *  sumForReceipt — negative when we paid the
                       *  supplier (typical), positive on refunds. Each
                       *  column renders only its own currency; the other
                       *  shows a muted dash. Falls back to the legacy
                       *  paidAmount in the receipt's native currency
                       *  until the batched call resolves. */}
                      {(() => {
                        // Backend uses sale-side sign (credit positive).
                        // Receipts are purchases, so we negate here: a
                        // debit payment (money out to the vendor) renders
                        // as a positive Paid amount, a refund (credit)
                        // renders negative. Until the batched call
                        // resolves, the legacy paidAmount stands in, in
                        // the receipt's own currency.
                        const totals = paidByCurrency[r.id] ?? { [r.currency || 'USD']: r.paidAmount };
                        const render = (val: number, cur: string) => {
                          if (!val) return <span className="text-gray-300">—</span>;
                          return val < 0
                            ? `− ${fmtMoney(Math.abs(val), cur)}`
                            : fmtMoney(val, cur);
                        };
                        return (
                          <>
                            {paidCurrencies.map(c => (
                              <TableCell key={c} className="text-right tabular-nums">{render(-(totals[c] ?? 0), c)}</TableCell>
                            ))}
                          </>
                        );
                      })()}
                      <TableCell>
                        <Badge variant="outline" className={`capitalize ${STATUS_BADGE_CLASS[r.status]}`}>
                          {STATUS_LABEL[r.status] ?? r.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex gap-1 justify-end">
                          <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setDetailId(r.id)} title="View details">
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                          {canEdit && isReceiptEditable(r.status) && (
                            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => openEdit(r)} title="Edit">
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </ListTable>
          )}
          {filtered.length > 0 && (
            <Pagination
              currentPage={pagination.currentPage}
              totalPages={pagination.totalPages}
              onPageChange={pagination.goToPage}
              startIndex={pagination.startIndex}
              endIndex={pagination.endIndex}
              totalItems={pagination.totalItems}
            />
          )}
        </CardContent>
      </Card>

      <ReceiptFormDialog
        open={formOpen}
        onOpenChange={(o) => { setFormOpen(o); if (!o) setEditing(null); }}
        editing={editing}
        vendors={vendors}
        settings={settings}
        // Optimistic append so the freshly-created vendor is
        // available to subsequent picks without reloading the
        // whole receipts page. Background load() on save still
        // reconciles in case the server enriched the row.
        onVendorCreated={(v) => setVendors(prev => [...prev, v])}
        onSaved={async () => { setFormOpen(false); setEditing(null); await load(); }}
      />

      {detailId && (
        <ReceiptDetailDialog
          receiptId={detailId}
          vendors={vendors}
          canEdit={canEdit}
          onClose={() => setDetailId(null)}
          onChanged={() => { void load(); }}
          onEdit={openEdit}
        />
      )}

      {/* Tenant-wide Receipt settings (single Notes toggle + RCPT
          prefix + WHT tax-type list). Independent row from
          Invoice + Bill settings. */}
      <AccountingSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        scope="receipt"
        onSaved={setSettings}
      />

      <BulkUploadReceiptsDialog
        open={bulkUploadOpen}
        onOpenChange={setBulkUploadOpen}
        vendors={vendors}
        existingReceiptNos={rows.map(r => r.receiptNo).filter(Boolean)}
        onImported={() => { void load(); }}
      />
    </div>
  );
}

/* -------------------------------------------------------------------- */
/* Create / edit dialog                                                 */
/* -------------------------------------------------------------------- */

function ReceiptFormDialog({
  open, onOpenChange, editing, vendors, settings, onVendorCreated, onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  editing: receiptsApi.Receipt | null;
  vendors: vendorsApi.Vendor[];
  /** Receipt-scope settings — gates the Approvers picker on create. */
  settings: accountingSettingsApi.AccountingSettings;
  /** Called after the picker's inline "+ Create" flow mints a new
   *  vendor — parent appends it to the master list so it stays
   *  pickable in subsequent dialog opens. */
  onVendorCreated?: (v: vendorsApi.Vendor) => void;
  onSaved: () => Promise<void> | void;
}) {
  const isEdit = !!editing;
  const { canCreate } = useAuth();
  const [savedReceiptId, setSavedReceiptId] = useState<string | null>(null);
  const [receiptNo, setReceiptNo] = useState('');
  const [vendorId, setVendorId] = useState('');
  const [issueDate, setIssueDate] = useState(todayLocal);
  const [supplierType, setSupplierType] = useState<receiptsApi.SupplierType>('taxable_person');
  const [taxId, setTaxId] = useState('');
  const [currency, setCurrency] = useState('USD');
  // Tenant currency settings (V166). Drives the picker options + the
  // default currency / exchange rate for fresh receipts, plus the
  // visibility of the exchange-rate field (hidden when the receipt's
  // currency matches the secondary — no meaningful conversion).
  // Read through usePrimaryCurrency — open to every signed-in user,
  // where the full settings need settings:view and a 403 used to leave
  // a riel / won company's receipt in USD. A Settings > Currency save
  // in this tab reaches the hook at once.
  const companyCcy = usePrimaryCurrency();
  const currencySettings = useMemo(() => (companyCcy.known
    ? { primaryCurrency: companyCcy.primary, secondaryCurrency: companyCcy.secondary, secondaryRate: companyCcy.rate }
    : null), [companyCcy.known, companyCcy.primary, companyCcy.secondary, companyCcy.rate]);
  /** The company's rate for a fresh receipt — none at a one-currency
   *  company, which has nothing to convert to. */
  const companyRateText = currencySettings?.secondaryCurrency && currencySettings.secondaryRate
    ? String(currencySettings.secondaryRate) : '';
  // V-bill-receipt-purpose — load tenant's prior purposes each
  // time the dialog opens so freshly-typed ones show up as one-
  // click options in the picker.
  useEffect(() => {
    if (!open) return;
    receiptsApi.listPurposes().then(setPurposeOptions).catch(() => setPurposeOptions([]));
  }, [open]);
  // The company's currencies, plus the receipt's own when it is in one
  // the company no longer uses (editing an older receipt).
  const currencyOptions = useMemo(() => {
    const out: string[] = [];
    for (const c of [currencySettings?.primaryCurrency, currencySettings?.secondaryCurrency, currency]) {
      if (c && !out.includes(c)) out.push(c);
    }
    return out;
  }, [currencySettings, currency]);
  const [exchangeRate, setExchangeRate] = useState('');
  const [amount, setAmount] = useState('0');
  const [taxType, setTaxType] = useState<receiptsApi.ReceiptTaxType | ''>('');
  const [notes, setNotes] = useState('');
  /** V-bill-receipt-purpose — controlled by the receipt-scope
   *  `showPurpose` toggle in Accountant Settings. Same shape as
   *  Invoice/Bill's picker. */
  const [purpose, setPurpose] = useState('');
  const [purposeOptions, setPurposeOptions] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  // Chain-approver picker state (V172, Phase 3b).
  const [users, setUsers] = useState<usersApi.User[]>([]);
  const [approver1, setApprover1] = useState('');
  const [approver2, setApprover2] = useState('');
  const [approver3, setApprover3] = useState('');

  // Reset / seed when dialog opens
  useEffect(() => {
    if (!open) return;
    if (editing) {
      setSavedReceiptId(editing.id);
      setReceiptNo(editing.receiptNo);
      setVendorId(editing.vendorId);
      setIssueDate(editing.issueDate);
      setSupplierType(editing.supplierType);
      setTaxId(editing.taxId ?? '');
      setCurrency(editing.currency);
      setExchangeRate(String(editing.exchangeRate));
      setAmount(String(editing.amount));
      setTaxType((editing.taxType ?? '') as any);
      setNotes(editing.notes ?? '');
      setPurpose(editing.purpose ?? '');
    } else {
      setSavedReceiptId(null);
      receiptsApi.nextNumber().then(r => setReceiptNo(r.receiptNo)).catch(() => setReceiptNo(''));
      setVendorId('');
      setIssueDate(todayLocal());
      setSupplierType('taxable_person');
      setTaxId('');
      setCurrency(currencySettings?.primaryCurrency ?? 'USD');
      setExchangeRate(companyRateText);
      setAmount('0');
      setTaxType('');
      setNotes('');
      setPurpose('');
      setApprover1('');
      setApprover2('');
      setApprover3('');
    }
  }, [open, editing]);

  // Users list feeds the Approver dropdowns — only fetched for new
  // receipts AND when Show Approval is on (V175). 403 silently →
  // empty picker; operator can still save without approvers.
  useEffect(() => {
    if (!open || editing || !settings.showApproval) return;
    void (async () => {
      try {
        const res = await usersApi.list({ size: 500 });
        setUsers(res.data ?? []);
      } catch {
        setUsers([]);
      }
    })();
  }, [open, editing, settings.showApproval]);

  // Follow-up sync: when the tenant currency settings arrive AFTER
  // the reset effect above ran (network race on first open), pin the
  // form's currency + exchange rate to the tenant defaults. Skip in
  // edit mode (row's own currency wins).
  useEffect(() => {
    if (!open || editing || !currencySettings) return;
    setCurrency(currencySettings.primaryCurrency);
    setExchangeRate(companyRateText);
  }, [open, editing, currencySettings, companyRateText]);

  // Pre-fill Tax ID from vendor TIN on first pick (or vendor change),
  // but only when the user hasn't typed something custom in.
  useEffect(() => {
    if (!vendorId) return;
    const v = vendors.find(x => x.id === vendorId);
    if (v?.tin && (taxId === '' || taxId === undefined)) {
      setTaxId(v.tin);
    }
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [vendorId]);

  const amountNum = Number(amount) || 0;
  const taxRate = taxType ? receiptsApi.RECEIPT_TAX_TYPE_BY_KEY[taxType]?.rate ?? 0 : 0;
  const computedTax = taxType ? +(amountNum * taxRate / 100).toFixed(2) : 0;

  const validate = (): boolean => {
    if (!vendorId) { toast.error('Vendor is required'); return false; }
    if (!amount || isNaN(Number(amount))) { toast.error('Amount must be a number'); return false; }
    if (!(Number(amount) > 0)) { toast.error('Amount must be more than 0'); return false; }
    return true;
  };

  const buildPayload = (): receiptsApi.ReceiptRequest => {
    // Chain approvers — ordered, dedup, drop blanks. Only sent on
    // create; update ignores the field server-side.
    const orderedApprovers: string[] = [];
    const seen = new Set<string>();
    for (const raw of [approver1, approver2, approver3]) {
      const v = raw?.trim();
      if (!v || seen.has(v)) continue;
      seen.add(v);
      orderedApprovers.push(v);
    }
    return {
      receiptNo: receiptNo.trim() || undefined,
      vendorId,
      issueDate,
      supplierType,
      taxId: taxId.trim() || undefined,
      currency: currency.trim().toUpperCase(),
      // A one-currency company has no rate: send none rather than a
      // made-up 4100 (the server keeps what it has).
      exchangeRate: currencySettings?.secondaryCurrency
        ? (Number(exchangeRate) || 0)
        : (Number(exchangeRate) || undefined),
      amount: amountNum,
      taxType: taxType || '',
      taxAmount: computedTax,
      notes: notes.trim() || undefined,
      // V-bill-receipt-purpose — blank-to-undefined normalisation.
      purpose: purpose.trim() || undefined,
      ...(isEdit ? {} : { approverUserIds: orderedApprovers.length > 0 ? orderedApprovers : undefined }),
    };
  };

  const submit = async () => {
    if (!validate()) return;
    setSaving(true);
    try {
      if (isEdit && editing) {
        await receiptsApi.update(editing.id, buildPayload());
        toast.success(`${editing.receiptNo} updated`);
      } else {
        const created = await receiptsApi.create(buildPayload());
        setSavedReceiptId(created.id);
        toast.success(`Expense ${created.receiptNo} created`);
      }
      await onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to save expense');
    } finally {
      setSaving(false);
    }
  };

  /** Save as Draft + reset the form so the bookkeeper can chain
   *  entries. Receipts always land on Draft from this dialog —
   *  promotion to Issued happens later from the row's View Details
   *  popup. */
  const submitAndNew = async () => {
    if (!validate()) return;
    setSaving(true);
    try {
      const created = await receiptsApi.create(buildPayload());
      toast.success(`Expense ${created.receiptNo} created`);
      // Reset the bits that change per row; keep vendor + currency
      // + dates so chaining stays fast.
      setSavedReceiptId(null);
      receiptsApi.nextNumber().then(r => setReceiptNo(r.receiptNo)).catch(() => setReceiptNo(''));
      setAmount('0');
      setTaxType('');
      setNotes('');
      setPurpose('');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to create expense');
    } finally {
      setSaving(false);
    }
  };

  /** Save as Draft + close the dialog. Same workflow as Create
   *  draft; offered as a left-side action for the common "save and
   *  move on" case so HR's thumb doesn't have to travel. */
  const submitAndClose = async () => {
    if (!validate()) return;
    setSaving(true);
    try {
      const created = await receiptsApi.create(buildPayload());
      toast.success(`Expense ${created.receiptNo} created`);
      await onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to create expense');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? `Edit ${editing?.receiptNo}` : 'New Expense'}</DialogTitle>
          <DialogDescription className="sr-only">Expense form</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Expense No</Label>
              <Input value={receiptNo} onChange={e => setReceiptNo(e.target.value)}
                     className="tabular-nums" maxLength={LEN.docNo} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Date <span className="text-red-500">*</span></Label>
              <DateInput value={issueDate || null} onChange={v => setIssueDate(v ?? '')} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Vendor *</Label>
            <SearchablePicker
              value={vendorId}
              onChange={setVendorId}
              placeholder="Pick vendor"
              options={vendors.map(v => ({
                value: v.id,
                label: v.name,
                searchKey: `${v.name} ${v.phone ?? ''} ${v.tin ?? ''}`,
              }))}
              // Inline-create: typing a name not in the list shows
              // a "Create '{name}'" item. Defaults the new vendor to
              // type=individual since that's the lighter form
              // (business needs TIN + representative which the
              // operator should fill in via the Vendors page later).
              createLabel={(q) => `+ Create vendor "${q}"`}
              // Inline vendor create = POST /vendors → vendor:create.
              onCreate={canCreate('vendor') ? async (label) => {
                try {
                  const v = await vendorsApi.create({ type: 'individual', name: label });
                  onVendorCreated?.(v);
                  toast.success(`Vendor "${v.name}" created`);
                  return { value: v.id, label: v.name, searchKey: v.name };
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : 'Create vendor failed');
                  throw e;
                }
              } : undefined}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Type of Supplier *</Label>
              <Select value={supplierType} onValueChange={v => setSupplierType(v as receiptsApi.SupplierType)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {receiptsApi.SUPPLIER_TYPES.map(s => (
                    <SelectItem key={s.key} value={s.key}>{s.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Tax ID</Label>
              <Input value={taxId} onChange={e => setTaxId(e.target.value)}
                     placeholder="E/K/L000-000000000 if in Cambodia" maxLength={LEN.taxId} />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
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
                a secondary currency AND it differs from the receipt's
                selected currency. */}
            {currencySettings?.secondaryCurrency && currency !== currencySettings.secondaryCurrency && (
              <div className="space-y-1.5">
                {/* v-numeric-input-common — right-aligned label +
                    NumericInput with digit mask and comma-on-blur,
                    same as Invoice / Bill. */}
                <Label className="text-xs block text-right">
                  Exchange rate ({currencySettings.secondaryCurrency} per 1 {currency || 'USD'})
                </Label>
                <NumericInput
                  value={exchangeRate}
                  onChange={setExchangeRate}
                  decimals={4}
                />
              </div>
            )}
            <div className="space-y-1.5">
              <Label className="text-xs block text-right">Amount *</Label>
              <NumericInput
                value={amount}
                onChange={setAmount}
                decimals={2}
              />
            </div>
          </div>

          {/* v-receipt-tax-amount-removed — the standalone Tax Amount
              cell used to sit next to Withholding Tax showing the
              auto-computed value (disabled). Redundant: the WHT rate
              label already shows the computed money on the same line
              ("@ 15% → $12.34"), and the summary card at the bottom
              of the dialog also shows it. Withholding Tax dropdown
              now takes the full row; the label carries the auto-
              computed value inline. */}
          <div className="space-y-1.5">
            <Label className="text-xs">
              Withholding Tax
              {taxType && (
                <span className="text-[10px] text-gray-400 ml-1">
                  @ {taxRate}% → {fmtMoney(computedTax, currency)}
                </span>
              )}
            </Label>
            <Select value={taxType || '_none'}
                    onValueChange={v => setTaxType(v === '_none' ? '' : v as receiptsApi.ReceiptTaxType)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="_none">— None —</SelectItem>
                {receiptsApi.RECEIPT_TAX_TYPES.map(t => (
                  <SelectItem key={t.key} value={t.key}>{t.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* V-bill-receipt-purpose — Purpose picker above Notes.
              Same SearchablePicker pattern the Invoice/Bill forms
              use: existing purposes as one-click options; a novel
              value falls through to the inline "Create" affordance.
              Gated on the receipt-scope `showPurpose` toggle. */}
          {settings.showPurpose && (
            <div className="space-y-1.5">
              <Label className="text-xs">Purpose</Label>
              <SearchablePicker
                value={purpose}
                onChange={setPurpose}
                placeholder='Pick or type a purpose — e.g. "Client entertainment"'
                searchPlaceholder="Search or type a new purpose…"
                emptyResultsLabel="No match — type a new purpose to add."
                createLabel={q => `Add "${q}" as a new purpose`}
                onCreate={async label => {
                  const trimmed = label.trim();
                  setPurposeOptions(prev =>
                    prev.includes(trimmed) ? prev : [...prev, trimmed].sort(),
                  );
                  return { value: trimmed, label: trimmed };
                }}
                options={purposeOptions.map(p => ({ value: p, label: p }))}
              />
            </div>
          )}

          <div className="space-y-1.5">
            <Label className="text-xs">Notes</Label>
            <Textarea rows={2} value={notes} onChange={e => setNotes(e.target.value)}
                      placeholder="Internal memo" maxLength={LEN.longText} />
          </div>

          {/* Chain approvers — manual-assign chain (V172, Phase 3b).
              Only shown on create AND when Show Approval is on in
              Expense Settings (V175). */}
          {!isEdit && settings.showApproval && (
            <div className="space-y-2 rounded-md border border-dashed border-gray-200 p-3 bg-gray-50/40">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Label className="text-xs font-medium">Approvers (optional, ordered — up to {settings.approverCount ?? 3})</Label>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        className="text-gray-400 hover:text-gray-600"
                        aria-label="Approvers help"
                      >
                        <Info className="h-3 w-3" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="right" className="max-w-xs">
                      Leave blank to skip approval. Otherwise the expense waits until each picked approver acts, in order.
                    </TooltipContent>
                  </Tooltip>
                </div>
                {(approver1 || approver2 || approver3) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-[11px] text-gray-500"
                    onClick={() => { setApprover1(''); setApprover2(''); setApprover3(''); }}
                    type="button"
                  >
                    Clear
                  </Button>
                )}
              </div>
              {[
                { label: '1st', value: approver1, set: setApprover1 },
                { label: '2nd', value: approver2, set: setApprover2 },
                { label: '3rd', value: approver3, set: setApprover3 },
              ].slice(0, settings.approverCount ?? 3).map((slot, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <span className="text-[11px] text-gray-500 w-6 shrink-0">{slot.label}</span>
                  <div className="flex-1">
                    <SearchablePicker
                      value={slot.value}
                      onChange={slot.set}
                      placeholder="— none —"
                      emptyLabel="— none —"
                      searchPlaceholder="Search users by name, email, or role…"
                      options={users
                        .filter(u => u.isActive)
                        .filter(u => u.id !== approver1 || slot.value === approver1)
                        .filter(u => u.id !== approver2 || slot.value === approver2)
                        .filter(u => u.id !== approver3 || slot.value === approver3)
                        .map(u => ({
                          value: u.id,
                          // V140 — prefer the display name; null falls
                          // back to email, same precedence User.name's
                          // own doc comment declares.
                          label: u.name || u.email,
                          secondary: u.role,
                          searchKey: `${u.name ?? ''} ${u.email} ${u.role}`,
                        }))}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Attachments — once the receipt has been saved (or in
              edit mode), the panel lights up. Pre-save creates show
              a hint and disable upload. */}
          <div className="border-t pt-3">
            <AttachmentsPanel docType="receipt" docId={savedReceiptId} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          {/* All three save paths create the expense in its open
              (Progress) state; it is settled from View Details. */}
          <Button onClick={submit} disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
          {!isEdit && (
            <>
              <Button variant="outline" onClick={submitAndNew} disabled={saving}
                      title="Save and reset the form for the next entry">
                {saving ? 'Saving…' : 'Save & New'}
              </Button>
              <Button variant="outline" onClick={submitAndClose} disabled={saving}
                      title="Save and close the dialog">
                {saving ? 'Saving…' : 'Save & Close'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------- */
/* Detail dialog                                                        */
/* -------------------------------------------------------------------- */

function ReceiptDetailDialog({
  receiptId, vendors, canEdit, onClose, onChanged, onEdit,
}: {
  receiptId: string;
  vendors: vendorsApi.Vendor[];
  canEdit: boolean;
  onClose: () => void;
  onChanged: () => void;
  onEdit: (r: receiptsApi.Receipt) => void;
}) {
  const { formatDate } = useDateFormat();
  const confirm = useConfirm();
  const [receipt, setReceipt] = useState<receiptsApi.Receipt | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    try { setReceipt(await receiptsApi.get(receiptId)); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Failed to load expense'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [receiptId]);

  const doAction = async (label: string, fn: () => Promise<receiptsApi.Receipt>) => {
    setBusy(true);
    try {
      setReceipt(await fn());
      toast.success(label);
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Action failed');
    } finally { setBusy(false); }
  };

  const vendor = receipt ? vendors.find(v => v.id === receipt.vendorId) : undefined;

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-start justify-between gap-3">
            <div>
              <DialogTitle className="tabular-nums">{receipt?.receiptNo ?? 'Expense'}</DialogTitle>
              <DialogDescription className="flex items-center gap-2 mt-1">
                {loading || !receipt ? (
                  <span className="text-xs text-gray-500">Loading…</span>
                ) : (
                  <>
                    <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200">
                      <FileText className="h-3 w-3 mr-1" /> Expense
                    </Badge>
                    <Badge variant="outline" className={`capitalize ${STATUS_BADGE_CLASS[receipt.status]}`}>
                      {STATUS_LABEL[receipt.status] ?? receipt.status}
                    </Badge>
                    <span className="text-xs text-gray-500">{formatDate(receipt.issueDate)}</span>
                  </>
                )}
              </DialogDescription>
              {/* v-doc-audit-line — creator / last editor under the meta row */}
              {receipt && (
                <DocAuditLine createdBy={receipt.createdByName} updatedBy={receipt.updatedByName} className="mt-1" />
              )}
            </div>
            {receipt && (
              <div className="flex gap-1.5 mr-8">
                {/* Progress is the active editable state; Paid is the
                    settled terminal (read-only). Void is destructive
                    cancellation. The legacy Issue button is gone — the
                    receipt is already in progress on creation. */}
                {canEdit && receipt.status !== 'void' && receipt.status !== 'paid' && (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => onEdit(receipt)}>
                    <Pencil className="h-3.5 w-3.5 mr-1" /> Edit
                  </Button>
                )}
                {canEdit && receipt.status !== 'void' && (
                  <Button size="sm" variant="outline" disabled={busy}
                          className="text-red-600 border-red-200 hover:bg-red-50"
                          onClick={async () => {
                            const ok = await confirm({
                              title: `Void ${receipt.receiptNo}?`,
                              message: 'A voided expense is kept for audit but can no longer be edited or paid.',
                              confirmLabel: 'Void',
                              variant: 'destructive',
                            });
                            if (!ok) return;
                            void doAction('Expense voided', () => receiptsApi.voidReceipt(receipt.id));
                          }}>
                    <Ban className="h-3.5 w-3.5 mr-1" /> Void
                  </Button>
                )}
              </div>
            )}
          </div>
        </DialogHeader>

        {loading || !receipt ? (
          <TableRowsSkeleton rows={4} columns={4} />
        ) : (
          <div className="space-y-4">
            {/* Fixed-width label column keeps each value next to its
                label instead of stretched across the dialog. */}
            <div className="grid grid-cols-[160px_1fr] gap-x-4 gap-y-1 text-sm">
              <div className="text-gray-500">Vendor</div>
              <div>{vendor?.name ?? <span className="text-gray-400">(unknown)</span>}</div>
              <div className="text-gray-500">Type of Supplier</div>
              <div>
                {(receiptsApi.SUPPLIER_TYPES.find(s => s.key === receipt.supplierType)?.label) ?? receipt.supplierType}
              </div>
              <div className="text-gray-500">Tax ID</div>
              <div className="tabular-nums">{receipt.taxId || <span className="text-gray-400">—</span>}</div>
              <div className="text-gray-500">Currency</div>
              <div>{receipt.currency}</div>
              <div className="text-gray-500">Amount</div>
              <div className="tabular-nums">{fmtMoney(receipt.amount, receipt.currency)}</div>
              <div className="text-gray-500">Withholding Tax</div>
              <div>
                {receipt.taxType && receiptsApi.RECEIPT_TAX_TYPE_BY_KEY[receipt.taxType]
                  ? receiptsApi.RECEIPT_TAX_TYPE_BY_KEY[receipt.taxType].label
                  : <span className="text-gray-400 italic">None</span>}
              </div>
              <div className="text-gray-500">Tax Amount</div>
              <div className="tabular-nums">{fmtMoney(receipt.taxAmount, receipt.currency)}</div>
            </div>

            {receipt.notes && (
              <div className="bg-slate-50 rounded-md p-3 text-sm">
                <div className="text-xs text-gray-500 mb-1">Notes</div>
                <div className="whitespace-pre-wrap">{receipt.notes}</div>
              </div>
            )}

            <div className="border-t pt-3">
              <ReceiptPaymentsPanel
                receiptId={receipt.id}
                receiptAmount={receipt.amount}
                receiptCurrency={receipt.currency}
                receiptExchangeRate={receipt.exchangeRate}
                readOnly={receipt.status === 'void' || !canEdit}
              />
            </div>

            <div className="border-t pt-3">
              <AttachmentsPanel docType="receipt" docId={receipt.id}
                                readOnly={receipt.status === 'void' || !canEdit} />
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------- */
/* Payments panel — embedded in the Receipt detail dialog               */
/* -------------------------------------------------------------------- */

function ReceiptPaymentsPanel({
  receiptId, receiptAmount, receiptCurrency, receiptExchangeRate, readOnly,
}: {
  receiptId: string;
  receiptAmount: number;
  receiptCurrency: string;
  /** KHR per 1 USD, from the expense itself — converts payments made
   *  in the other currency before they're summed (same rule as the
   *  Invoice detail's Received / Remain). */
  receiptExchangeRate?: number | null;
  readOnly: boolean;
}) {
  const { formatDate } = useDateFormat();
  const confirm = useConfirm();
  const [rows, setRows] = useState<receiptPaymentsApi.ReceiptPayment[]>([]);
  const [loading, setLoading] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  // Status of every distinct cash advance funding a payment on this
  // receipt — a payment can no longer be removed once its advance has
  // been settled (the settlement already reconciled against whatever
  // payments existed at that moment; deleting one afterwards would
  // silently desync the live balance from the transaction that already
  // posted). Mirrors the same rule ReceiptPaymentService.delete() now
  // enforces server-side.
  const [advanceStatusById, setAdvanceStatusById] = useState<Record<string, string>>({});

  const load = async () => {
    setLoading(true);
    try {
      const paid = await receiptPaymentsApi.listForReceipt(receiptId);
      setRows(paid);
      const advanceIds = Array.from(new Set(
        paid.filter(r => r.method === 'cash_advance' && r.cashAdvanceId).map(r => r.cashAdvanceId!),
      ));
      if (advanceIds.length > 0) {
        const statuses = await Promise.all(advanceIds.map(id =>
          cashAdvancesApi.get(id).then(a => [id, a.status] as const).catch(() => [id, ''] as const),
        ));
        setAdvanceStatusById(Object.fromEntries(statuses));
      } else {
        setAdvanceStatusById({});
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to load payments');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [receiptId]);

  // Purchase-side convention: a debit payment (we paid the vendor)
  // counts as a positive contribution toward fulfilling the receipt,
  // a credit payment (vendor refund) reduces it. This inverts the
  // backend's sale-side sign (credit-positive) so the Remain math
  // works the way an operator expects: receiptAmount − sumPaid.
  // Payments can be in USD or KHR; convert each into the expense's own
  // currency before summing — adding riel to dollars made Paid/Remain
  // nonsense (e.g. $40 + ៛164,000 = "$164,040 paid").
  // v-payment-rate — each payment at its own rate when it has one,
  // else the expense's saved rate (the server's rule).
  const toReceiptCurrency = (amt: number, cur: string, rowRate?: number | null): number =>
    convertAmount(amt, cur, receiptCurrency,
      rowRate && rowRate > 0 ? rowRate : receiptExchangeRate) ?? 0;
  const paid = rows.reduce((s, r) => {
    const v = toReceiptCurrency(r.amount, r.currency, r.exchangeRate);
    return s + (r.direction === 'debit' ? v : -v);
  }, 0);
  const remain = receiptAmount - paid;

  const handleDelete = async (id: string) => {
    if (!(await confirm({ title: 'Delete this payment?', variant: 'destructive', confirmLabel: 'Delete' }))) return;
    try {
      await receiptPaymentsApi.remove(id);
      toast.success('Payment deleted');
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to delete');
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-medium">
          <FileText className="h-4 w-4 text-gray-500" /> Payments
          {rows.length > 0 && (
            <span className="text-xs text-gray-500">({rows.length})</span>
          )}
        </div>
        {!readOnly && (
          <Button size="sm" variant="outline" onClick={() => setAddOpen(true)}>
            <Plus className="h-3.5 w-3.5 mr-1.5" /> Record Payment
          </Button>
        )}
      </div>

      {/* Tiny ledger strip — Receipt amount, what's been paid, what's
          left. Helps spot half-paid receipts without doing arithmetic. */}
      <div className="grid grid-cols-3 gap-3 text-xs">
        <div className="bg-slate-50 rounded p-2">
          <div className="text-gray-500">Expense amount</div>
          <div className="tabular-nums">{fmtMoney(receiptAmount, receiptCurrency)}</div>
        </div>
        <div className="bg-slate-50 rounded p-2">
          <div className="text-gray-500">Paid</div>
          <div className="tabular-nums">{fmtMoney(paid, receiptCurrency)}</div>
        </div>
        <div className="bg-slate-50 rounded p-2">
          <div className="text-gray-500">Remain</div>
          <div className={`tabular-nums ${remain > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
            {fmtMoney(remain, receiptCurrency)}
          </div>
        </div>
      </div>

      {loading && rows.length === 0 ? (
        <TableRowsSkeleton rows={2} columns={5} />
      ) : rows.length === 0 ? (
        <p className="text-xs text-gray-400 italic">No payments yet.</p>
      ) : (
        <ListTable className="max-h-[60vh]">
          <TableHeader>
            <TableRow>
              <TableHead className="w-28">Date</TableHead>
              <TableHead className="w-24">Method</TableHead>
              <TableHead>Reference</TableHead>
              <TableHead className="w-20">Direction</TableHead>
              <TableHead className="w-20">Currency</TableHead>
              <TableHead className="text-right w-28">Amount</TableHead>
              {!readOnly && <TableHead className="w-10"></TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(r => {
              const advanceStatus = r.cashAdvanceId ? advanceStatusById[r.cashAdvanceId] : undefined;
              const locked = r.method === 'cash_advance' && advanceStatus === 'settled';
              return (
              <TableRow key={r.id}>
                <TableCell className="text-xs">{formatDate(r.paymentDate)}</TableCell>
                <TableCell className="text-xs capitalize">
                  {/* "khqr" is an initialism, not a word — keep it
                      uppercase instead of the {@code capitalize}
                      transform turning it into "Khqr". */}
                  {r.method === 'khqr' ? 'KHQR' : r.method?.replace(/_/g, ' ')}
                </TableCell>
                <TableCell className="text-xs text-gray-500">{r.referenceNo || '—'}</TableCell>
                <TableCell className="text-xs">
                  <Badge variant="outline" className={r.direction === 'debit'
                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'}>
                    {r.direction === 'debit' ? '− Out' : '+ In'}
                  </Badge>
                </TableCell>
                {/* Currency badge + single Amount cell. Row sign / color
                 *  follow the existing direction rule (debit = rose, credit
                 *  = emerald). */}
                <TableCell>
                  <Badge variant="outline" className="tabular-nums text-[10px]">{r.currency}</Badge>
                </TableCell>
                <TableCell className={`text-right tabular-nums text-xs ${r.direction === 'debit' ? 'text-rose-600' : 'text-emerald-700'}`}>
                  {`${r.direction === 'debit' ? '−' : ''}${fmtMoney(r.amount, r.currency)}`}
                  {paymentRateText(r.exchangeRate) && (
                    <div className="text-[10px] text-gray-400 font-normal">{paymentRateText(r.exchangeRate)}</div>
                  )}
                </TableCell>
                {!readOnly && (
                  <TableCell className="text-right">
                    {locked ? (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="inline-flex h-7 w-7 items-center justify-center text-gray-300">
                            <Lock className="h-3.5 w-3.5" />
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>
                          This cash advance is already settled — the payment can no longer be removed.
                        </TooltipContent>
                      </Tooltip>
                    ) : (
                      <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-red-600"
                              onClick={() => handleDelete(r.id)} title="Delete">
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </TableCell>
                )}
              </TableRow>
              );
            })}
          </TableBody>
        </ListTable>
      )}

      <RecordReceiptPaymentDialog
        // Fresh state on every open (currency, rate, amount defaults).
        key={addOpen ? 'open' : 'shut'}
        open={addOpen}
        onOpenChange={setAddOpen}
        receiptId={receiptId}
        defaultAmount={Math.max(0, remain)}
        currency={receiptCurrency}
        docRate={receiptExchangeRate ?? null}
        onSaved={() => { setAddOpen(false); void load(); }}
      />
    </div>
  );
}

function RecordReceiptPaymentDialog({
  open, onOpenChange, receiptId, defaultAmount, currency, docRate, onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  receiptId: string;
  /** What is left on the expense, in its own currency. */
  defaultAmount: number;
  /** The expense's currency. */
  currency: string;
  /** The expense's saved exchange rate. */
  docRate?: number | null;
  onSaved: () => void;
}) {
  const [paymentDate, setPaymentDate] = useState(todayLocal);
  // v-payment-rate — the rail the cashier actually paid in starts on the
  // company's primary; the other currency needs its own rate. The
  // amount defaults to what is left, in the chosen currency.
  const pay = usePaymentCurrency({ docCurrency: currency, docRate });
  const payCurrency = pay.currency;
  const [amount, setAmount] = useDefaultedPaymentAmount(Math.max(0, defaultAmount), pay);
  // Default to Bank transfer — matches the Invoice- and Bill-side
  // Record Payment defaults; cash is still one click away.
  const [method, setMethod] = useState<receiptPaymentsApi.PaymentMethod>('bank');
  // Receipts are typically money out (we paid the supplier and now
  // record the WHT receipt against it), so debit is the natural
  // default — saves HR from changing it on every save.
  const [direction, setDirection] = useState<receiptPaymentsApi.PaymentDirection>('debit');
  const [referenceNo, setReferenceNo] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  /** Open Cash Advances available to fund this payment — surfaced
   *  in a second dropdown that only appears when method is
   *  'cash_advance' (V160). Loaded lazily the first time the dialog
   *  opens so the receipt page paint isn't blocked. */
  const [openAdvances, setOpenAdvances] = useState<cashAdvancesApi.CashAdvance[]>([]);
  const [cashAdvanceId, setCashAdvanceId] = useState('');
  const selectedAdvance = openAdvances.find(a => a.id === cashAdvanceId);

  useEffect(() => {
    if (!open) return;
    setPaymentDate(todayLocal());
    setMethod('bank');
    setDirection('debit');
    setReferenceNo('');
    setNotes('');
    setCashAdvanceId('');
    // Pull disbursed + partially-settled advances so the picker has
    // something to show the moment the operator switches Method to
    // Cash Advance. Fetch both states in parallel (no /open shortcut
    // endpoint yet); silent on failure — the dropdown just stays
    // empty and the operator sees the helper text.
    void (async () => {
      try {
        const [a, b] = await Promise.all([
          cashAdvancesApi.list({ status: 'disbursed', size: 200 }),
          cashAdvancesApi.list({ status: 'partially_settled', size: 200 }),
        ]);
        setOpenAdvances([...(a.content ?? []), ...(b.content ?? [])]);
      } catch { /* silent — picker shows empty state */ }
    })();
  }, [open]);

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
      if (method === 'cash_advance' && !cashAdvanceId) {
        toast.error('Pick which cash advance funds this payment');
        setSaving(false);
        return;
      }
      await receiptPaymentsApi.create({
        receiptId,
        paymentDate,
        amount: amt,
        currency: payCurrency,
        exchangeRate: pay.exchangeRate,
        method,
        direction,
        referenceNo: method === 'cash_advance' ? selectedAdvance?.advanceNo : (referenceNo.trim() || undefined),
        cashAdvanceId: method === 'cash_advance' ? cashAdvanceId : undefined,
        notes: notes.trim() || undefined,
      });
      toast.success('Payment recorded');
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to record payment');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record Payment</DialogTitle>
          <DialogDescription className="text-xs">
            {fmtMoney(Math.max(0, defaultAmount), currency)} remaining on this receipt.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Date <span className="text-red-500">*</span></Label>
              <DateInput value={paymentDate || null} onChange={v => setPaymentDate(v ?? '')} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Amount *</Label>
              {/* KHR / KRW have no sub-units → step 1; USD keeps cents step 0.01. */}
              <NumericInput
                decimals={isWholeUnitCurrency(payCurrency) ? 0 : 2}
                maxInt={12}
                value={amount}
                onChange={setAmount}
              />
              {pay.equivalent(Number(amount)) && (
                <p className="text-[11px] text-gray-500 tabular-nums">{pay.equivalent(Number(amount))}</p>
              )}
            </div>
          </div>
          {/* Payment currency — the company's primary first; the other
              one needs its own rate. */}
          <div className="grid grid-cols-2 gap-3">
            <PaymentCurrencyButtons pay={pay} />
            <PaymentRateField pay={pay} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Method</Label>
              <Select value={method} onValueChange={v => setMethod(v as receiptPaymentsApi.PaymentMethod)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="khqr">KHQR</SelectItem>
                  <SelectItem value="bank">Bank</SelectItem>
                  <SelectItem value="cash">Cash</SelectItem>
                  <SelectItem value="cash_advance">Cash Advance</SelectItem>
                  <SelectItem value="card">Card</SelectItem>
                  <SelectItem value="cheque">Cheque</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Direction</Label>
              <Select value={direction} onValueChange={v => setDirection(v as receiptPaymentsApi.PaymentDirection)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="credit">+ Money in (Credit)</SelectItem>
                  <SelectItem value="debit">− Money out (Debit)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Cash Advance funding picker — only when Method=Cash
              Advance. Each option shows the advance no, the
              employee's name, and what's left to spend so the
              operator can pick the right one without guessing. */}
          {method === 'cash_advance' && (
            <div className="space-y-1.5">
              <Label className="text-xs">From cash advance</Label>
              <Select value={cashAdvanceId} onValueChange={setCashAdvanceId}>
                <SelectTrigger><SelectValue placeholder="Pick an open advance" /></SelectTrigger>
                <SelectContent>
                  {openAdvances.length === 0 ? (
                    <div className="px-2 py-3 text-xs text-gray-500">
                      No open advances. Disburse one from the Cash Advance page first.
                    </div>
                  ) : openAdvances.map(a => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.advanceNo} · {a.employeeName ?? '—'} · {fmtMoney(Number(a.balance) || 0, a.currency || 'USD')} left
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label className="text-xs">Reference No</Label>
            {/* Cash-advance-funded payments reference the advance
                itself, not a bank/cheque ref — pinned to its advanceNo
                and locked so it can't drift from what's actually
                funding this payment. */}
            <Input
              value={method === 'cash_advance' ? (selectedAdvance?.advanceNo ?? '') : referenceNo}
              onChange={e => setReferenceNo(e.target.value)}
              disabled={method === 'cash_advance'}
              placeholder={method === 'cash_advance' ? 'Pick an advance above' : 'Cheque #, bank ref, auth code'}
              maxLength={LEN.referenceNo}
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Notes</Label>
            <Textarea rows={2} value={notes} onChange={e => setNotes(e.target.value)} maxLength={LEN.longText} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving || !!pay.rateError}>
            {saving ? 'Saving…' : 'Save Payment'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
