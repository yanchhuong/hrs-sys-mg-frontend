// V309 — Consignment module (Sale > Consignment). Per-unit price
// model: retailPrice / supplierAmount / commissionAmount are all
// dollars per single unit; qty scales totals downstream.
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { toast } from 'sonner';
import {
  Handshake, Wallet, ReceiptText, Package, DollarSign,
  Plus, Loader2, RefreshCw, Trash2, Edit3, Eye, Copy, Printer, Info, Search,
  Truck, Undo2, Lock, Ban, ArrowLeftRight, PackageCheck, ArrowRight,
} from 'lucide-react';
import { Card, CardContent, CardHeader } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Badge } from '../ui/badge';
import { Textarea } from '../ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import {
  ListTable, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '../ui/table';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '../ui/dialog';
import { DateInput } from '../common/DateInput';
import { Pagination } from '../common/Pagination';
import { ListEmpty, ListError } from '../common/ListStates';
import { TableRowsSkeleton } from '../common/LoadingSkeletons';
import { usePagination } from '../../hooks/usePagination';
import { useConfirm } from '../../context/ConfirmContext';
import { useAuth } from '../../context/AuthContext';
import { useDateFormat } from '../../context/DateFormatContext';
import { statusBadgeClass, TONE_CLASS } from '../../utils/statusTones';
import { format as formatLocalDate } from 'date-fns';
import { StatCard } from '../common/StatCard';
import { StockItemPicker } from '../common/StockItemPicker';
import { SearchablePicker, type PickerOption } from '../common/SearchablePicker';
import { formatCurrencyAmount, formatNumber, isWholeUnitCurrency } from '../../utils/format';
import { convertAtCompanyRate, primaryTotalText, roundConvertedPrice, type CompanyCurrencyPair } from '../../utils/currencyMath';
import { compactCurrencyAmount } from '../../utils/compactMoney';
import { usePrimaryCurrency } from '../../hooks/usePrimaryCurrency';
import * as consignmentsApi from '../../api/consignments';
import * as settlementsApi from '../../api/consignmentSettlements';
import * as customersApi from '../../api/customers';
import * as employeesApi from '../../api/employees';
import * as vendorsApi from '../../api/vendors';
import { PAYMENT_METHODS, paymentMethodLabel } from '../../api/bookings';
import * as warehousesApi from '../../api/warehouses';
import * as itemsApi from '../../api/items';
import { resolveAssetUrl } from '../../api/client';
import { useI18n } from '../../i18n/I18nContext';
import { DropdownSelect } from '../common/DropdownSelect';

/** v-single-currency-tenants — a consignment (and every settlement of
 *  it) is kept in ONE currency: USD, KHR or KRW. Absent (older rows) is
 *  dollars. */
type ConsCurrency = consignmentsApi.ConsignmentCurrency;
function consCurrencyOf(c: string | null | undefined): ConsCurrency {
  return c === 'KHR' || c === 'KRW' ? c : 'USD';
}

/** Riel and won to the whole unit, dollars to the cent. */
function roundMoney(n: number, currency: string): number {
  const v = Number(n) || 0;
  return isWholeUnitCurrency(currency) ? Math.round(v) : Math.round(v * 100) / 100;
}

/** A money amount as the form's string fields hold it: "12.50", "6150". */
function moneyStr(n: number, currency: string): string {
  return isWholeUnitCurrency(currency) ? String(Math.round(Number(n) || 0)) : (Number(n) || 0).toFixed(2);
}

/** v-item-currency-any — an item's price in the consignment's currency,
 *  at the company rate. Null when there is no rate. v-round-100 — a
 *  converted price lands on riel / won hundreds; one already in the
 *  consignment's currency is kept. */
function itemPriceIn(
  price: number | null | undefined,
  itemCurrency: string | null | undefined,
  docCurrency: string,
  ccy: CompanyCurrencyPair,
): number | null {
  const v = convertAtCompanyRate(price, itemCurrency, docCurrency, ccy);
  if (v == null) return null;
  return (itemCurrency || 'USD') === docCurrency ? roundMoney(v, docCurrency) : roundConvertedPrice(v, docCurrency);
}

/** The currencies a consignment can be kept in at this company: its
 *  primary and secondary when riel or won, and dollars always (primary
 *  first); plus the consignment's own when it is outside that set. */
function consCurrencyChoices(
  company: { primary: string; secondary: string | null },
  current?: string | null,
): ConsCurrency[] {
  const out: ConsCurrency[] = [];
  for (const c of [company.primary, company.secondary, 'USD', current]) {
    if ((c === 'USD' || c === 'KHR' || c === 'KRW') && !out.includes(c)) out.push(c);
  }
  return out;
}

const CONS_CURRENCY_LABEL: Record<ConsCurrency, string> = {
  USD: 'USD ($)', KHR: 'KHR (៛)', KRW: 'KRW (₩)',
};

/** "$", "៛", "₩" — for column headers ("$ Consignment"). */
function currencySymbol(c: string): string {
  return c === 'KHR' ? '៛' : c === 'KRW' ? '₩' : '$';
}

/** "riel" / "won" / "dollar" ("dollars" in the plural) — for messages. */
function currencyWord(c: string | null | undefined, plural: boolean): string {
  return c === 'KHR' ? 'riel' : c === 'KRW' ? 'won' : plural ? 'dollars' : 'dollar';
}

/** Per-currency money sums for the summary tiles. */
type MoneyMap = Record<ConsCurrency, number>;
const zeroMoney = (): MoneyMap => ({ USD: 0, KHR: 0, KRW: 0 });

/** v-primary-currency-everywhere — the summary tiles add each row in its
 *  own currency and convert the sums into the company's primary (what
 *  cannot be converted stays apart). A single consignment or settlement
 *  keeps its own currency. */
function useMoneyTile() {
  const ccy = usePrimaryCurrency();
  const one = (sums: MoneyMap) => primaryTotalText(sums, ccy, compactCurrencyAmount);
  const pair = (a: MoneyMap, b: MoneyMap) => {
    const x = one(a), y = one(b);
    return { value: `${x.value} / ${y.value}`, sub: x.sub && y.sub ? `${x.sub} / ${y.sub}` : undefined };
  };
  return { one, pair };
}

/**
 * V309 Consignment page — same UI/UX shell as {@link ./Commission}:
 * bare {@code Tabs} at the root, StatCard strip per tab, and a
 * {@code CardHeader} filter-strip with Refresh + primary Add.
 *
 *   • Consignment — the company's goods placed with a holder (customer
 *                   or employee) to sell; they stay ours until sold.
 *   • Settlement  — the holder's sales reports, and the money they pay
 *                   us (sales − their commission − deductions).
 *
 * Moved under Sale (nav.ts) next to Commission 2026-08-07 — same
 * mental model ("money owed to a party because of what we sold").
 */
export function Consignment() {
  // Tab labels track the sidebar via the shared nav.* keys so
  // switching to Khmer flips both the left-menu leaf ("បញ្ញើលក់")
  // and the page's first tab in lock-step. Same for Settlement
  // ("ការទូរទាត់").
  const { t } = useI18n();
  return (
    <div className="space-y-6">
    <div className="page-header-strip">
      <h1 className="text-3xl font-bold km-title">{t('nav.consignment')}</h1>
    </div>
    <Tabs defaultValue="report" className="w-full">
      <TabsList>
        {/* km-title flips these two labels to Moul (the display
            Khmer script) when the app is in Khmer, matching the
            heavier titling style operators expect from headings /
            titles. No-op in en/zh — pure Latin/CJK text still
            renders in the default stack. */}
        <TabsTrigger value="report" className="km-title">{t('nav.consignment')}</TabsTrigger>
        <TabsTrigger value="settlement" className="km-title">{t('nav.settlement')}</TabsTrigger>
      </TabsList>
      <TabsContent value="report" className="mt-4">
        <ConsignmentReport />
      </TabsContent>
      <TabsContent value="settlement" className="mt-4">
        <ConsignmentSettlementView />
      </TabsContent>
    </Tabs>
    </div>
  );
}

// App-wide palette (utils/statusTones) — used on outline Badges.
const CONSIGN_TONE: Record<consignmentsApi.ConsignmentStatus, string> = {
  draft:     statusBadgeClass('draft'),
  active:    statusBadgeClass('active'),
  closed:    statusBadgeClass('closed'),
  cancelled: statusBadgeClass('cancelled'),
};

const SETTLE_TONE: Record<settlementsApi.SettlementStatus, string> = {
  draft:     statusBadgeClass('draft'),
  pending:   statusBadgeClass('pending'),
  partial:   statusBadgeClass('partial'),
  paid:      statusBadgeClass('paid'),
  cancelled: statusBadgeClass('cancelled'),
};

/** Units a batch's holder still has — the server's count, else (older
 *  server) what its lines leave on an active batch. */
function heldOf(c: consignmentsApi.Consignment): number {
  if (c.summary) return c.summary.heldQty ?? 0;
  if (c.status !== 'active') return 0;
  return c.items.reduce((n, it) => n + Math.max(0, it.remainingQty ?? 0), 0);
}

/** v-consignment-flows — the type tag on a row / dialog. */
const FLOW_TONE: Record<consignmentsApi.ConsignmentFlow, string> = {
  out:      TONE_CLASS.info,
  in:       'border-violet-300 text-violet-700 bg-violet-50',
  transfer: TONE_CLASS.neutral,
};

function FlowBadge({ flow }: { flow: consignmentsApi.ConsignmentFlow }) {
  return (
    <Badge variant="outline" className={`${FLOW_TONE[flow]} text-[10px] px-1.5 py-0`}>
      {consignmentsApi.FLOW_LABELS[flow]}
    </Badge>
  );
}

/** The icon of a flow's go button: dispatch, receive, transfer. */
function FlowGoIcon({ flow, className }: { flow: consignmentsApi.ConsignmentFlow; className?: string }) {
  const Icon = flow === 'in' ? PackageCheck : flow === 'transfer' ? ArrowLeftRight : Truck;
  return <Icon className={className} />;
}

/** A small segmented choice — the look of PaymentMethodToggle (grey
 *  track, the chosen one a white chip). Disabled keeps the chosen one
 *  readable and the others visible, out of the tab order. */
function Segmented<K extends string>({ label, value, options, onChange, disabled }: {
  label: string;
  value: K;
  options: { key: K; label: string }[];
  onChange: (k: K) => void;
  disabled?: boolean;
}) {
  return (
    <div className="inline-flex rounded-md border p-0.5 bg-gray-50" role="radiogroup" aria-label={label}
      aria-readonly={disabled || undefined}>
      {options.map(o => {
        const on = value === o.key;
        return (
          <button key={o.key} type="button" role="radio" aria-checked={on} disabled={disabled}
            tabIndex={disabled && !on ? -1 : undefined}
            onClick={() => onChange(o.key)}
            className={`h-8 px-3 rounded text-sm transition-colors disabled:cursor-default ${on
              ? 'bg-white shadow-sm text-blue-700 font-medium'
              : disabled ? 'text-gray-400' : 'text-gray-600 hover:text-gray-900'}`}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** "Dispatched" / "Received" / "Transferred" — for toasts. */
function goneLabel(flow: consignmentsApi.ConsignmentFlow): string {
  return flow === 'in' ? 'Received' : flow === 'transfer' ? 'Transferred' : 'Dispatched';
}

/** What the go button does to stock — the confirm's message. */
function goMessage(flow: consignmentsApi.ConsignmentFlow, from?: string | null, to?: string | null): string {
  if (flow === 'transfer') {
    return `The units move from ${from || 'the source'} to ${to || 'the destination'} now. To undo it, transfer them back.`;
  }
  if (flow === 'in') return `The vendor's units go into ${from || 'the warehouse'} now.`;
  return 'The units leave the warehouse now and stay with the holder until sold or returned.';
}

/** Vendors an In batch can come from. */
async function loadVendors(): Promise<vendorsApi.Vendor[]> {
  try { return (await vendorsApi.list({ size: 500 })).content ?? []; } catch { return []; }
}

/** Employees a batch can be held by or answered for. A login that can't
 *  list employees still gets itself. */
async function loadEmployees(): Promise<employeesApi.Employee[]> {
  try {
    const r = await employeesApi.list({ size: 500, status: 'active' });
    return r.content ?? [];
  } catch {
    try { return [await employeesApi.me()]; } catch { return []; }
  }
}

/** Picker options for employees, plus any saved one no longer listed. */
function employeeOptions(
  employees: employeesApi.Employee[],
  extra: { id?: string | null; name?: string | null }[] = [],
): PickerOption[] {
  const out: PickerOption[] = employees.map(e => ({
    value: e.id, label: e.name, secondary: e.empNo || undefined,
    searchKey: `${e.name} ${e.empNo ?? ''} ${e.khmerName ?? ''}`,
  }));
  for (const x of extra) {
    if (x.id && !out.some(o => o.value === x.id)) out.push({ value: x.id, label: x.name ?? 'Employee' });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Consignment tab                                                    */
/* ------------------------------------------------------------------ */

function ConsignmentReport() {
  const [rows, setRows] = useState<consignmentsApi.Consignment[]>([]);
  const [consignees, setConsignees] = useState<customersApi.Customer[]>([]);
  const [warehouses, setWarehouses] = useState<warehousesApi.Warehouse[]>([]);
  const [employees, setEmployees] = useState<employeesApi.Employee[]>([]);
  const [vendors, setVendors] = useState<vendorsApi.Vendor[]>([]);
  const [items, setItems] = useState<itemsApi.Item[]>([]);
  const [itemsLoaded, setItemsLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<consignmentsApi.Consignment | null>(null);
  // Read-only viewer target — the Eye button on every row (regardless
  // of status) sets this and re-uses the ConsignmentDialog in
  // readOnly mode so operators see the exact same layout as Edit
  // but with a Print + Close footer instead of save buttons.
  const [viewing, setViewing] = useState<consignmentsApi.Consignment | null>(null);
  // Copy source — the Copy button on every row sets this and re-uses
  // the ConsignmentDialog in "New consignment" mode with item lines
  // pre-filled from the source. Supplier is deliberately left empty
  // so the operator picks a (possibly different) partner.
  const [copyFrom, setCopyFrom] = useState<consignmentsApi.Consignment | null>(null);
  const confirm = useConfirm();
  const { canCreate, canUpdate, canDelete } = useAuth();
  const { formatDate } = useDateFormat();
  const [loadError, setLoadError] = useState<string | null>(null);
  // Settlement refs per consignment — powers the "Ref No." column
  // (multiple settlements can attach to one consignment as it goes
  // through partial → paid rounds). Map keyed by consignmentId,
  // value is the list of settlementNos in creation order.
  const [refsByConsignment, setRefsByConsignment] = useState<Map<string, string[]>>(new Map());
  // Client-side filters — the tenant list fits comfortably in one
  // 200-row page fetch, so no need to round-trip to the BE for
  // typeahead / date-range filtering.
  const [search, setSearch] = useState('');
  /** v-consignment-flows — All, Internal, Out or In. */
  const [typeFilter, setTypeFilter] = useState<'' | consignmentsApi.ConsignmentFlow>('');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [r, v, w, i, s, e, vd] = await Promise.all([
        consignmentsApi.list({ size: 200 }),
        customersApi.list({ size: 500, kind: 'customer', type: 'business' }).catch(() => ({ content: [] as customersApi.Customer[] } as any)),
        warehousesApi.list().catch(() => [] as warehousesApi.Warehouse[]),
        itemsApi.list({ size: 1000, images: 'ref' }).catch(() => ({ content: [] as itemsApi.Item[] } as any)),
        settlementsApi.list({ size: 500 }).catch(() => ({ content: [] as settlementsApi.ConsignmentSettlement[] } as any)),
        loadEmployees(),
        loadVendors(),
      ]);
      setRows(r.content ?? []);
      setConsignees(v.content ?? []);
      setWarehouses(w ?? []);
      setEmployees(e);
      setVendors(vd);
      setItems(i.content ?? []);
      setItemsLoaded(true);
      // Group settlement numbers by their parent consignment so the
      // list row can show every settlement that's ever attached.
      // Sorted by settlementDate so the oldest reads first.
      const grouped = new Map<string, string[]>();
      const sortedSettlements = [...(s.content ?? [])]
        .sort((a: settlementsApi.ConsignmentSettlement, b: settlementsApi.ConsignmentSettlement) =>
          (a.settlementDate ?? '').localeCompare(b.settlementDate ?? ''));
      for (const st of sortedSettlements) {
        const arr = grouped.get(st.consignmentId) ?? [];
        arr.push(st.settlementNo);
        grouped.set(st.consignmentId, arr);
      }
      setRefsByConsignment(grouped);
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Failed to load consignments');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const filteredRows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rows.filter(c => {
      if (typeFilter && consignmentsApi.flowOf(c) !== typeFilter) return false;
      if (term) {
        const hay = `${c.consignmentNo} ${c.consigneeName ?? ''} ${c.responsibleName ?? ''} ${c.receiverName ?? ''} ${c.warehouseName ?? ''} ${c.toWarehouseName ?? ''} ${c.notes ?? ''}`.toLowerCase();
        if (!hay.includes(term)) return false;
      }
      // startDate is 'YYYY-MM-DD' — lex-compare works.
      if (dateFrom && c.startDate < dateFrom) return false;
      if (dateTo   && c.startDate > dateTo)   return false;
      return true;
    });
  }, [rows, search, typeFilter, dateFrom, dateTo]);

  const totals = useMemo(() => filteredRows.reduce((a, c) => {
    const f = consignmentsApi.flowOf(c);
    if (f === 'transfer') return { ...a, count: a.count + 1 };
    let qty = 0, sold = 0, gross = 0, soldGross = 0;
    // v-single-currency-tenants — money is summed per consignment currency.
    const cur = consCurrencyOf(c.currency);
    for (const it of c.items) {
      const q     = it.receivedQty ?? 0;
      const s     = Math.min(q, it.soldQty ?? 0);
      const price = it.sellingPrice ?? 0;
      qty       += q;
      sold      += s;
      gross     += q * price;
      soldGross += s * price;
    }
    const add = (m: MoneyMap, n: number): MoneyMap => ({ ...m, [cur]: m[cur] + n });
    return {
      count:       a.count + 1,
      active:      a.active + (c.status === 'active' ? 1 : 0),
      overdue:     a.overdue + (c.summary?.overdue ? 1 : 0),
      qty:         a.qty + qty,
      sold:        a.sold + sold,
      held:        a.held + heldOf(c),
      gross:       add(a.gross, gross),
      soldGross:   add(a.soldGross, soldGross),
      // What the holders still owe us on reported settlements (Out), and
      // what we owe vendors on theirs (In).
      outstanding: f === 'in' ? a.outstanding : add(a.outstanding, c.summary?.outstanding ?? 0),
      dueVendors:  f === 'in' ? add(a.dueVendors, c.summary?.outstanding ?? 0) : a.dueVendors,
      inCount:     a.inCount + (f === 'in' ? 1 : 0),
    };
  }, {
    count: 0, active: 0, overdue: 0, qty: 0, sold: 0, held: 0, inCount: 0,
    gross: zeroMoney(), soldGross: zeroMoney(), outstanding: zeroMoney(), dueVendors: zeroMoney(),
  }), [filteredRows]);

  const pagination = usePagination(filteredRows, 20);
  const moneyTile = useMoneyTile();
  const grossTile = moneyTile.pair(totals.soldGross, totals.gross);
  const owedTile = moneyTile.one(totals.outstanding);
  const dueVendorsTile = moneyTile.one(totals.dueVendors);

  const doDelete = async (c: consignmentsApi.Consignment) => {
    if (!(await confirm({
      title: `Delete ${c.consignmentNo}?`,
      message: c.dispatchedAt
        ? 'Line items go with it, and its units come back to the warehouse.'
        : 'Line items go with it. No stock has moved yet.',
      confirmLabel: 'Delete',
      variant: 'destructive',
    }))) return;
    try {
      await consignmentsApi.remove(c.id);
      toast.success(`Deleted ${c.consignmentNo}`);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Delete failed');
    }
  };

  return (
    <div className="space-y-4">
      <div className={`stat-strip ${totals.inCount > 0 ? 'stat-cols-6' : 'stat-cols-5'}`}>
        <StatCard label="Consignments"   value={formatNumber(totals.count)}    icon={Handshake}   tone="purple" />
        <StatCard label="Active"         value={formatNumber(totals.active)}   icon={ReceiptText} tone="blue"
          sub={totals.overdue > 0 ? `${formatNumber(totals.overdue)} overdue` : undefined}
          hint="Live batches: Out with holders, In on our shelves for vendors. Overdue = past the settle-by date with stock or money still open" />
        <StatCard label="Held / Sold" value={`${formatNumber(totals.held)} / ${formatNumber(totals.sold)}`} icon={Package} tone="green"
          hint="Units still held (Out: with holders · In: vendors' units with us) vs units reported sold" />
        <StatCard label="Gross / Total Retail"
          value={grossTile.value} sub={grossTile.sub}
          icon={DollarSign} tone="amber"
          hint="Gross sales realized so far (Σ Sold × Retail) vs total shelf value (Σ Qty × Retail)" />
        <StatCard label="Outstanding"
          value={owedTile.value} sub={owedTile.sub}
          icon={Wallet} tone="orange"
          hint="What holders still owe us on reported sales (sales − their commission − deductions − paid)" />
        {totals.inCount > 0 && (
          <StatCard label="Due to vendors"
            value={dueVendorsTile.value} sub={dueVendorsTile.sub}
            icon={Handshake} tone="purple"
            hint="What we still owe vendors for their units we sold (sales − our commission − deductions − paid)" />
        )}
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          {/* Filter strip — keyword search + From/To date range.
              Same style Commission / Transactions use so the row
              reads as a familiar shape across list pages. */}
          <div className="filter-strip">
            <div className="relative shrink-0">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400" />
              <Input
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search by No, holder, warehouse, or notes…"
                className="h-9 w-64 pl-7 text-sm"
              />
            </div>
            <DropdownSelect
              value={typeFilter}
              onChange={e => setTypeFilter(e.target.value as typeof typeFilter)}
              className="h-9 rounded-md border border-input bg-transparent px-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring shrink-0"
              aria-label="Filter by type"
            >
              <option value="">All types</option>
              <option value="transfer">Internal</option>
              <option value="out">External · Out</option>
              <option value="in">External · In</option>
            </DropdownSelect>
            <Label className="text-xs text-gray-500">From</Label>
            <DateInput
              value={dateFrom || null}
              onChange={v => setDateFrom(v ?? '')}
              className="h-9 w-36 text-sm"
            />
            <Label className="text-xs text-gray-500">To</Label>
            <DateInput
              value={dateTo || null}
              onChange={v => setDateTo(v ?? '')}
              className="h-9 w-36 text-sm"
              min={dateFrom || undefined}
            />
            {(search || typeFilter || dateFrom || dateTo) && (
              <Button
                variant="ghost" size="sm"
                onClick={() => { setSearch(''); setTypeFilter(''); setDateFrom(''); setDateTo(''); }}
                className="h-9 text-xs text-gray-500 hover:text-gray-700"
                title="Clear filters"
              >
                Clear
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={load} disabled={loading}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            </Button>
            {canCreate('consignment') && (
            <Button size="sm" onClick={() => { setEditing(null); setDialogOpen(true); }}>
              <Plus className="h-4 w-4 mr-1.5" /> New consignment
            </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {loading && rows.length === 0 ? (
            <TableRowsSkeleton columns={10} />
          ) : loadError && rows.length === 0 ? (
            <ListError message={loadError} onRetry={() => void load()} />
          ) : filteredRows.length === 0 ? (
            <ListEmpty noun="consignments" filtered={!!(search || typeFilter || dateFrom || dateTo)} />
          ) : (
            <>
            <ListTable>
              <TableHeader>
                <TableRow>
                  <TableHead>Consignment No</TableHead>
                  <TableHead>Holder</TableHead>
                  <TableHead>Warehouse</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead className="text-right">Held / Qty</TableHead>
                  <TableHead className="text-right">Total Retail</TableHead>
                  <TableHead className="text-right">Outstanding</TableHead>
                  <TableHead>Ref No.</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-32">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pagination.paginatedItems.map(c => {
                  let qty = 0, gross = 0;
                  for (const it of c.items) {
                    qty   += it.receivedQty ?? 0;
                    gross += (it.receivedQty ?? 0) * (it.sellingPrice ?? 0);
                  }
                  const owed = c.summary?.outstanding ?? 0;
                  // Only a draft is edited or deleted here. Past draft the
                  // stock is out and settlements hang off it — dispatch,
                  // returns, close and cancel live in the View dialog.
                  const canMutate = c.status === 'draft';
                  const refs = refsByConsignment.get(c.id) ?? [];
                  const flow = consignmentsApi.flowOf(c);
                  return (
                    <TableRow key={c.id} className="hover:bg-gray-50">
                      <TableCell className="font-medium tabular-nums">
                        <div className="flex items-center gap-1.5">
                          <span>{c.consignmentNo}</span>
                          <FlowBadge flow={flow} />
                        </div>
                      </TableCell>
                      <TableCell>
                        {flow === 'transfer' ? (
                          /* A transfer's holder is our receiver in charge. */
                          c.responsibleName
                            ? <><div>{c.responsibleName}</div><div className="text-[11px] text-gray-500">Receiver in charge</div></>
                            : <span className="text-gray-300">—</span>
                        ) : (
                          <>
                            <div className="flex items-center gap-1.5">
                              <span>{c.consigneeName ?? '—'}</span>
                              {c.holderType === 'employee' && (
                                <Badge variant="outline" className={`${TONE_CLASS.info} text-[10px] px-1.5 py-0`}>Employee</Badge>
                              )}
                            </div>
                            {flow === 'out' && c.receiverName && (
                              <div className="text-[11px] text-gray-500">Receiver: {c.receiverName}{c.receiverPhone ? ` · ${c.receiverPhone}` : ''}</div>
                            )}
                            {c.responsibleName && c.responsibleEmployeeId !== c.holderEmployeeId && (
                              <div className="text-[11px] text-gray-500">{flow === 'in' ? 'Receiver' : 'Responsible'}: {c.responsibleName}</div>
                            )}
                          </>
                        )}
                      </TableCell>
                      <TableCell>
                        {flow === 'transfer' ? (
                          <span className="inline-flex items-center gap-1">
                            {c.warehouseName ?? '—'} <ArrowRight className="h-3 w-3 text-gray-400" /> {c.toWarehouseName ?? '—'}
                          </span>
                        ) : (c.warehouseName ?? '—')}
                      </TableCell>
                      <TableCell className="text-xs text-gray-600">{c.startDate ? formatDate(c.startDate) : '—'}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatNumber(heldOf(c))} / {formatNumber(qty)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {flow === 'transfer' ? <span className="text-gray-300">—</span> : formatCurrencyAmount(gross, consCurrencyOf(c.currency))}
                      </TableCell>
                      <TableCell className={`text-right tabular-nums font-medium ${c.summary?.overdue ? 'text-red-600' : flow === 'in' ? 'text-violet-700' : 'text-amber-700'}`}
                        title={flow === 'in' && owed > 0 ? 'We owe the vendor' : undefined}>
                        {owed > 0 ? formatCurrencyAmount(owed, consCurrencyOf(c.currency)) : <span className="text-gray-300 font-normal">—</span>}
                      </TableCell>
                      <TableCell className="text-xs">
                        {refs.length === 0
                          ? <span className="text-gray-300">—</span>
                          : (
                            <div className="flex flex-wrap gap-1"
                              title={`${refs.length} settlement${refs.length === 1 ? '' : 's'}`}>
                              {refs.map(no => (
                                <span key={no}
                                  className="px-1.5 py-0.5 rounded border border-blue-200 bg-blue-50 text-blue-700 font-mono text-[11px]">
                                  {no}
                                </span>
                              ))}
                            </div>
                          )}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1">
                          <Badge variant="outline" className={CONSIGN_TONE[c.status]}>
                            {consignmentsApi.statusLabel(c)}
                          </Badge>
                          {c.summary?.overdue && (
                            <Badge variant="outline" className={TONE_CLASS.danger}>Overdue</Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex gap-1">
                          {/* View is always visible — even locked
                              consignments stay inspectable + printable.
                              Opens the same ConsignmentDialog layout
                              wrapped in a disabled fieldset. */}
                          <Button variant="ghost" size="icon" className="h-7 w-7"
                            onClick={() => setViewing(c)}
                            title="View">
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                          {/* Copy is always visible — duplicating a
                              settled/active consignment onto a fresh
                              agreement is the whole reason the button
                              exists. Opens a new-consignment dialog
                              with items pre-filled but supplier blank
                              so the operator picks a new partner. */}
                          {canCreate('consignment') && (
                          <Button variant="ghost" size="icon" className="h-7 w-7"
                            onClick={() => setCopyFrom(c)}
                            title="Copy — new consignment, same items">
                            <Copy className="h-3.5 w-3.5" />
                          </Button>
                          )}
                          {/* Edit + Delete only surface for draft rows.
                              Beyond draft, the row has posted a stock
                              movement + started accumulating settlement
                              breakdowns; late edits would rip that
                              audit trail apart. */}
                          {canMutate && (
                            <>
                              {canUpdate('consignment') && (
                              <Button variant="ghost" size="icon" className="h-7 w-7"
                                onClick={() => { setEditing(c); setDialogOpen(true); }}
                                title="Edit">
                                <Edit3 className="h-3.5 w-3.5" />
                              </Button>
                              )}
                              {canDelete('consignment') && (
                              <Button variant="ghost" size="icon" className="h-7 w-7 text-red-600 hover:text-red-700 hover:bg-red-50"
                                onClick={() => doDelete(c)}
                                title="Delete">
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                              )}
                            </>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </ListTable>
            <Pagination
              currentPage={pagination.currentPage}
              totalPages={pagination.totalPages}
              onPageChange={pagination.goToPage}
              startIndex={pagination.startIndex}
              endIndex={pagination.endIndex}
              totalItems={pagination.totalItems}
            />
            </>
          )}
        </CardContent>
      </Card>

      {dialogOpen && (
        <ConsignmentDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          editing={editing}
          consignees={consignees}
          warehouses={warehouses}
          employees={employees}
          vendors={vendors}
          items={items}
          itemsLoaded={itemsLoaded}
          // Quick-add vendors from inside the picker land here so the
          // picker sees the new row immediately + it survives beyond
          // this dialog's lifetime (next open uses the updated list).
          onConsigneeAdded={v => setConsignees(prev => [...prev, v])}
          onSaved={async () => { setDialogOpen(false); await load(); }}
        />
      )}

      {/* Copy variant — same ConsignmentDialog in NEW mode with the
          copyFrom prop set so items pre-populate from the source but
          supplier is blank + consignment number is auto-minted on
          save. Closing without saving discards the draft; saving
          calls load() so the fresh row appears in the list. */}
      {copyFrom && (
        <ConsignmentDialog
          open={!!copyFrom}
          onOpenChange={(o) => !o && setCopyFrom(null)}
          editing={null}
          copyFrom={copyFrom}
          consignees={consignees}
          warehouses={warehouses}
          employees={employees}
          vendors={vendors}
          items={items}
          itemsLoaded={itemsLoaded}
          onConsigneeAdded={v => setConsignees(prev => [...prev, v])}
          onSaved={async () => { setCopyFrom(null); await load(); }}
        />
      )}

      {/* Read-only variant — same ConsignmentDialog component, wrapped
          in a disabled fieldset. Renders the exact Edit layout so
          operators recognize the shape immediately, but every field
          is inert and the footer shows Print + Close. */}
      {viewing && (
        <ConsignmentDialog
          open={!!viewing}
          onOpenChange={(o) => !o && setViewing(null)}
          editing={viewing}
          consignees={consignees}
          warehouses={warehouses}
          items={items}
          itemsLoaded={itemsLoaded}
          onConsigneeAdded={v => setConsignees(prev => [...prev, v])}
          onSaved={async () => { setViewing(null); }}
          onChanged={async () => { setViewing(null); await load(); }}
          employees={employees}
          vendors={vendors}
          readOnly
        />
      )}

    </div>
  );
}

/** Minimal HTML escape for the print window template — the values we
 *  interpolate are already tenant-scoped data (no cross-user XSS
 *  vector), but a stray angle bracket in an item name shouldn't
 *  break the layout. */
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]!));
}

/** Consignment Note print helper — opens a fresh A4 window with the
 *  paper-format layout (matches the Detail dialog on-screen) and
 *  triggers print after a short delay so CDN images have time to
 *  load. Shared by both the Detail (View) dialog and the Edit
 *  dialog. */
function printConsignmentNote(
  c: consignmentsApi.Consignment,
  itemsById: Map<string, itemsApi.Item>,
): void {
  // v-single-currency-tenants — every amount in the consignment's currency.
  const cur = consCurrencyOf(c.currency);
  const fmt = (n: number) => escapeHtml(formatCurrencyAmount(n, cur));
  // v-consignment-flows — a transfer prints as a Stock Transfer Note (no
  // money); an In batch names the vendor and what we keep.
  const flow = consignmentsApi.flowOf(c);
  const priced = flow !== 'transfer';
  const esc = (v: string | null | undefined) => escapeHtml(v ?? '—');
  const cellHtml = (label: string, value: string, mono = false) =>
    `<div><div class="label">${label}</div><div class="value${mono ? ' mono' : ''}">${value}</div></div>`;
  let totalQty = 0, totalRetail = 0, totalComm = 0;
  const rowMath = c.items.map(it => {
    const qty      = it.receivedQty ?? 0;
    const price    = it.sellingPrice ?? 0;
    const supplier = it.supplierPrice ?? 0;
    let commPerUnit = 0;
    if (it.commissionType === 'amount')       commPerUnit = it.commissionValue ?? 0;
    else if (it.commissionType === 'percent') commPerUnit = price * (it.commissionValue ?? 0) / 100;
    const total   = qty * price;
    const rowComm = qty * commPerUnit;
    totalQty    += qty;
    totalRetail += total;
    totalComm   += rowComm;
    return { it, qty, price, supplier, commPerUnit, total, rowComm };
  });
  // Not rounded here — the template prints it with toFixed(2), so a
  // Math.round() first turned 12.4% into "12.00%".
  const effectiveRatePct = totalRetail > 0
    ? (totalComm / totalRetail) * 100
    : 0;
  const rowsHtml = rowMath.map((r, i) => {
    const item = itemsById.get(r.it.stockItemId);
    const name = item?.name ?? '(unknown)';
    const sku  = item?.sku ?? '';
    const img  = (item && resolveAssetUrl(itemsApi.tileImageOf(item))) || '';
    const imgCell = img
      ? `<img src="${escapeHtml(img)}" alt="" style="width:36px;height:36px;object-fit:cover;border:1px solid #ddd;border-radius:2px" />`
      : '<div style="width:36px;height:36px;background:#f3f4f6;border:1px solid #ddd;border-radius:2px"></div>';
    return `<tr>
      <td style="text-align:center;font-family:'JetBrains Mono',monospace">${i + 1}</td>
      <td>${imgCell}</td>
      <td style="font-family:'JetBrains Mono',monospace">${escapeHtml(sku)}</td>
      <td>${escapeHtml(name)}</td>
      <td style="text-align:right;font-family:'JetBrains Mono',monospace">${r.qty}</td>
      ${priced ? `<td style="text-align:right;font-family:'JetBrains Mono',monospace">${fmt(r.price)}</td>
      <td style="text-align:right;font-family:'JetBrains Mono',monospace">${fmt(r.supplier)}</td>
      <td style="text-align:right;font-family:'JetBrains Mono',monospace">${fmt(r.total)}</td>` : ''}
    </tr>`;
  }).join('');
  const html = `<!doctype html><html><head>
    <meta charset="utf-8" />
    <title>${escapeHtml(c.consignmentNo)}</title>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Battambang:wght@300;400;700&family=Hanken+Grotesk:wght@400;500;600;700&family=JetBrains+Mono:wght@500&display=swap" rel="stylesheet" />
    <style>
      @page { size: A4 portrait; margin: 0; }
      * { box-sizing: border-box; }
      body {
        margin: 0; padding: 20mm;
        /* Battambang carries the Khmer glyphs; Hanken Grotesk covers
           Latin; system-ui as ultimate fallback. */
        font: 12px/1.45 'Hanken Grotesk', 'Battambang', system-ui, sans-serif;
        color: #0b1c30; background: #fff;
      }
      h1 { margin: 0 0 4px; font-size: 24px; letter-spacing: -0.02em; text-transform: uppercase; }
      h3 { font-size: 16px; margin: 0 0 12px; color: #131b2e; }
      .agreement {
        padding: 16px; margin: 24px 0;
        background: #eff4ff; border: 1px solid #c6c6cd; border-radius: 2px;
      }
      .agreement-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; }
      .label { font-size: 11px; font-weight: 600; letter-spacing: 0.05em; text-transform: uppercase; color: #45464d; }
      .value { font-size: 14px; font-weight: 600; margin-top: 2px; }
      .value.mono { font-family: 'JetBrains Mono', monospace; font-size: 13px; }
      .badge {
        display: inline-block; padding: 2px 8px; border-radius: 12px;
        background: #6cf8bb; color: #00714d;
        font-size: 11px; font-weight: 600; letter-spacing: 0.05em; text-transform: uppercase;
      }
      table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 12px; }
      thead th {
        text-align: left; padding: 8px 6px;
        /* Thinner than the previous 2px so the rule reads as a
           divider not a heavyweight bar. */
        border-bottom: 1px solid #94a3b8;
        font-size: 12px; font-weight: 600; letter-spacing: 0.05em; text-transform: uppercase;
        color: #45464d;
        white-space: nowrap;
      }
      thead th.right { text-align: right; }
      tbody td { padding: 10px 6px; border-bottom: 1px solid #e5e7eb; vertical-align: middle; }
      tfoot td {
        padding: 12px 6px; border-top: 1px solid #94a3b8; background: #eff4ff;
        font-weight: 700; font-family: 'Hanken Grotesk', system-ui, sans-serif;
      }
      tfoot td.mono { font-family: 'JetBrains Mono', monospace; }
      tfoot td.right { text-align: right; }
      .notes { margin-top: 24px; font-size: 11px; color: #45464d; }
      .signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 64px; margin-top: 48px; }
      .sig-line { border-bottom: 1px solid #c6c6cd; height: 56px; margin-bottom: 8px; }
      .sig-date { display: flex; align-items: center; gap: 8px; margin-top: 8px; font-size: 11px; color: #45464d; }
      .sig-date-line { border-bottom: 1px solid #c6c6cd; width: 128px; height: 16px; }
    </style>
  </head><body>
    <h1>${flow === 'transfer' ? 'Stock Transfer Note' : flow === 'in' ? 'Consignment In Note' : 'Consignment Note'}</h1>

    <section class="agreement">
      <h3>${flow === 'transfer' ? 'Transfer Details' : 'Agreement &amp; Document Details'}</h3>
      <div class="agreement-grid">
        ${cellHtml('Document ID', escapeHtml(c.consignmentNo), true)}
        ${cellHtml('Date', escapeHtml(c.startDate), true)}
        <div>
          <div class="label">Status</div>
          <div style="margin-top:4px"><span class="badge">${escapeHtml(consignmentsApi.statusLabel(c))}</span></div>
        </div>
        ${flow === 'transfer'
          ? cellHtml('From warehouse', esc(c.warehouseName)) + cellHtml('To warehouse', esc(c.toWarehouseName))
            + cellHtml('Receiver in charge', esc(c.responsibleName))
          : flow === 'in'
            ? cellHtml('Vendor', esc(c.consigneeName)) + cellHtml('To warehouse', esc(c.warehouseName))
              + cellHtml('Commission Rate (ours)', `${effectiveRatePct.toFixed(2)}%`)
              + (c.responsibleName ? cellHtml('Receiver in charge', esc(c.responsibleName)) : '')
            : cellHtml('Holder', esc(c.consigneeName)) + cellHtml('Warehouse', esc(c.warehouseName))
              + cellHtml('Commission Rate', `${effectiveRatePct.toFixed(2)}%`)
              + (c.receiverName ? cellHtml('Receiver in charge', escapeHtml(c.receiverName + (c.receiverPhone ? ` · ${c.receiverPhone}` : ''))) : '')}
      </div>
    </section>

    <section>
      <h3>${flow === 'transfer' ? 'Transferred Items' : flow === 'in' ? 'Received Inventory' : 'Consigned Inventory'}</h3>
      <table>
        <thead><tr>
          <th style="width:32px">#</th>
          <th style="width:48px">Product</th>
          <th style="width:80px">Code</th>
          <th>Description</th>
          <th class="right" style="width:56px">Qty</th>
          ${priced ? `<th class="right" style="width:100px">Retail Price</th>
          <th class="right" style="width:112px">${currencySymbol(cur)} ${flow === 'in' ? "Vendor's" : 'Consignment'}</th>
          <th class="right" style="width:90px">Total</th>` : ''}
        </tr></thead>
        <tbody>${rowsHtml}</tbody>
        <tfoot><tr>
          <td colspan="4" class="right">Totals:</td>
          <td class="right mono">${totalQty}</td>
          ${priced ? `<td colspan="2"></td>
          <td class="right mono">${fmt(totalRetail)}</td>` : ''}
        </tr></tfoot>
      </table>
    </section>

    ${c.notes ? `<div class="notes"><strong>Notes:</strong> ${escapeHtml(c.notes)}</div>` : ''}

    <section class="signatures">
      <div>
        <div class="sig-line"></div>
        <div class="label">${flow === 'in' ? 'Delivered by (Vendor)' : 'Issued by'}</div>
        <div class="sig-date"><span>Date:</span><div class="sig-date-line"></div></div>
      </div>
      <div>
        <div class="sig-line"></div>
        <div class="label">${flow === 'out' ? 'Received by (Holder)' : 'Received by'}</div>
        <div class="sig-date"><span>Date:</span><div class="sig-date-line"></div></div>
      </div>
    </section>
  </body></html>`;
  const w = window.open('', '_blank', 'width=900,height=1100');
  if (!w) { toast.error('Popup blocked — allow popups to print'); return; }
  w.document.open();
  w.document.write(html);
  w.document.close();
  // Close the print window once printing ends (Print or Cancel) — it
  // was left open on a bare A4 page, which on a phone has no close.
  w.addEventListener('afterprint', () => w.close());
  // Wait for CDN fonts (Battambang for Khmer + Hanken Grotesk) AND
  // product images to land before the print snapshot fires.
  setTimeout(() => { w.focus(); w.print(); }, 700);
}

/** Settlement Statement print helper — opens a fresh A4 window with
 *  the paper-format payout summary. Renders the parent consignment's
 *  line items (name, qty, sold, retail, commission-per-unit) plus the
 *  headline gross / commission / deductions / net totals so the
 *  supplier receives a full breakdown, not just aggregates. Shared
 *  by the read-only SettlementDialog. */
function printSettlementNote(
  s: settlementsApi.ConsignmentSettlement,
  consignments: consignmentsApi.Consignment[],
  itemsById: Map<string, itemsApi.Item>,
): void {
  const parent = consignments.find(c => c.id === s.consignmentId);
  // v-single-currency-tenants — the settlement's currency (its consignment's).
  const cur = consCurrencyOf(s.currency ?? parent?.currency);
  const fmt = (n: number) => escapeHtml(formatCurrencyAmount(n, cur));
  // v-consignment-flows — In: we sold the vendor's units and pay them.
  const isIn = (s.flow ?? consignmentsApi.flowOf(parent)) === 'in';
  // Sold quantities the operator entered on this settlement — pulled
  // from the persisted line breakdown (V313). Empty on legacy rows
  // written before the column existed; the render falls back to "—".
  const soldById = new Map<string, number>();
  // The unit price and commission as they were when the sale was
  // reported (absent on older rows — the batch's current ones then).
  const priceById = new Map<string, { price?: number | null; commission?: number | null }>();
  for (const l of s.lineBreakdown ?? []) {
    soldById.set(l.consignmentItemId, Number(l.sold) || 0);
    priceById.set(l.consignmentItemId, { price: l.price, commission: l.commission });
  }
  const rowsHtml = (parent?.items ?? []).map((it, i) => {
    const item = itemsById.get(it.stockItemId);
    const name = item?.name ?? '(unknown)';
    const sku  = item?.sku ?? '';
    const img  = (item && resolveAssetUrl(itemsApi.tileImageOf(item))) || '';
    const imgCell = img
      ? `<img src="${escapeHtml(img)}" alt="" style="width:36px;height:36px;object-fit:cover;border:1px solid #ddd;border-radius:2px" />`
      : '<div style="width:36px;height:36px;background:#f3f4f6;border:1px solid #ddd;border-radius:2px"></div>';
    const qty   = it.receivedQty ?? 0;
    const snap  = priceById.get(it.id);
    const price = snap?.price ?? it.sellingPrice ?? 0;
    let commPerUnit = 0;
    if (snap?.commission != null)             commPerUnit = snap.commission;
    else if (it.commissionType === 'amount')  commPerUnit = it.commissionValue ?? 0;
    else if (it.commissionType === 'percent') commPerUnit = price * (it.commissionValue ?? 0) / 100;
    const sold = soldById.get(it.id);
    const soldCell = sold != null ? String(sold) : '—';
    const rowTotal = (sold ?? 0) * price;
    return `<tr>
      <td style="text-align:center;font-family:'JetBrains Mono',monospace">${i + 1}</td>
      <td>${imgCell}</td>
      <td style="font-family:'JetBrains Mono',monospace">${escapeHtml(sku)}</td>
      <td>${escapeHtml(name)}</td>
      <td style="text-align:right;font-family:'JetBrains Mono',monospace">${qty}</td>
      <td style="text-align:right;font-family:'JetBrains Mono',monospace">${soldCell}</td>
      <td style="text-align:right;font-family:'JetBrains Mono',monospace">${fmt(price)}</td>
      <td style="text-align:right;font-family:'JetBrains Mono',monospace">${fmt(commPerUnit)}</td>
      <td style="text-align:right;font-family:'JetBrains Mono',monospace">${fmt(rowTotal)}</td>
    </tr>`;
  }).join('');
  const html = `<!doctype html><html><head>
    <meta charset="utf-8" />
    <title>${escapeHtml(s.settlementNo)}</title>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Battambang:wght@300;400;700&family=Hanken+Grotesk:wght@400;500;600;700&family=JetBrains+Mono:wght@500&display=swap" rel="stylesheet" />
    <style>
      @page { size: A4 portrait; margin: 0; }
      * { box-sizing: border-box; }
      body {
        margin: 0; padding: 20mm;
        font: 12px/1.45 'Hanken Grotesk', 'Battambang', system-ui, sans-serif;
        color: #0b1c30; background: #fff;
      }
      h1 { margin: 0 0 4px; font-size: 24px; letter-spacing: -0.02em; text-transform: uppercase; }
      h3 { font-size: 16px; margin: 0 0 12px; color: #131b2e; }
      .agreement {
        padding: 16px; margin: 24px 0;
        background: #eff4ff; border: 1px solid #c6c6cd; border-radius: 2px;
      }
      .agreement-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; }
      .label { font-size: 11px; font-weight: 600; letter-spacing: 0.05em; text-transform: uppercase; color: #45464d; }
      .value { font-size: 14px; font-weight: 600; margin-top: 2px; }
      .value.mono { font-family: 'JetBrains Mono', monospace; font-size: 13px; }
      .badge {
        display: inline-block; padding: 2px 8px; border-radius: 12px;
        background: #6cf8bb; color: #00714d;
        font-size: 11px; font-weight: 600; letter-spacing: 0.05em; text-transform: uppercase;
      }
      table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 12px; }
      thead th {
        text-align: left; padding: 8px 6px;
        border-bottom: 1px solid #94a3b8;
        font-size: 12px; font-weight: 600; letter-spacing: 0.05em; text-transform: uppercase;
        color: #45464d;
        white-space: nowrap;
      }
      thead th.right { text-align: right; }
      tbody td { padding: 10px 6px; border-bottom: 1px solid #e5e7eb; vertical-align: middle; }
      .totals {
        margin-top: 32px; padding: 16px;
        background: #eff4ff; border: 1px solid #c6c6cd; border-radius: 2px;
      }
      .totals-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 32px; }
      .total-row { display: flex; justify-content: space-between; padding: 4px 0; font-size: 13px; }
      .total-row.net {
        border-top: 1px solid #94a3b8; margin-top: 8px; padding-top: 12px;
        font-size: 16px; font-weight: 700; color: #047857;
      }
      .notes { margin-top: 24px; font-size: 11px; color: #45464d; }
      .signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 64px; margin-top: 48px; }
      .sig-line { border-bottom: 1px solid #c6c6cd; height: 56px; margin-bottom: 8px; }
      .sig-date { display: flex; align-items: center; gap: 8px; margin-top: 8px; font-size: 11px; color: #45464d; }
      .sig-date-line { border-bottom: 1px solid #c6c6cd; width: 128px; height: 16px; }
    </style>
  </head><body>
    <h1>Settlement Statement</h1>

    <section class="agreement">
      <h3>Settlement Details</h3>
      <div class="agreement-grid">
        <div>
          <div class="label">Settlement ID</div>
          <div class="value mono">${escapeHtml(s.settlementNo)}</div>
        </div>
        <div>
          <div class="label">Consignment</div>
          <div class="value mono">${escapeHtml(s.consignmentNo ?? '—')}</div>
        </div>
        <div>
          <div class="label">Status</div>
          <div style="margin-top:4px"><span class="badge">${escapeHtml(settlementsApi.SETTLEMENT_STATUS_LABELS[s.status])}</span></div>
        </div>
        <div>
          <div class="label">${isIn ? 'Vendor' : 'Holder'}</div>
          <div class="value">${escapeHtml(s.consigneeName ?? '—')}</div>
        </div>
        <div>
          <div class="label">Settlement date</div>
          <div class="value mono">${escapeHtml(s.settlementDate)}</div>
        </div>
        <div>
          <div class="label">Period</div>
          <div class="value mono">${escapeHtml(s.periodFrom)} → ${escapeHtml(s.periodTo)}</div>
        </div>
      </div>
    </section>

    ${parent && parent.items.length > 0 ? `
    <section>
      <h3>Line Breakdown</h3>
      <table>
        <thead><tr>
          <th style="width:32px">#</th>
          <th style="width:48px">Product</th>
          <th style="width:80px">Code</th>
          <th>Description</th>
          <th class="right" style="width:48px">Qty</th>
          <th class="right" style="width:56px">Sold</th>
          <th class="right" style="width:88px">Retail</th>
          <th class="right" style="width:96px">Comm/unit</th>
          <th class="right" style="width:96px">Line total</th>
        </tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </section>` : ''}

    <section class="totals">
      <h3>Amounts</h3>
      <div class="totals-grid">
        <div class="total-row"><span>Gross sales</span><span style="font-family:'JetBrains Mono',monospace">${fmt(s.grossSales ?? 0)}</span></div>
        <div class="total-row"><span>${isIn ? 'Commission (ours)' : 'Commission (kept by holder)'}</span><span style="font-family:'JetBrains Mono',monospace">${fmt(s.commissionAmount ?? 0)}</span></div>
        <div class="total-row"><span>Deductions</span><span style="font-family:'JetBrains Mono',monospace">${fmt(s.deductionAmount ?? 0)}</span></div>
        <div class="total-row net" style="grid-column:1 / -1"><span>${isIn ? 'Net due to the vendor' : 'Net due to the company'}</span><span style="font-family:'JetBrains Mono',monospace">${fmt(s.netAmount ?? 0)}</span></div>
        ${s.paidAmount != null ? `<div class="total-row"><span>Paid</span><span style="font-family:'JetBrains Mono',monospace">${fmt(s.paidAmount)}</span></div>
        <div class="total-row"><span>Balance</span><span style="font-family:'JetBrains Mono',monospace">${fmt(s.balance ?? 0)}</span></div>` : ''}
      </div>
    </section>

    ${s.notes ? `<div class="notes"><strong>Notes:</strong> ${escapeHtml(s.notes)}</div>` : ''}

    <section class="signatures">
      <div>
        <div class="sig-line"></div>
        <div class="label">${isIn ? 'Paid by' : 'Paid by (Holder)'}</div>
        <div class="sig-date"><span>Date:</span><div class="sig-date-line"></div></div>
      </div>
      <div>
        <div class="sig-line"></div>
        <div class="label">${isIn ? 'Received by (Vendor)' : 'Received by'}</div>
        <div class="sig-date"><span>Date:</span><div class="sig-date-line"></div></div>
      </div>
    </section>
  </body></html>`;
  const w = window.open('', '_blank', 'width=900,height=1100');
  if (!w) { toast.error('Popup blocked — allow popups to print'); return; }
  w.document.open();
  w.document.write(html);
  w.document.close();
  // Close once printing ends — see printConsignmentNote.
  w.addEventListener('afterprint', () => w.close());
  setTimeout(() => { w.focus(); w.print(); }, 700);
}

/* ------------------------------------------------------------------ */
/* Consignment Add / Edit dialog                                      */
/* ------------------------------------------------------------------ */

interface FormItem {
  id: string | null;
  stockItemId: string;
  /** Order QTY — how many units of this item are on this
   *  consignment line. Per the operator's single-shot model, saving
   *  the consignment posts an OUT (−) stock movement of Order QTY,
   *  so on save we mirror this into {@code soldQty} on the wire. */
  orderQty: string;
  /** Retail Price — what we sell each unit for. Wire field:
   *  {@code sellingPrice}. */
  retailPrice: string;
  /** $ Consignment (per unit) — dollar amount owed to the supplier
   *  for each unit sold on this line. Bidirectionally linked with
   *  {@code commissionAmount}: per-unit sum = Retail Price. Total
   *  supplier owed = qty × supplierAmount. */
  supplierAmount: string;
  /** Commission (per unit) — dollar amount we keep for each unit
   *  sold on this line. Bidirectionally linked with
   *  {@code supplierAmount}. Total Comm. shown in the row = qty ×
   *  commissionAmount. */
  commissionAmount: string;
  /** Pending commission rate (integer percent) — set when a new
   *  line inherits the % from line 0, or when the operator types
   *  a % in Comm mode. The rate is applied to the row's Retail
   *  Price the moment one lands (via item pick or manual entry),
   *  producing the per-unit $ split. Cleared when the operator
   *  types a raw dollar in Comm or $ Consignment (they've overridden
   *  the rate deliberately). UI-only, not persisted. */
  commissionRatePct: string | null;
}

const EMPTY_ITEM: FormItem = {
  id: null, stockItemId: '', orderQty: '0', retailPrice: '0.00',
  supplierAmount: '0.00', commissionAmount: '0.00', commissionRatePct: null,
};

/** A blank line, its zeros in the consignment's currency ("0" for riel / won). */
function blankLine(currency: string): FormItem {
  const z = moneyStr(0, currency);
  return { ...EMPTY_ITEM, retailPrice: z, supplierAmount: z, commissionAmount: z };
}

function ConsignmentDialog({
  open, onOpenChange, editing, copyFrom, consignees, warehouses, employees, vendors, items, itemsLoaded, onConsigneeAdded, onSaved,
  onChanged, readOnly = false,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  editing: consignmentsApi.Consignment | null;
  /** Copy source. When set (and {@code editing} is null), the dialog
   *  opens in NEW-consignment mode with items pre-populated from this
   *  source's lines (their {@code id} stripped so the BE mints fresh
   *  rows), warehouse + notes pre-filled, but supplier LEFT BLANK so
   *  the operator must pick one. Consignment number is auto-minted on
   *  save like any other new consignment. */
  copyFrom?: consignmentsApi.Consignment | null;
  consignees: customersApi.Customer[];
  warehouses: warehousesApi.Warehouse[];
  /** Who can hold a batch or answer for it. */
  employees: employeesApi.Employee[];
  /** Where an In batch comes from. */
  vendors: vendorsApi.Vendor[];
  items: itemsApi.Item[];
  itemsLoaded: boolean;
  onConsigneeAdded: (v: customersApi.Customer) => void;
  onSaved: () => Promise<void> | void;
  /** View mode: after dispatch / close / cancel / a held-stock change —
   *  the list reloads. Without it the viewer shows no actions. */
  onChanged?: () => Promise<void> | void;
  /** View mode — the whole form body is wrapped in a disabled
   *  {@code <fieldset>} so every input/select/button natively
   *  ignores clicks. The header swaps its action row to a Print +
   *  Close pair. Reuses the exact same layout as Edit so the two
   *  modes read as one dialog. */
  readOnly?: boolean;
}) {
  const ccy = usePrimaryCurrency();
  // Map for O(1) name lookup in the picker's "selected" display —
  // avoids items.find() per row-render on a long consignment.
  const itemById = useMemo(() => {
    const m = new Map<string, itemsApi.Item>();
    for (const it of items) m.set(it.id, it);
    return m;
  }, [items]);
  const [consigneeId, setConsigneeId] = useState('');
  /** v-consignment-out — a customer or one of our employees holds it. */
  const [holderType, setHolderType] = useState<consignmentsApi.HolderType>('customer');
  const [holderEmployeeId, setHolderEmployeeId] = useState('');
  const [responsibleEmployeeId, setResponsibleEmployeeId] = useState('');
  /** v-consignment-flows — Internal (warehouse → warehouse), External Out
   *  (our stock with a partner) or External In (a vendor's stock with us). */
  const [flow, setFlow] = useState<consignmentsApi.ConsignmentFlow>('out');
  const [vendorId, setVendorId] = useState('');
  const [toWarehouseId, setToWarehouseId] = useState('');
  /** Out: the partner's person who signs for the goods. */
  const [receiverName, setReceiverName] = useState('');
  const [receiverPhone, setReceiverPhone] = useState('');
  /** The type is fixed once the batch moved stock. */
  const flowLocked = readOnly || !!editing?.dispatchedAt;
  /** A transfer carries no money: no prices, commission or settle-by. */
  const pricedFlow = flow !== 'transfer';
  const vendorOptions = useMemo<PickerOption[]>(() => {
    const out: PickerOption[] = vendors.map(v => ({
      value: v.id, label: v.name, secondary: v.phone || undefined, searchKey: `${v.name} ${v.phone ?? ''}`,
    }));
    if (editing?.vendorId && !out.some(o => o.value === editing.vendorId)) {
      out.push({ value: editing.vendorId, label: editing.consigneeName ?? 'Vendor' });
    }
    return out;
  }, [vendors, editing]);
  const empOptions = useMemo(() => employeeOptions(employees, editing ? [
    { id: editing.holderEmployeeId, name: editing.holderName },
    { id: editing.responsibleEmployeeId, name: editing.responsibleName },
  ] : []), [employees, editing]);
  /** Units of each item this batch already took from stock (a batch that
   *  moved stock — dispatched, or an older draft): they count toward what
   *  its lines may hold again. */
  const tookByItem = useMemo(() => {
    const m = new Map<string, number>();
    if (editing?.dispatchedAt) {
      for (const it of editing.items) m.set(it.stockItemId, (m.get(it.stockItemId) ?? 0) + (it.receivedQty ?? 0));
    }
    return m;
  }, [editing]);
  /** View mode: the batch's history, and the held-stock dialog. */
  const [history, setHistory] = useState<consignmentsApi.ConsignmentMovement[] | null>(null);
  const [stockOpen, setStockOpen] = useState(false);
  const [acting, setActing] = useState(false);
  const confirm = useConfirm();
  const { canUpdate } = useAuth();
  const [warehouseId, setWarehouseId] = useState('');
  const [status, setStatus] = useState<consignmentsApi.ConsignmentStatus>('draft');
  /** What a line may pick. Out: items we have. In: any stock item — the
   *  vendor's units land on it (or its namesake in the warehouse).
   *  Internal: items in the From warehouse. */
  const pickCatalog = useMemo(() => {
    if (flow === 'in') return items.filter(i => i.deductionEnabled !== false);
    if (flow === 'transfer' && warehouseId) return items.filter(i => i.warehouseId === warehouseId);
    return items;
  }, [items, flow, warehouseId]);
  const [startDate, setStartDate] = useState<string>(() => formatLocalDate(new Date(), 'yyyy-MM-dd'));
  const [endDate, setEndDate] = useState<string>('');
  /** Bulk-apply commission % — types a rate here, hits Apply, and
   *  every non-empty line (Retail > 0) gets its per-unit commission
   *  and $ Consignment rewritten to match. Blank rows are skipped so
   *  a stray unpicked line doesn't get filled in behind the operator. */
  const [bulkCommissionPct, setBulkCommissionPct] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<FormItem[]>([{ ...EMPTY_ITEM }]);
  const [saving, setSaving] = useState(false);
  const [nextNumber, setNextNumber] = useState<string>('');
  // Quick-add Supplier state — mirrors POS Customer quick-add
  // (v-pos-customer-searchable). Ref bridges the SearchablePicker's
  // onCreate promise to the sub-dialog: opening the dialog stashes
  // the promise handlers; Cancel rejects them so the picker stays
  // open without a phantom selection.
  const [newConsigneeOpen, setNewConsigneeOpen] = useState(false);
  const [newConsigneeName, setNewConsigneeName] = useState('');
  const [newConsigneePhone, setNewConsigneePhone] = useState('');
  const [newConsigneeSaving, setNewConsigneeSaving] = useState(false);
  const pendingConsigneeCreateRef: MutableRefObject<{
    resolve: (v: PickerOption) => void;
    reject:  (e: Error) => void;
  } | null> = useRef(null);
  /** Column-level unit toggle for the Commission input:
   *   • '$' — operator enters our dollar cut directly (default).
   *   • '%' — operator enters our percent of gross; dollars derived.
   *  Storage on the wire is always dollars ({@code commission_type='amount'});
   *  the toggle is UI-only. */
  const [commissionMode, setCommissionMode] = useState<'$' | '%'>('$');
  /** v-single-currency-tenants — the consignment's currency: the one it
   *  was saved in, else the company's primary (followed until the
   *  operator picks one or prices a line). Every amount in the form is
   *  in it. */
  const [currencyChoice, setCurrencyChoice] = useState<ConsCurrency | null>(null);
  const currency: ConsCurrency = currencyChoice ?? consCurrencyOf(ccy.primary);
  const currencyChoices = consCurrencyChoices(ccy, currency);
  /** Lines already priced in the currency lock it. */
  const currencyLocked = lines.some(l => l.stockItemId);
  const sym = currencySymbol(currency);
  const whole = isWholeUnitCurrency(currency);
  const fmtMoney = (n: number) => formatCurrencyAmount(n, currency);
  const ms = (n: number) => moneyStr(n, currency);
  const rm = (n: number) => roundMoney(n, currency);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setCurrencyChoice(consCurrencyOf(editing.currency));
      setConsigneeId(editing.consigneeId ?? '');
      setHolderType(editing.holderType ?? 'customer');
      setHolderEmployeeId(editing.holderEmployeeId ?? '');
      // An employee holder answers for their own batch — show that as
      // "the holder" rather than naming them twice.
      setResponsibleEmployeeId(editing.responsibleEmployeeId && editing.responsibleEmployeeId !== editing.holderEmployeeId
        ? editing.responsibleEmployeeId : '');
      setFlow(consignmentsApi.flowOf(editing));
      setVendorId(editing.vendorId ?? '');
      setToWarehouseId(editing.toWarehouseId ?? '');
      setReceiverName(editing.receiverName ?? '');
      setReceiverPhone(editing.receiverPhone ?? '');
      setWarehouseId(editing.warehouseId ?? '');
      setStatus(editing.status);
      setStartDate(editing.startDate);
      setEndDate(editing.endDate ?? '');
      setNotes(editing.notes ?? '');
      // Open Edit in % mode by default so the operator reads the
      // agreement rate instead of raw per-unit dollars — matches
      // how consignment terms are negotiated ("30% commission",
      // not "$19.50 per unit").
      setCommissionMode('%');
      // Derive an effective rate from the loaded lines and seed the
      // bulk field with it. Sum(rowComm) ÷ Sum(rowRetail) — when all
      // lines share the same rate this equals that rate exactly;
      // mixed rates surface as the weighted average (still useful
      // as a starting point for Apply-all).
      let totalRetailForRate = 0;
      let totalCommForRate = 0;
      for (const it of editing.items) {
        const q = it.receivedQty ?? 0;
        const p = it.sellingPrice ?? 0;
        const g = q * p;
        totalRetailForRate += g;
        if (it.commissionType === 'amount')       totalCommForRate += q * (it.commissionValue ?? 0);
        else if (it.commissionType === 'percent') totalCommForRate += g * (it.commissionValue ?? 0) / 100;
      }
      const derivedRate = totalRetailForRate > 0
        ? Math.round((totalCommForRate / totalRetailForRate) * 100)
        : 0;
      setBulkCommissionPct(derivedRate > 0 ? String(derivedRate) : '');
      const cur = consCurrencyOf(editing.currency);
      setLines(editing.items.length > 0 ? editing.items.map(it => {
        // Per-unit semantic: supplierPrice + commissionValue (when
        // type='amount') are money PER UNIT, in the consignment's
        // currency. 'percent' back-computes per-unit commission from
        // retail × pct / 100. Supplier per unit = retail − commission
        // per unit.
        const qty   = it.receivedQty ?? 0;
        const price = it.sellingPrice ?? 0;
        let commissionPerUnit = 0;
        if (it.commissionType === 'amount')       commissionPerUnit = it.commissionValue ?? 0;
        else if (it.commissionType === 'percent') commissionPerUnit = price * (it.commissionValue ?? 0) / 100;
        const supplierPerUnit = Math.max(0, price - commissionPerUnit);
        return {
          id: it.id,
          stockItemId: it.stockItemId,
          orderQty: String(qty),
          retailPrice: moneyStr(price, cur),
          supplierAmount:   moneyStr(supplierPerUnit, cur),
          commissionAmount: moneyStr(commissionPerUnit, cur),
          commissionRatePct: null,
        };
      }) : [blankLine(cur)]);
    } else if (copyFrom) {
      // Copy source: mint a fresh consignment carrying every item
      // line from the source but WITHOUT its supplier (operator picks
      // fresh) and without any of the settlement accumulators. The
      // consignment number is server-auto-minted on save. The copy keeps
      // the source's currency — its prices are in it.
      const cur = consCurrencyOf(copyFrom.currency);
      setCurrencyChoice(cur);
      setConsigneeId('');
      setHolderType(copyFrom.holderType === 'employee' ? 'employee' : 'customer');
      setHolderEmployeeId('');
      setResponsibleEmployeeId('');
      // Same type and warehouses; the partner / vendor is picked fresh.
      setFlow(consignmentsApi.flowOf(copyFrom));
      setVendorId('');
      setToWarehouseId(copyFrom.toWarehouseId ?? '');
      setReceiverName('');
      setReceiverPhone('');
      setWarehouseId(copyFrom.warehouseId ?? '');
      // Same 'active' default as blank-create so the primary Create
      // button commits a live agreement (matches operator intent when
      // duplicating an in-flight consignment).
      setStatus('active');
      setStartDate(formatLocalDate(new Date(), 'yyyy-MM-dd'));
      setEndDate('');
      // Copy opens in % mode — same reasoning as Edit: the operator is
      // re-reading an existing agreement's commission structure.
      setCommissionMode('%');
      let totalRetailForRate = 0;
      let totalCommForRate = 0;
      for (const it of copyFrom.items) {
        const q = it.receivedQty ?? 0;
        const p = it.sellingPrice ?? 0;
        const g = q * p;
        totalRetailForRate += g;
        if (it.commissionType === 'amount')       totalCommForRate += q * (it.commissionValue ?? 0);
        else if (it.commissionType === 'percent') totalCommForRate += g * (it.commissionValue ?? 0) / 100;
      }
      const derivedRate = totalRetailForRate > 0
        ? Math.round((totalCommForRate / totalRetailForRate) * 100)
        : 0;
      setBulkCommissionPct(derivedRate > 0 ? String(derivedRate) : '');
      setNotes(copyFrom.notes ?? '');
      setLines(copyFrom.items.length > 0 ? copyFrom.items.map(it => {
        const qty   = it.receivedQty ?? 0;
        const price = it.sellingPrice ?? 0;
        let commissionPerUnit = 0;
        if (it.commissionType === 'amount')       commissionPerUnit = it.commissionValue ?? 0;
        else if (it.commissionType === 'percent') commissionPerUnit = price * (it.commissionValue ?? 0) / 100;
        const supplierPerUnit = Math.max(0, price - commissionPerUnit);
        return {
          // id=null forces the BE to insert a NEW consignment_items
          // row instead of touching the source's line.
          id: null,
          stockItemId: it.stockItemId,
          orderQty: String(qty),
          retailPrice: moneyStr(price, cur),
          supplierAmount:   moneyStr(supplierPerUnit, cur),
          commissionAmount: moneyStr(commissionPerUnit, cur),
          commissionRatePct: null,
        };
      }) : [blankLine(cur)]);
      void consignmentsApi.nextNumber().then(r => setNextNumber(r.consignmentNo)).catch(() => setNextNumber(''));
    } else {
      // A new consignment follows the company's primary (see currency).
      setCurrencyChoice(null);
      setConsigneeId('');
      setHolderType('customer');
      setHolderEmployeeId('');
      setResponsibleEmployeeId('');
      setFlow('out');
      setVendorId('');
      setToWarehouseId('');
      setReceiverName('');
      setReceiverPhone('');
      setWarehouseId('');
      // Create-mode default is 'active' — Draft is now an explicit
      // footer button, so if the operator hits the primary Create
      // action they get a live agreement, not a draft.
      setStatus('active');
      setStartDate(formatLocalDate(new Date(), 'yyyy-MM-dd'));
      setEndDate('');
      // Create starts in $ mode with an empty bulk field — no data
      // to derive a rate from yet.
      setCommissionMode('$');
      setBulkCommissionPct('');
      setNotes('');
      setLines([blankLine(consCurrencyOf(ccy.primary))]);
      void consignmentsApi.nextNumber().then(r => setNextNumber(r.consignmentNo)).catch(() => setNextNumber(''));
    }
  }, [open, editing, copyFrom]);

  // View mode reads the batch's history.
  useEffect(() => {
    if (!open || !readOnly || !editing) { setHistory(null); return; }
    let alive = true;
    consignmentsApi.history(editing.id)
      .then(h => { if (alive) setHistory(h); })
      .catch(() => { if (alive) setHistory([]); });
    return () => { alive = false; };
  }, [open, readOnly, editing?.id]);

  /** Dispatch / close / cancel from the viewer — each moves stock, so
   *  each is confirmed first. */
  const act = async (next: 'active' | 'closed' | 'cancelled') => {
    if (!editing) return;
    const f = consignmentsApi.flowOf(editing);
    const go = consignmentsApi.goLabel(f);
    const ask = {
      active:    { title: `${go} ${editing.consignmentNo}?`, confirmLabel: go,
                   message: goMessage(f, editing.warehouseName, editing.toWarehouseName) },
      closed:    { title: `Close ${editing.consignmentNo}?`, confirmLabel: 'Close batch',
                   message: f === 'in'
                     ? 'Whatever is still on the shelf goes back to the vendor. Payments can still be recorded.'
                     : 'Whatever the holder still has comes back to the warehouse. Payments can still be recorded.' },
      cancelled: { title: `Cancel ${editing.consignmentNo}?`, confirmLabel: 'Cancel batch', variant: 'destructive' as const,
                   message: f === 'in'
                     ? 'Nothing was sold, so every unit goes back to the vendor.'
                     : 'Nothing was sold, so every unit comes back to the warehouse.' },
    }[next];
    if (!(await confirm(ask))) return;
    setActing(true);
    try {
      const r = await consignmentsApi.setStatus(editing.id, next);
      toast.success(`${r.consignmentNo}: ${consignmentsApi.statusLabel(r)}`);
      await onChanged?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed');
    } finally {
      setActing(false);
    }
  };

  const setLine = (idx: number, patch: Partial<FormItem>) =>
    setLines(prev => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  const addLine = () =>
    setLines(prev => {
      // New lines inherit the commission RATE (%) from line 0 —
      // not the raw dollar amounts — so a line with a different
      // Retail Price doesn't end up with a nonsensical Comm % (e.g.
      // supplier's $45.50 fixed against an $18 retail item would
      // give 108%). Rate is applied when the row gets a Retail
      // Price (via item pick or manual entry); dollar fields start
      // at 0 so an unfilled new line reads as blank, not phantom.
      const first = prev[0];
      let ratePct: string | null = null;
      if (first) {
        if (first.commissionRatePct != null) {
          ratePct = first.commissionRatePct;
        } else {
          const p = Number(first.retailPrice) || 0;
          const c = Number(first.commissionAmount) || 0;
          if (p > 0) ratePct = String(Math.round((c / p) * 100));
        }
      }
      return [...prev, { ...blankLine(currency), commissionRatePct: ratePct }];
    });
  const removeLine = (idx: number) => setLines(prev => prev.filter((_, i) => i !== idx));

  /** Bulk-apply the current {@link bulkCommissionPct} to every line
   *  whose Retail Price > 0. Blank rows (no Retail entered yet) are
   *  skipped so a stray unpicked line isn't rewritten behind the
   *  operator. Percent is clamped 0–100, dollars kept at 2 decimals. */
  const applyBulkCommission = () => {
    const pct = Math.min(100, Math.max(0, Math.round(Number(bulkCommissionPct) || 0)));
    if (!bulkCommissionPct.trim()) {
      toast.error('Enter a percentage first');
      return;
    }
    let touched = 0;
    setLines(prev => prev.map(l => {
      const retail = Number(l.retailPrice) || 0;
      if (retail <= 0) return l;
      const commission = rm(retail * pct / 100);
      touched += 1;
      return {
        ...l,
        commissionAmount: ms(commission),
        supplierAmount:   ms(Math.max(0, retail - commission)),
      };
    }));
    if (touched === 0) toast.info('No lines with a Retail Price to apply to');
    else toast.success(`Applied ${pct}% to ${touched} line${touched === 1 ? '' : 's'}`);
  };

  const save = async (statusOverride?: consignmentsApi.ConsignmentStatus) => {
    if (flow === 'out' && holderType === 'customer' && !consigneeId) { toast.error('Choose the partner who holds the goods'); return; }
    if (flow === 'out' && holderType === 'employee' && !holderEmployeeId) { toast.error('Choose the employee who holds the goods'); return; }
    if (flow === 'in' && !vendorId) { toast.error('Choose the vendor whose stock you receive'); return; }
    if (flow === 'transfer') {
      if (!warehouseId || !toWarehouseId) { toast.error('Choose both warehouses'); return; }
      if (warehouseId === toWarehouseId) { toast.error('Pick two different warehouses'); return; }
    }
    if (!startDate) { toast.error('Start date is required'); return; }
    const cleanLines = lines.filter(l => l.stockItemId);
    if (cleanLines.length === 0) { toast.error('At least one line item is required'); return; }
    // Enforce Order QTY > 0 on every line — a zero-qty consignment
    // row makes no sense (nothing to hand over → nothing to
    // decrement / settle). Blocks both Create and Save-changes.
    const zeroQtyLine = cleanLines.find(l => (Number(l.orderQty) || 0) <= 0);
    if (zeroQtyLine) {
      const it = items.find(i => i.id === zeroQtyLine.stockItemId);
      toast.error(`Order QTY must be greater than 0${it ? ` — "${it.name}"` : ''}`);
      return;
    }
    const nextStatus = statusOverride ?? status;
    // A transfer is done in one step — ask before the stock moves.
    if (flow === 'transfer' && nextStatus === 'active' && !(await confirm({
      title: 'Transfer the stock?',
      message: goMessage('transfer', warehouses.find(w => w.id === warehouseId)?.name, warehouses.find(w => w.id === toWarehouseId)?.name),
      confirmLabel: 'Transfer',
    }))) return;
    const out = flow === 'out';
    setSaving(true);
    try {
      const req: consignmentsApi.ConsignmentRequest = {
        flow,
        holderType: flow === 'in' ? 'vendor' : flow === 'transfer' ? 'warehouse' : holderType,
        consigneeId: out && holderType === 'customer' ? consigneeId : null,
        holderEmployeeId: out && holderType === 'employee' ? holderEmployeeId : null,
        vendorId: flow === 'in' ? vendorId : null,
        toWarehouseId: flow === 'transfer' ? toWarehouseId : null,
        receiverName: out ? receiverName.trim() || null : null,
        receiverPhone: out ? receiverPhone.trim() || null : null,
        responsibleEmployeeId: responsibleEmployeeId || null,
        warehouseId: warehouseId || null,
        // statusOverride wins so the Draft button can commit as
        // 'draft' without racing setState.
        status: nextStatus,
        startDate,
        endDate: endDate || null,
        // settlement_period no longer surfaced in the form; keeping
        // the wire field null preserves BE compat.
        settlementPeriod: null,
        notes: notes.trim() || null,
        // Order QTY is what goes out to the holder; it leaves stock when
        // the batch is dispatched (active), not on a draft save. Sold /
        // returned move only through settlements and the held-stock
        // actions — the server keeps its own counts.
        //
        // Per-unit dollar model: supplierPrice and commissionValue
        // (with commissionType='amount') are both dollars PER UNIT
        // — matching the schema's original intent and the operator's
        // mental model ("Cola: $65 retail, $45.50 to supplier, $19.50
        // commission — all per bottle; times qty gives the totals").
        items: cleanLines.map((l, idx) => {
          const qty = Number(l.orderQty) || 0;
          // A transfer carries no money — the lines are item + qty.
          const priced = flow !== 'transfer';
          const commissionPerUnit = priced ? Number(l.commissionAmount) || 0 : 0;
          const supplierPerUnit   = priced ? Number(l.supplierAmount) || 0 : 0;
          return {
            id: l.id,
            stockItemId: l.stockItemId,
            receivedQty:  qty,
            soldQty:      0,
            returnedQty:  0,
            adjustedQty:  0,
            supplierPrice: supplierPerUnit,
            sellingPrice:  priced ? Number(l.retailPrice) || 0 : 0,
            commissionType: 'amount' as const,
            commissionValue: commissionPerUnit,
            sortOrder: idx,
          };
        }),
        // v-single-currency-tenants — every price above is in it.
        currency,
      };
      if (editing) {
        const saved = await consignmentsApi.update(editing.id, req);
        toast.success(saved.status !== 'draft' ? `${goneLabel(flow)} ${saved.consignmentNo}` : `Saved ${saved.consignmentNo}`);
      } else {
        const created = await consignmentsApi.create(req);
        toast.success(created.status !== 'draft' ? `${goneLabel(flow)} ${created.consignmentNo}` : `Saved draft ${created.consignmentNo}`);
      }
      await onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Two-panel layout: fixed header (title + action buttons)
          on top, scrolling body below. Overrides the DialogContent
          default padding via `p-0` so we own the vertical rhythm
          and can control which region scrolls. */}
      <DialogContent className="sm:max-w-4xl max-h-[90vh] flex flex-col p-0 gap-0">
        <div className="px-6 pt-6 pb-4 border-b bg-white shrink-0">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <DialogTitle className="text-lg font-semibold flex items-center gap-1.5">
                <span>
                  {readOnly && editing
                    ? `View ${editing.consignmentNo}`
                    : editing
                      ? `Edit ${editing.consignmentNo}`
                      : copyFrom
                        ? `Copy of ${copyFrom.consignmentNo}`
                        : 'New Consignment'}
                </span>
                {/* Info icon on Create — hovering surfaces the
                    auto-mint format that used to live inline in the
                    description. Kept out of the visible header so
                    the top bar stays clean. */}
                {!editing && !readOnly && (
                  <button
                    type="button"
                    className="text-gray-400 hover:text-gray-600 transition"
                    title={
                      `Server auto-mints the consignment number (C-YYMM-001) on save.\n\n` +
                      `Format:\n` +
                      `  C     — Consignment prefix\n` +
                      `  YY    — 2-digit year (e.g. 26 for 2026)\n` +
                      `  MM    — 2-digit month (e.g. 08 for August)\n` +
                      `  001   — sequence within that month, zero-padded\n\n` +
                      (nextNumber ? `Next: ${nextNumber}` : '')
                    }
                    aria-label="Consignment number format info"
                  >
                    <Info className="h-3.5 w-3.5" />
                  </button>
                )}
              </DialogTitle>
              {/* Description kept for Radix a11y but hidden visually
                  — the tooltip above carries the same content. */}
              <DialogDescription className="sr-only">
                {readOnly && editing
                  ? `Viewing ${editing.consignmentNo}`
                  : editing
                    ? `Editing ${editing.consignmentNo}`
                    : 'Server auto-mints the consignment number (C-YYMM-001) on save.'}
              </DialogDescription>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4 min-w-0">
        {/* Fieldset with native `disabled` inheritance — every input,
            select and button inside stops responding when readOnly.
            The `contents` display keeps layout identical to the
            unwrapped form (no extra box, no shifted spacing). */}
        <fieldset disabled={readOnly} className="contents">
        <div className="space-y-4">

        {/* v-consignment-flows — Internal moves stock between our
            warehouses; External sends ours Out to a partner or takes a
            vendor's stock In. Fixed once stock has moved. */}
        <div className="flex flex-wrap items-center gap-2">
          <Label className="text-xs mr-1">Type</Label>
          <Segmented
            label="Type"
            value={flow === 'transfer' ? 'internal' : 'external'}
            options={[{ key: 'internal', label: 'Internal' }, { key: 'external', label: 'External' }]}
            disabled={flowLocked}
            onChange={k => setFlow(k === 'internal' ? 'transfer' : 'out')}
          />
          {flow !== 'transfer' && (
            <Segmented
              label="Direction"
              value={flow}
              options={[{ key: 'out', label: 'Out' }, { key: 'in', label: 'In' }]}
              disabled={flowLocked}
              onChange={k => setFlow(k)}
            />
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          {flow === 'transfer' && (
            <>
              <div className="space-y-1">
                <Label className="text-xs">From warehouse <span className="text-red-500">*</span></Label>
                <DropdownSelect value={warehouseId} onChange={e => setWarehouseId(e.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-white px-2 text-sm">
                  <option value="">Select…</option>
                  {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                </DropdownSelect>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">To warehouse <span className="text-red-500">*</span></Label>
                <DropdownSelect value={toWarehouseId} onChange={e => setToWarehouseId(e.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-white px-2 text-sm">
                  <option value="">Select…</option>
                  {warehouses.filter(w => w.id !== warehouseId || w.id === toWarehouseId)
                    .map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                </DropdownSelect>
              </div>
            </>
          )}
          {flow === 'in' && (
            <>
              <div className="space-y-1">
                <Label className="text-xs">Vendor <span className="text-red-500">*</span></Label>
                <SearchablePicker
                  className="h-9"
                  placeholder="Select vendor…"
                  searchPlaceholder="Search name / phone…"
                  emptyResultsLabel="No vendor matches."
                  allowClear={false}
                  value={vendorId}
                  onChange={setVendorId}
                  options={vendorOptions}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">To warehouse</Label>
                <DropdownSelect value={warehouseId} onChange={e => setWarehouseId(e.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-white px-2 text-sm">
                  <option value="">— None —</option>
                  {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                </DropdownSelect>
              </div>
            </>
          )}
          {flow === 'out' && (
            <>
              <div className="space-y-1">
                <Label className="text-xs">{holderType === 'employee' ? 'Holder' : 'Partner'} <span className="text-red-500">*</span></Label>
                {holderType === 'employee' ? (
                  /* Older batches held by one of our employees. */
                  <SearchablePicker
                    className="h-9"
                    placeholder="Select employee…"
                    searchPlaceholder="Search name / ID…"
                    emptyResultsLabel="No employee matches."
                    allowClear={false}
                    value={holderEmployeeId}
                    onChange={setHolderEmployeeId}
                    options={empOptions}
                  />
                ) : (
                  /* Search-as-you-type picker with inline "+ Create" — same
                     UX as the POS page's Customer picker so operators build
                     the partner list without leaving the consignment flow. */
                  <SearchablePicker
                    className="h-9"
                    placeholder="Select partner…"
                    searchPlaceholder="Search name / phone…"
                    emptyResultsLabel="No customer matches — type a name to create."
                    allowClear={false}
                    value={consigneeId}
                    onChange={setConsigneeId}
                    onCreate={async (name) => new Promise<PickerOption>((resolve, reject) => {
                      // Bridge the picker's onCreate to the quick-add
                      // sub-dialog: stash the promise handlers so Save can
                      // resolve them and Cancel can reject them cleanly.
                      pendingConsigneeCreateRef.current = { resolve, reject };
                      setNewConsigneeName(name);
                      setNewConsigneePhone('');
                      setNewConsigneeOpen(true);
                    })}
                    createLabel={q => `Add "${q}" as a new customer`}
                    options={[...consignees, ...(editing?.consigneeId && !consignees.some(v => v.id === editing.consigneeId)
                      ? [{ id: editing.consigneeId, name: editing.consigneeName ?? 'Customer' } as customersApi.Customer] : [])].map(v => {
                      const phone = (v.phone ?? '').trim();
                      // Last-4 phone tail as secondary — two same-name
                      // partners still distinguishable. Full phone stays in
                      // the search haystack so typing "01234" still matches.
                      const phoneTail = phone.length >= 4 ? '••' + phone.slice(-4) : phone || undefined;
                      return {
                        value: v.id,
                        label: v.name,
                        secondary: phoneTail,
                        searchKey: `${v.name} ${phone}`,
                      };
                    })}
                  />
                )}
              </div>
              <div className="space-y-1">
                {/* The partner's person who signs for the goods. */}
                <Label className="text-xs">Receiver in charge</Label>
                <div className="flex gap-2">
                  <Input value={receiverName} onChange={e => setReceiverName(e.target.value)}
                    placeholder="Name" maxLength={120} className="h-9 flex-1 min-w-0" />
                  <Input value={receiverPhone} onChange={e => setReceiverPhone(e.target.value)}
                    placeholder="Phone" inputMode="tel" maxLength={40} className="h-9 w-36" />
                </div>
              </div>
            </>
          )}
          <div className="space-y-1">
            {/* Out: our employee who answers for the batch. In / Internal:
                our employee who takes the stock in at the warehouse. */}
            <Label className="text-xs">{flow === 'out' ? 'Responsible' : 'Receiver in charge'}</Label>
            <SearchablePicker
              className="h-9"
              placeholder={flow === 'out' && holderType === 'employee' ? 'The holder' : 'Optional'}
              emptyLabel="None"
              triggerEmptyLabel={flow === 'out' && holderType === 'employee' ? 'The holder' : 'None'}
              searchPlaceholder="Search name / ID…"
              emptyResultsLabel="No employee matches."
              value={responsibleEmployeeId}
              onChange={setResponsibleEmployeeId}
              options={empOptions}
            />
          </div>
          {flow === 'out' && (
            <div className="space-y-1">
              <Label className="text-xs">Warehouse</Label>
              <DropdownSelect
                value={warehouseId}
                onChange={e => setWarehouseId(e.target.value)}
                className="h-9 w-full rounded-md border border-input bg-white px-2 text-sm"
              >
                <option value="">— None —</option>
                {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
              </DropdownSelect>
            </div>
          )}
          <div className="space-y-1">
            <Label className="text-xs">Start date <span className="text-red-500">*</span></Label>
            <DateInput value={startDate} onChange={v => setStartDate(v ?? '')} className="h-9 w-full" />
          </div>
          {pricedFlow && (<>
          <div className="space-y-1">
            <Label className="text-xs">Settle by</Label>
            <DateInput value={endDate || null} onChange={v => setEndDate(v ?? '')} className="h-9 w-full" min={startDate || undefined} />
          </div>
          <div className="space-y-1">
            {/* Just the field's name — the Apply button beside it already
                says what it does. */}
            <Label className="text-xs">Commission %</Label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Input
                  type="number" min={0} max={100} step="1"
                  value={bulkCommissionPct}
                  onChange={e => setBulkCommissionPct(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); applyBulkCommission(); } }}
                  placeholder="e.g. 30"
                  className="h-9 pr-6 tabular-nums"
                />
                <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-gray-400">%</span>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={applyBulkCommission}
                className="h-9"
                title={`Rewrite ${sym} Consignment + Comm. on every line where Retail Price is set. Blank rows are skipped.`}
              >
                Apply
              </Button>
            </div>
          </div>
          {/* v-single-currency-tenants — the currency every amount on this
              consignment is in. Locked once a line is priced in it. */}
          {(currencyChoices.length > 1 || currency !== 'USD') && (
            <div className="space-y-1" title={currencyLocked && !readOnly ? 'Remove the lines to change the currency' : undefined}>
              <Label className="text-xs">Currency</Label>
              <DropdownSelect
                value={currency}
                onChange={e => setCurrencyChoice(e.target.value as ConsCurrency)}
                disabled={currencyLocked}
                className="h-9 w-full rounded-md border border-input bg-white px-2 text-sm"
              >
                {currencyChoices.map(c => <option key={c} value={c}>{CONS_CURRENCY_LABEL[c]}</option>)}
              </DropdownSelect>
            </div>
          )}
          </>)}
        </div>

        <div className="space-y-2 mt-4">
          <div className="flex items-center justify-between">
            <div>
              <Label className="text-xs font-semibold">Line items <span className="text-red-500">*</span></Label>
              <p className="text-[11px] text-gray-500 mt-0.5">
                {flow === 'transfer'
                  ? <>Each line moves to the other warehouse on <span className="font-medium">Transfer</span>.</>
                  : flow === 'in'
                    ? <>Each line goes <span className="font-medium text-emerald-700">into stock</span> when the batch is received.</>
                    : <>Each line goes <span className="font-medium text-red-600">out of stock</span> when the batch is dispatched.</>}
              </p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={addLine} className="h-7">
              <Plus className="h-3 w-3 mr-1" /> Add line
            </Button>
          </div>
          <div className="border rounded-md overflow-x-auto">
            <ListTable className="max-h-[60vh]">
              <TableHeader>
                <TableRow>
                  <TableHead>Item <span className="text-red-500">*</span></TableHead>
                  <TableHead className="text-right w-24">Order QTY</TableHead>
                  {pricedFlow && (<>
                  <TableHead className="text-right w-24">Retail Price</TableHead>
                  <TableHead className="text-right w-28" title={flow === 'in' ? "What the vendor gets per unit sold" : 'What the company gets per unit sold'}>
                    {flow === 'in' ? `${sym} Vendor's` : `${sym} Consignment`}
                  </TableHead>
                  <TableHead className="text-right w-32">
                    <div className="inline-flex items-center gap-1.5 justify-end">
                      <span title={flow === 'in' ? 'What we keep per unit sold' : 'What the holder keeps per unit sold'}>{flow === 'in' ? 'Ours' : 'Comm.'}</span>
                      {/* Unit toggle — flips every Commission input in
                          the table between money and % without changing
                          storage. Percent mode derives the amount from
                          gross on save. ('$' is the mode's key; it shows
                          the consignment's own symbol.) */}
                      <DropdownSelect
                        value={commissionMode}
                        onChange={e => setCommissionMode(e.target.value as '$' | '%')}
                        className="h-6 text-[11px] rounded border border-input bg-white px-1 font-normal"
                        title="Enter commission as an amount or as a percent of gross"
                      >
                        <option value="$">{sym}</option>
                        <option value="%">%</option>
                      </DropdownSelect>
                    </div>
                  </TableHead>
                  <TableHead className="text-right w-28">Total</TableHead>
                  <TableHead className="text-right w-28">{flow === 'in' ? 'Total ours' : 'Total Comm.'}</TableHead>
                  </>)}
                  <TableHead className="w-10"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {/* Bulk-apply "Commission %" holding a value locks
                    every row's Comm. input — the operator has signaled
                    a global rate; per-row edits would fight the Apply
                    button. Clearing the bulk input re-enables edits. */}
                {lines.map((l, idx) => {
                  const bulkLocked = bulkCommissionPct.trim() !== '';
                  const qty   = Number(l.orderQty) || 0;
                  const price = Number(l.retailPrice) || 0;
                  // Per-unit semantic: the split rows are dollars per
                  // one unit; totals scale with qty.
                  const commissionPerUnit = Number(l.commissionAmount) || 0;
                  const supplierPerUnit   = Number(l.supplierAmount)   || 0;
                  const total     = qty * price;                 // Retail × qty
                  const totalComm = qty * commissionPerUnit;     // Commission × qty
                  // Drift: the per-unit split should sum to Retail
                  // Price. Changing retail with a rate lock keeps it
                  // in sync; a manual $ edit without adjusting the
                  // other side surfaces here.
                  const perUnitDrift = Math.abs(commissionPerUnit + supplierPerUnit - price);
                  const drift = perUnitDrift > (whole ? 0.5 : 0.005);
                  return (
                    <TableRow key={idx}>
                      <TableCell>
                        {/* Same package-icon-popover picker Invoices uses,
                            for consistency across all line-item forms.
                            requireStock=false — consignment items are
                            supplier-owned drop-ins, not pulled from our
                            on-hand inventory (matches Bills/Quotations). */}
                        <div className="flex items-center gap-1.5">
                          <StockItemPicker
                            priceIn={{ currency, company: ccy }}
                            catalog={pickCatalog}
                            loaded={itemsLoaded}
                            onOpen={() => { /* eagerly loaded by parent */ }}
                            selectedId={l.stockItemId}
                            // Consignments hold on-hand stock we're
                            // handing over to the supplier's agreement
                            // and posting as an OUT movement — so the
                            // picker must show only items with actual
                            // inventory (Order Qty then caps at that).
                            requireStock={flow !== 'in'}
                            // Strict layer: non-inventory items
                            // (services / digital) still get filtered
                            // even though they'd pass isItemSellable —
                            // physical goods only for consignment.
                            positiveStockOnly={flow !== 'in'}
                            onPick={si => {
                              // A transfer line is the item and a qty.
                              if (flow === 'transfer') { setLine(idx, { stockItemId: si.id }); return; }
                              // Item pick unconditionally overwrites
                              // Retail Price with the catalog's sell
                              // price, in the consignment's currency.
                              // Same cascade priority as the Retail
                              // input: bulk % → line rate lock →
                              // fallback 100% when $ Consignment=0.
                              // A priced line locks the currency.
                              setCurrencyChoice(currency);
                              const converted = itemPriceIn(si.unitPrice, si.currency, currency, ccy);
                              if (converted == null) {
                                toast.error(`No ${currencyWord(si.currency, false)} rate — set one in Accounting settings to price this item in ${currencyWord(currency, true)}.`);
                                setLine(idx, { stockItemId: si.id });
                                return;
                              }
                              const newRetail = converted;
                              const patch: Partial<FormItem> = {
                                stockItemId: si.id,
                                retailPrice: ms(newRetail),
                              };
                              const bulkPct = Number(bulkCommissionPct) || 0;
                              if (bulkCommissionPct.trim() !== '' && bulkPct > 0) {
                                const comm = rm(newRetail * bulkPct / 100);
                                patch.commissionAmount = ms(comm);
                                patch.supplierAmount   = ms(Math.max(0, newRetail - comm));
                              } else if (l.commissionRatePct != null) {
                                const rate = Number(l.commissionRatePct) || 0;
                                const comm = rm(newRetail * rate / 100);
                                patch.commissionAmount = ms(comm);
                                patch.supplierAmount   = ms(Math.max(0, newRetail - comm));
                              } else if ((Number(l.supplierAmount) || 0) === 0) {
                                patch.commissionAmount = ms(newRetail);
                              }
                              setLine(idx, patch);
                            }}
                          />
                          <div className="text-sm truncate min-w-0 flex-1">
                            {l.stockItemId && itemById.get(l.stockItemId)
                              ? <span className="text-gray-900">{itemById.get(l.stockItemId)!.name}</span>
                              : <span className="text-gray-400">Select item…</span>}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        {/* Order QTY — pure scalar; per-unit split
                            doesn't move with qty. Capped at the
                            picked item's on-hand stock — consignment
                            posts an OUT movement, so we can't
                            transfer more units than we hold. */}
                        {(() => {
                          const capped = flow !== 'in';
                          const stockCap = l.stockItemId
                            ? Number(itemById.get(l.stockItemId)?.stockQty ?? 0) + (tookByItem.get(l.stockItemId) ?? 0)
                            : 0;
                          const qtyN = Number(l.orderQty) || 0;
                          // View: the units are already out — no cap to show.
                          const qtyOver = capped && !readOnly && qtyN > stockCap;
                          // Red border also fires on qty=0 for an
                          // already-picked item — Save will block
                          // that state, so surface it visually first.
                          const qtyZero = !!l.stockItemId && qtyN <= 0;
                          const badBorder = !readOnly && (qtyOver || qtyZero);
                          return (
                            <>
                              <Input
                                type="number"
                                min={1}
                                max={capped && l.stockItemId ? stockCap : undefined}
                                value={l.orderQty}
                                onChange={e => {
                                  const v = Number(e.target.value) || 0;
                                  const clamped = capped && l.stockItemId ? Math.min(v, stockCap) : v;
                                  setLine(idx, { orderQty: String(clamped) });
                                }}
                                className={`h-8 text-xs text-right tabular-nums ${badBorder ? 'border-red-400' : ''}`}
                              />
                              {capped && l.stockItemId && !readOnly && (
                                <div className="text-[10px] text-gray-500 mt-0.5 tabular-nums text-right">
                                  In stock: {stockCap.toLocaleString('en-US')}
                                </div>
                              )}
                            </>
                          );
                        })()}
                      </TableCell>
                      {pricedFlow && (<>
                      <TableCell>
                        {/* Retail Price (per unit). Cascade priority:
                             1. Bulk "Commission %" set → force split
                                to match bulk (Comm % stays locked,
                                $ Consignment adjusts). This is the
                                operator's "apply-all" intent — while
                                bulk holds a value, Retail edits keep
                                every line at that rate.
                             2. Otherwise if $ Consignment is still 0
                                (unset) → seed Comm = Retail so the
                                fresh line reads 100%.
                             3. Otherwise leave the split alone. */}
                        <Input type="number" min={0} step={whole ? '1' : '0.01'} value={l.retailPrice}
                          onChange={e => {
                            const newRetail = Number(e.target.value) || 0;
                            const patch: Partial<FormItem> = { retailPrice: e.target.value };
                            const bulkPct = Number(bulkCommissionPct) || 0;
                            if (bulkCommissionPct.trim() !== '' && bulkPct > 0) {
                              const comm = rm(newRetail * bulkPct / 100);
                              patch.commissionAmount = ms(comm);
                              patch.supplierAmount   = ms(Math.max(0, newRetail - comm));
                            } else if ((Number(l.supplierAmount) || 0) === 0) {
                              patch.commissionAmount = ms(newRetail);
                            }
                            setLine(idx, patch);
                          }}
                          className="h-8 text-xs text-right tabular-nums" />
                      </TableCell>
                      <TableCell>
                        {/* $ Consignment (per unit) — supplier's
                            price per unit. Bidirectional with Comm.
                            (relationship #1): editing this auto-fills
                            Commission so the per-unit split sums to
                            Retail Price. Also clears any pending rate
                            lock — a raw $ edit is a deliberate
                            override of any inherited %. */}
                        <Input type="number" min={0} step={whole ? '1' : '0.01'} value={l.supplierAmount}
                          onChange={e => {
                            const supplier = Number(e.target.value) || 0;
                            setLine(idx, {
                              supplierAmount: e.target.value,
                              commissionAmount: ms(Math.max(0, price - supplier)),
                              commissionRatePct: null,
                            });
                          }}
                          className="h-8 text-xs text-right tabular-nums" />
                      </TableCell>
                      <TableCell>
                        {/* Commission — our cut. Input format is
                            driven by the column header's toggle:
                              $ mode → raw dollars (current behavior).
                              % mode → percent of gross; dollars
                                       derived so save stays canonical. */}
                        {commissionMode === '$' ? (
                          // Commission (per unit) in $ mode.
                          // Bidirectional with $ Consignment: editing
                          // this rebalances supplier so the per-unit
                          // split sums to Retail. Clears any rate
                          // lock — a raw $ is a deliberate override.
                          <Input type="number" min={0} step={whole ? '1' : '0.01'} value={l.commissionAmount}
                            disabled={bulkLocked}
                            onChange={e => {
                              const commission = Number(e.target.value) || 0;
                              setLine(idx, {
                                commissionAmount: e.target.value,
                                supplierAmount: ms(Math.max(0, price - commission)),
                                commissionRatePct: null,
                              });
                            }}
                            className="h-8 text-xs text-right tabular-nums text-emerald-700 font-medium disabled:opacity-60 disabled:cursor-not-allowed" />
                        ) : (
                          <div className="relative">
                            <Input type="number" min={0} max={100} step="1"
                              // Integer-only percent (## format). When
                              // Retail > 0, derive % from the per-unit
                              // commission so the display stays in
                              // sync with any $ edits. When Retail = 0
                              // (blank row from Add-line inheritance),
                              // fall back to commissionRatePct so the
                              // inherited rate is visible before an
                              // item is picked.
                              disabled={bulkLocked}
                              value={price > 0
                                ? String(Math.round((Number(l.commissionAmount) || 0) / price * 100))
                                : (l.commissionRatePct ?? '0')}
                              onChange={e => {
                                const pct = Math.min(100, Math.max(0, Math.round(Number(e.target.value) || 0)));
                                // Per-unit commission = retail × pct%.
                                const commission = rm(price * pct / 100);
                                setLine(idx, {
                                  commissionAmount: ms(commission),
                                  supplierAmount: ms(Math.max(0, price - commission)),
                                  // Typed % IS the rate lock — set so
                                  // subsequent item picks apply it to
                                  // the new Retail without retyping.
                                  commissionRatePct: String(pct),
                                });
                              }}
                              className="h-8 text-xs text-right tabular-nums text-emerald-700 font-medium pr-6 disabled:opacity-60 disabled:cursor-not-allowed" />
                            <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-gray-400">%</span>
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs">
                        {/* Total = qty × Retail Price. Drift (per-unit
                            split ≠ Retail) tints amber; details are
                            in the tooltip rather than a subtext line. */}
                        <div className={`font-medium ${drift ? 'text-amber-700' : 'text-gray-900'}`}
                          title={drift
                            ? `Per-unit ${sym} Consignment + Commission ≠ Retail Price. Adjust one after changing Retail.`
                            : undefined}>
                          {fmtMoney(total)}
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs">
                        {/* Total Comm. = qty × Commission (per unit).
                            Scales linearly with Order QTY — the
                            operator's core mental model. */}
                        {totalComm > 0
                          ? <span className="font-medium text-emerald-700">{fmtMoney(totalComm)}</span>
                          : <span className="text-gray-300">—</span>}
                      </TableCell>
                      </>)}
                      <TableCell>
                        <Button size="sm" variant="ghost" className="h-7 w-7 p-0"
                          onClick={() => removeLine(idx)}
                          disabled={lines.length === 1}>
                          <Trash2 className="h-3.5 w-3.5 text-red-600" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </ListTable>
          </div>
        </div>

        <div className="space-y-1 mt-3">
          <Label className="text-xs">Notes</Label>
          <Textarea rows={2} value={notes} onChange={e => setNotes(e.target.value)}
            placeholder="Optional agreement notes" />
        </div>

        </div>{/* end space-y-4 inside fieldset */}
        </fieldset>
        {readOnly && editing && (
          <ConsignmentStanding c={editing} history={history} itemById={itemById} />
        )}
        </div>{/* end scrolling body */}

        {/* Actions in a DialogFooter under the scrolling body.
            readOnly: [Print, (Dispatch | Cancel, Return / adjust, Close batch), Close]
            Edit (draft): [Print, Cancel, Save, Save & dispatch]
            Create: [Cancel, Save as Draft, Dispatch].
            The go button reads Dispatch / Receive / Transfer by type; an
            In batch's units only go back to the vendor; a finished
            transfer has nothing left to do. */}
        <DialogFooter className="px-6 py-4 border-t shrink-0">
          {editing && (
            <Button variant="outline" className="sm:mr-auto"
              onClick={() => printConsignmentNote(editing, itemById)}>
              <Printer className="h-4 w-4 mr-1.5" /> Print
            </Button>
          )}
          {readOnly ? (
            <>
              {editing && onChanged && canUpdate('consignment') && editing.status === 'active' && (
                <>
                  {(editing.summary?.soldQty ?? editing.items.reduce((n, it) => n + (it.soldQty ?? 0), 0)) === 0 && (
                    <Button variant="outline" onClick={() => act('cancelled')} disabled={acting}>
                      <Ban className="h-4 w-4 mr-1.5" /> Cancel batch
                    </Button>
                  )}
                  <Button variant="outline" onClick={() => setStockOpen(true)} disabled={acting}>
                    <Undo2 className="h-4 w-4 mr-1.5" /> {flow === 'in' ? 'Return to vendor' : 'Return / adjust'}
                  </Button>
                  <Button variant="outline" onClick={() => act('closed')} disabled={acting}>
                    <Lock className="h-4 w-4 mr-1.5" /> Close batch
                  </Button>
                </>
              )}
              {editing && onChanged && canUpdate('consignment') && editing.status === 'draft' && (
                <Button onClick={() => act('active')} disabled={acting}>
                  {acting ? <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> : <FlowGoIcon flow={flow} className="h-4 w-4 mr-1.5" />}
                  {consignmentsApi.goLabel(flow)}
                </Button>
              )}
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Close
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
                Cancel
              </Button>
              <Button variant="outline" onClick={() => save('draft')} disabled={saving}>
                {editing ? 'Save' : 'Save as Draft'}
              </Button>
              {/* Go = active: the stock moves now (a transfer is then done). */}
              <Button onClick={() => save('active')} disabled={saving}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> : <FlowGoIcon flow={flow} className="h-4 w-4 mr-1.5" />}
                {editing ? `Save & ${consignmentsApi.goLabel(flow).toLowerCase()}` : consignmentsApi.goLabel(flow)}
              </Button>
            </>
          )}
        </DialogFooter>

        {stockOpen && editing && (
          <HeldStockDialog
            consignment={editing}
            itemById={itemById}
            onOpenChange={setStockOpen}
            onDone={async () => { setStockOpen(false); await onChanged?.(); }}
          />
        )}

        {/* Quick-add Supplier sub-dialog. Mirrors POS Customer quick-add:
            resolves the picker's pending onCreate promise on save so
            the SearchablePicker closes with the new option selected,
            rejects it on cancel so no phantom selection lingers. */}
        <Dialog
          open={newConsigneeOpen}
          onOpenChange={o => {
            if (!o && pendingConsigneeCreateRef.current) {
              pendingConsigneeCreateRef.current.reject(new Error('cancelled'));
              pendingConsigneeCreateRef.current = null;
            }
            setNewConsigneeOpen(o);
          }}
        >
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Add customer</DialogTitle>
              <DialogDescription className="sr-only">
                Create a new consignee so this consignment can reference it.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 text-sm">
              <div>
                <Label className="text-xs">Name</Label>
                <Input
                  value={newConsigneeName}
                  onChange={e => setNewConsigneeName(e.target.value)}
                  className="h-9 mt-1"
                  placeholder="Customer name"
                  maxLength={255}
                  autoFocus
                />
              </div>
              <div>
                <Label className="text-xs">Phone (optional)</Label>
                <Input
                  value={newConsigneePhone}
                  onChange={e => setNewConsigneePhone(e.target.value)}
                  className="h-9 mt-1"
                  placeholder="012 345 678"
                  inputMode="tel"
                  maxLength={64}
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => {
                  if (pendingConsigneeCreateRef.current) {
                    pendingConsigneeCreateRef.current.reject(new Error('cancelled'));
                    pendingConsigneeCreateRef.current = null;
                  }
                  setNewConsigneeOpen(false);
                }}
                disabled={newConsigneeSaving}
              >
                Cancel
              </Button>
              <Button
                onClick={async () => {
                  const name = newConsigneeName.trim();
                  if (!name) { toast.error('Name is required'); return; }
                  setNewConsigneeSaving(true);
                  try {
                    const created = await customersApi.create({
                      // Business is the operator-friendly default —
                      // most consignees are shops or partnerships. TIN
                      // isn't required for `non_taxable` businessType
                      // so quick-add doesn't have to collect one. Kind
                      // stays 'customer' so the row lands on the Sale
                      // > Customer list, not Patient or Student.
                      type: 'business',
                      businessType: 'non_taxable',
                      kind: 'customer',
                      name,
                      phone: newConsigneePhone.trim() || undefined,
                    });
                    onConsigneeAdded(created);
                    setConsigneeId(created.id);
                    toast.success(`Added ${created.name}`);
                    pendingConsigneeCreateRef.current?.resolve({
                      value: created.id,
                      label: created.name,
                      secondary: created.phone ?? undefined,
                    });
                    pendingConsigneeCreateRef.current = null;
                    setNewConsigneeOpen(false);
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : 'Failed to add customer');
                  } finally {
                    setNewConsigneeSaving(false);
                  }
                }}
                disabled={newConsigneeSaving || !newConsigneeName.trim()}
              >
                {newConsigneeSaving && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
                Add consignee
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* Settlement tab                                                     */
/* ------------------------------------------------------------------ */

function ConsignmentSettlementView() {
  const [rows, setRows] = useState<settlementsApi.ConsignmentSettlement[]>([]);
  const [consignments, setConsignments] = useState<consignmentsApi.Consignment[]>([]);
  const [consignees, setConsignees] = useState<customersApi.Customer[]>([]);
  // Item catalog powers the "line items" display in the New /
  // Edit Settlement dialog once a consignment is picked — the
  // consignment DTO only carries stockItemId + prices; names come
  // from the items catalog. active=true mirrors POS behavior.
  const [items, setItems] = useState<itemsApi.Item[]>([]);
  const [loading, setLoading] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<settlementsApi.ConsignmentSettlement | null>(null);
  const [viewing, setViewing] = useState<settlementsApi.ConsignmentSettlement | null>(null);
  /** The settlement a payment is being recorded against. */
  const [paying, setPaying] = useState<settlementsApi.ConsignmentSettlement | null>(null);
  const confirm = useConfirm();
  // Settlements share the consignment module on the API.
  const { canCreate, canUpdate, canDelete } = useAuth();
  const { formatDate } = useDateFormat();
  const [loadError, setLoadError] = useState<string | null>(null);
  // Client-side filters — same shape as the Consignment tab's
  // filter row. Search matches settlementNo / consignmentNo /
  // consigneeName / notes. Date range checks settlementDate.
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [s, c, v, i] = await Promise.all([
        settlementsApi.list({ size: 200 }),
        consignmentsApi.list({ size: 200 }),
        customersApi.list({ size: 500, kind: 'customer', type: 'business' }).catch(() => ({ content: [] as customersApi.Customer[] } as any)),
        itemsApi.list({ size: 1000, images: 'ref' }).catch(() => ({ content: [] as itemsApi.Item[] } as any)),
      ]);
      setRows(s.content ?? []);
      setConsignments(c.content ?? []);
      setConsignees(v.content ?? []);
      setItems(i.content ?? []);
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Failed to load settlements');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const filteredRows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rows.filter(r => {
      if (term) {
        const hay = `${r.settlementNo} ${r.consignmentNo ?? ''} ${r.consigneeName ?? ''} ${r.notes ?? ''}`.toLowerCase();
        if (!hay.includes(term)) return false;
      }
      if (dateFrom && r.settlementDate < dateFrom) return false;
      if (dateTo   && r.settlementDate > dateTo)   return false;
      return true;
    });
  }, [rows, search, dateFrom, dateTo]);

  /* Sold / Remain for the settlement table — the parent batch's
   * CURRENT state, the same numbers the View dialog shows under Prev +
   * Avail:
   *   Sold   = Σ parent.items[].soldQty
   *   Remain = what the holder still has (Σ remainingQty) on an active
   *            batch; a closed one gave it back.
   */
  const consignmentById = useMemo(() => {
    const m = new Map<string, consignmentsApi.Consignment>();
    for (const c of consignments) m.set(c.id, c);
    return m;
  }, [consignments]);
  /** v-consignment-flows — Out: the holder pays us. In: we pay the vendor. */
  const rowFlow = useCallback((r: settlementsApi.ConsignmentSettlement): consignmentsApi.ConsignmentFlow =>
    r.flow ?? consignmentsApi.flowOf(consignmentById.get(r.consignmentId)),
  [consignmentById]);
  /** A settlement's currency; older rows fall back to their consignment's. */
  const rowCur = useCallback((r: settlementsApi.ConsignmentSettlement): ConsCurrency =>
    consCurrencyOf(r.currency ?? consignmentById.get(r.consignmentId)?.currency),
  [consignmentById]);

  const totals = useMemo(() => filteredRows.reduce((a, r) => {
    const cur = rowCur(r);
    const isIn = rowFlow(r) === 'in';
    a.count += 1;
    a.inCount += isIn ? 1 : 0;
    a.gross[cur] += r.grossSales ?? 0;
    // Out: what holders keep. In: what we keep.
    (isIn ? a.ourCommission : a.commission)[cur] += r.commissionAmount ?? 0;
    // Still due on reported, not fully paid settlements — from holders
    // (Out) or to vendors (In).
    if (r.status === 'pending' || r.status === 'partial') {
      (isIn ? a.dueVendors : a.outstanding)[cur] += r.balance ?? Math.max(0, (r.netAmount ?? 0) - (r.paidAmount ?? 0));
    }
    return a;
  }, {
    count: 0, inCount: 0, gross: zeroMoney(), commission: zeroMoney(), ourCommission: zeroMoney(),
    outstanding: zeroMoney(), dueVendors: zeroMoney(),
  }), [filteredRows, rowCur, rowFlow]);

  const rowMeta = (r: settlementsApi.ConsignmentSettlement) => {
    const parent = consignmentById.get(r.consignmentId);
    let sold = 0, remain = 0;
    if (parent) {
      for (const it of parent.items ?? []) {
        sold += Math.min(Number(it.receivedQty ?? 0), Number(it.soldQty ?? 0));
        if (parent.status === 'active') remain += Math.max(0, Number(it.remainingQty ?? 0));
      }
    }
    return { sold, remain };
  };

  const pagination = usePagination(filteredRows, 20);
  const moneyTile = useMoneyTile();
  const grossTile = moneyTile.one(totals.gross);
  const keptTile = totals.inCount > 0
    ? moneyTile.pair(totals.commission, totals.ourCommission)
    : moneyTile.one(totals.commission);
  const owedTile = moneyTile.one(totals.outstanding);
  const dueVendorsTile = moneyTile.one(totals.dueVendors);

  const doDelete = async (r: settlementsApi.ConsignmentSettlement) => {
    if (!(await confirm({
      title: `Delete ${r.settlementNo}?`,
      message: 'This removes the draft. Nothing was applied from it yet.',
      confirmLabel: 'Delete',
      variant: 'destructive',
    }))) return;
    try {
      await settlementsApi.remove(r.id);
      toast.success(`Deleted ${r.settlementNo}`);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Delete failed');
    }
  };

  return (
    <div className="space-y-4">
      <div className={`stat-strip ${totals.inCount > 0 ? 'stat-cols-5' : 'stat-cols-4'}`}>
        <StatCard label="Settlements"      value={formatNumber(totals.count)}       icon={ReceiptText} tone="blue" />
        <StatCard label="Gross Sales"      value={grossTile.value} sub={grossTile.sub} icon={DollarSign}  tone="green" />
        <StatCard label={totals.inCount > 0 ? 'Commission: holders / ours' : 'Holder Commission'}
          value={keptTile.value} sub={keptTile.sub} icon={Wallet} tone="amber"
          hint={totals.inCount > 0
            ? 'What holders keep out of their sales (Out) / what we keep out of vendors\' sales (In)'
            : 'What holders keep out of their sales — the rest is due to us'} />
        <StatCard label="Outstanding"      value={owedTile.value} sub={owedTile.sub} icon={Wallet}      tone="orange"
          hint="Still due from holders on reported settlements" />
        {totals.inCount > 0 && (
          <StatCard label="Due to vendors" value={dueVendorsTile.value} sub={dueVendorsTile.sub} icon={Handshake} tone="purple"
            hint="Still due to vendors on reported settlements" />
        )}
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          {/* Filter strip — keyword search + From/To date range on
              settlementDate. Same shape the Consignment tab uses so
              the two lists read as one system. */}
          <div className="filter-strip">
            <div className="relative shrink-0">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400" />
              <Input
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search by No, consignment, holder, or notes…"
                className="h-9 w-64 pl-7 text-sm"
              />
            </div>
            <Label className="text-xs text-gray-500">From</Label>
            <DateInput
              value={dateFrom || null}
              onChange={v => setDateFrom(v ?? '')}
              className="h-9 w-36 text-sm"
            />
            <Label className="text-xs text-gray-500">To</Label>
            <DateInput
              value={dateTo || null}
              onChange={v => setDateTo(v ?? '')}
              className="h-9 w-36 text-sm"
              min={dateFrom || undefined}
            />
            {(search || dateFrom || dateTo) && (
              <Button
                variant="ghost" size="sm"
                onClick={() => { setSearch(''); setDateFrom(''); setDateTo(''); }}
                className="h-9 text-xs text-gray-500 hover:text-gray-700"
                title="Clear filters"
              >
                Clear
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={load} disabled={loading}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            </Button>
            {canCreate('consignment') && (
            <Button size="sm"
              onClick={() => { setEditing(null); setDialogOpen(true); }}
              disabled={consignments.length === 0}
              title={consignments.length === 0 ? 'Create a consignment first' : undefined}>
              <Plus className="h-4 w-4 mr-1.5" /> New settlement
            </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {loading && rows.length === 0 ? (
            <TableRowsSkeleton columns={13} />
          ) : loadError && rows.length === 0 ? (
            <ListError message={loadError} onRetry={() => void load()} />
          ) : filteredRows.length === 0 ? (
            <ListEmpty noun="settlements" filtered={!!(search || dateFrom || dateTo)}>
              {rows.length === 0 && consignments.length === 0 && (
                <p className="text-xs text-gray-400 mt-1">Create a consignment on the previous tab before you can settle one.</p>
              )}
            </ListEmpty>
          ) : (
            <div className="overflow-x-auto">
            <ListTable>
              <TableHeader>
                <TableRow>
                  <TableHead>Settlement No</TableHead>
                  <TableHead>Consignment</TableHead>
                  <TableHead>Holder</TableHead>
                  <TableHead>Settlement Date</TableHead>
                  <TableHead className="text-right">Sold</TableHead>
                  <TableHead className="text-right">Remain</TableHead>
                  <TableHead className="text-right">Gross</TableHead>
                  <TableHead className="text-right">Commission</TableHead>
                  <TableHead className="text-right">Deductions</TableHead>
                  <TableHead className="text-right">Net</TableHead>
                  <TableHead className="text-right">Paid</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-32">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pagination.paginatedItems.map(r => {
                  // Past draft the sold units are applied to the batch —
                  // a reported settlement takes payments or is cancelled
                  // (View), never edited or deleted.
                  const canMutate = r.status === 'draft';
                  const owes = r.status === 'pending' || r.status === 'partial';
                  const meta = rowMeta(r);
                  const rc = rowCur(r);
                  const isIn = rowFlow(r) === 'in';
                  return (
                  <TableRow key={r.id} className="hover:bg-gray-50">
                    <TableCell className="font-medium tabular-nums">{r.settlementNo}</TableCell>
                    <TableCell className="tabular-nums text-xs">
                      <div className="flex items-center gap-1.5">
                        <span>{r.consignmentNo ?? '—'}</span>
                        <FlowBadge flow={rowFlow(r)} />
                      </div>
                    </TableCell>
                    <TableCell>{r.consigneeName ?? '—'}</TableCell>
                    {/* Was "periodFrom → periodTo", but settlements are
                        one-shot now and both ends are always the same
                        day — show the settlement date once instead. */}
                    <TableCell className="text-xs text-gray-600">
                      {r.settlementDate ? formatDate(r.settlementDate) : '—'}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{meta.sold || '—'}</TableCell>
                    <TableCell className="text-right tabular-nums">{meta.remain || '—'}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCurrencyAmount(r.grossSales, rc)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCurrencyAmount(r.commissionAmount, rc)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCurrencyAmount(r.deductionAmount, rc)}</TableCell>
                    <TableCell className={`text-right tabular-nums font-medium ${isIn ? 'text-violet-700' : 'text-emerald-700'}`}
                      title={isIn ? 'Due to the vendor' : 'Due to us'}>
                      {formatCurrencyAmount(r.netAmount, rc)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {(r.paidAmount ?? 0) > 0 ? formatCurrencyAmount(r.paidAmount, rc) : <span className="text-gray-300">—</span>}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={SETTLE_TONE[r.status]}>
                        {settlementsApi.SETTLEMENT_STATUS_LABELS[r.status] ?? r.status}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-1">
                        <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setViewing(r)} title="View details">
                          <Eye className="h-3.5 w-3.5" />
                        </Button>
                        {owes && canUpdate('consignment') && (
                          <Button variant="ghost" size="icon" className="h-7 w-7 text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50"
                            onClick={() => setPaying(r)}
                            title={isIn ? 'Pay the vendor' : 'Record payment'}>
                            <Wallet className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {/* Only draft settlements are mutable — see
                            comment above. View stays visible in every
                            state so operators can still inspect a
                            paid settlement. */}
                        {canMutate && (
                          <>
                            {canUpdate('consignment') && (
                            <Button variant="ghost" size="icon" className="h-7 w-7"
                              onClick={() => { setEditing(r); setDialogOpen(true); }}
                              title="Edit">
                              <Edit3 className="h-3.5 w-3.5" />
                            </Button>
                            )}
                            {canDelete('consignment') && (
                            <Button variant="ghost" size="icon" className="h-7 w-7 text-red-600 hover:text-red-700 hover:bg-red-50"
                              onClick={() => doDelete(r)}
                              title="Delete">
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                            )}
                          </>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                  );
                })}
              </TableBody>
            </ListTable>
            </div>
          )}
          {filteredRows.length > 0 && (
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

      {dialogOpen && (
        <SettlementDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          editing={editing}
          consignments={consignments}
          consignees={consignees}
          items={items}
          onSaved={async () => { setDialogOpen(false); await load(); }}
        />
      )}

      {/* Read-only variant of SettlementDialog — same layout as Edit
          wrapped in a disabled fieldset. Print button in the top bar
          renders the paper-format Settlement Statement. Always
          available (every row's Eye button opens this, regardless
          of settlement status). */}
      {viewing && (
        <SettlementDialog
          open={!!viewing}
          onOpenChange={(o) => !o && setViewing(null)}
          editing={viewing}
          consignments={consignments}
          consignees={consignees}
          items={items}
          onSaved={async () => { setViewing(null); }}
          onChanged={async () => { setViewing(null); await load(); }}
          readOnly
        />
      )}

      {paying && (
        <SettlementPaymentDialog
          settlement={paying}
          onOpenChange={o => !o && setPaying(null)}
          onDone={async () => { setPaying(null); await load(); }}
        />
      )}

    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Settlement Add / Edit dialog                                       */
/* ------------------------------------------------------------------ */

function SettlementDialog({
  open, onOpenChange, editing, consignments, consignees, items, onSaved,
  onChanged, readOnly = false,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  editing: settlementsApi.ConsignmentSettlement | null;
  consignments: consignmentsApi.Consignment[];
  consignees: customersApi.Customer[];
  items: itemsApi.Item[];
  onSaved: () => Promise<void> | void;
  /** View mode: after a payment, a void or a cancel — the list reloads.
   *  Without it the viewer shows no actions. */
  onChanged?: () => Promise<void> | void;
  /** View mode — wraps the form body in a disabled fieldset so every
   *  input/select/button becomes inert. Header footer swaps to a
   *  Print + Close pair. Matches the ConsignmentDialog treatment so
   *  View and Edit read as one dialog across both entities. */
  readOnly?: boolean;
}) {
  // Name lookup for the line-items list rendered under the
  // Consignment picker. O(1) instead of items.find() per row.
  const itemById = useMemo(() => {
    const m = new Map<string, itemsApi.Item>();
    for (const it of items) m.set(it.id, it);
    return m;
  }, [items]);
  const today = formatLocalDate(new Date(), 'yyyy-MM-dd');
  const [consignmentId, setConsignmentId] = useState('');
  const [settlementDate, setSettlementDate] = useState<string>(today);
  // Period from/to fields retired from the UI — settlements are
  // one-shot for the whole consignment in the current model, so the
  // wire uses settlementDate for both. Schema keeps them for a
  // future partial-period flow without a migration.
  const [grossSales, setGrossSales] = useState('0');
  const [commissionAmount, setCommissionAmount] = useState('0');
  const [deductionAmount, setDeductionAmount] = useState('0');
  const [notes, setNotes] = useState('');
  /** Money the holder hands over with the report. Follows the net until
   *  the operator types an amount; 0 = they pay later. */
  const [received, setReceived] = useState<string | null>(null);
  const [receivedMethod, setReceivedMethod] = useState('cash');
  const [receivedRef, setReceivedRef] = useState('');
  const [payOpen, setPayOpen] = useState(false);
  const [acting, setActing] = useState(false);
  const confirm = useConfirm();
  const { canUpdate } = useAuth();
  const [saving, setSaving] = useState(false);
  /** Per-line sold quantities the operator enters on this dialog.
   *  Keyed by consignment_items.id so re-picking the same consignment
   *  preserves whatever's already been typed. Defaults to 0 for each
   *  line — operator fills in what actually sold; Gross + Total Comm.
   *  on the table update live; the Fill button drops both into the
   *  Gross Sales / Commission inputs. */
  const [soldByLine, setSoldByLine] = useState<Record<string, string>>({});
  /** The settlement's currency — the server copies it from the
   *  consignment, so the picked consignment decides; a saved row whose
   *  consignment is no longer listed keeps its own. */
  const cur = consCurrencyOf(
    consignments.find(x => x.id === consignmentId)?.currency
      ?? (editing?.consignmentId === consignmentId ? editing?.currency : null),
  );
  const moneyStep = isWholeUnitCurrency(cur) ? '1' : '0.01';
  const fmtMoney = (n: number | null | undefined) => formatCurrencyAmount(n, cur);
  /** v-consignment-flows — In: the vendor's units we sold; the net is
   *  what we owe the vendor, the commission is ours. */
  const isIn = (editing?.flow
    ?? consignmentsApi.flowOf(consignments.find(x => x.id === consignmentId))) === 'in';

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setConsignmentId(editing.consignmentId);
      setSettlementDate(editing.settlementDate);
      setGrossSales(String(editing.grossSales ?? 0));
      setCommissionAmount(String(editing.commissionAmount ?? 0));
      setDeductionAmount(String(editing.deductionAmount ?? 0));
      setNotes(editing.notes ?? '');
    } else {
      setConsignmentId('');
      setSettlementDate(today);
      setGrossSales('0');
      setCommissionAmount('0');
      setDeductionAmount('0');
      setNotes('');
    }
    // On Edit open, pre-fill Sold from the persisted line breakdown
    // so the operator sees the actual sold quantities that built
    // this settlement (not zeros or defaults). Create starts empty
    // — the default-Available effect below fills it once a
    // consignment is picked.
    if (editing && editing.lineBreakdown && editing.lineBreakdown.length > 0) {
      const seed: Record<string, string> = {};
      for (const l of editing.lineBreakdown) {
        seed[l.consignmentItemId] = String(l.sold ?? 0);
      }
      setSoldByLine(seed);
    } else {
      setSoldByLine({});
    }
    setReceived(null);
    setReceivedMethod('cash');
    setReceivedRef('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing?.id]);

  // Default the Sold column to Available (= Qty − Prev Sold) on
  // every consignment pick. Operator's most common intent is to
  // settle the whole remaining batch; anything less (partial) is
  // an easy edit-down. Skips lines that already have a value so
  // switching consignments and back doesn't wipe manual edits on
  // the same session.
  //
  // Also auto-populates Gross Sales + Commission from those Sold
  // defaults on Create (not Edit — the loaded settlement carries
  // its own amounts; overwriting would clobber the operator's
  // prior work). Fill Gross + Comm. from Sold button remains for
  // manual re-syncs after the operator edits Sold values.
  useEffect(() => {
    if (!open || !consignmentId) return;
    const picked = consignments.find(x => x.id === consignmentId);
    if (!picked) return;
    let sumGross = 0, sumComm = 0;
    setSoldByLine(prev => {
      const next: Record<string, string> = { ...prev };
      let changed = false;
      for (const it of picked.items) {
        const qty       = it.receivedQty ?? 0;
        const prevSold  = Math.min(qty, it.soldQty ?? 0);
        const available = Math.max(0, it.remainingQty ?? (qty - prevSold));
        // Preserve manual edits. A new settlement starts at what the
        // holder has; an opened one shows what it recorded (0 elsewhere).
        if (next[it.id] === undefined) {
          next[it.id] = editing ? '0' : String(available);
          changed = true;
        }
        // Compute totals from whatever's in state now (either the
        // manual edit or the just-set Available default).
        const soldForTotals = Number(next[it.id] ?? '0') || 0;
        const price = it.sellingPrice ?? 0;
        let commPerUnit = 0;
        if (it.commissionType === 'amount')       commPerUnit = it.commissionValue ?? 0;
        else if (it.commissionType === 'percent') commPerUnit = price * (it.commissionValue ?? 0) / 100;
        sumGross += soldForTotals * price;
        sumComm  += soldForTotals * commPerUnit;
      }
      return changed ? next : prev;
    });
    // Only auto-populate Gross/Comm on Create — editing an existing
    // settlement should carry its persisted amounts as-is.
    if (!editing) {
      setGrossSales(moneyStr(sumGross, cur));
      setCommissionAmount(moneyStr(sumComm, cur));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, consignmentId, consignments]);

  // Live-sync Gross Sales + Commission from the Sold column as the
  // operator types. Create-only so an edit session doesn't clobber the
  // persisted amounts on the first re-render; the "Fill Gross + Comm.
  // from Sold" button is still the manual re-sync path in Edit mode.
  useEffect(() => {
    if (!open || !consignmentId || editing) return;
    const picked = consignments.find(x => x.id === consignmentId);
    if (!picked) return;
    let sumGross = 0, sumComm = 0;
    for (const it of picked.items) {
      const sold  = Number(soldByLine[it.id] ?? '0') || 0;
      const price = it.sellingPrice ?? 0;
      let commPerUnit = 0;
      if (it.commissionType === 'amount')       commPerUnit = it.commissionValue ?? 0;
      else if (it.commissionType === 'percent') commPerUnit = price * (it.commissionValue ?? 0) / 100;
      sumGross += sold * price;
      sumComm  += sold * commPerUnit;
    }
    setGrossSales(moneyStr(sumGross, cur));
    setCommissionAmount(moneyStr(sumComm, cur));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [soldByLine, consignmentId, editing, open]);

  const netAmount =
    (Number(grossSales) || 0)
    - (Number(commissionAmount) || 0)
    - (Number(deductionAmount) || 0);
  /** Received now — the whole net unless the operator typed an amount. */
  const receivedText = received ?? moneyStr(Math.max(0, netAmount), cur);
  /** A draft (or a new one) still takes the money that comes with its report. */
  const reporting = !readOnly && (!editing || editing.status === 'draft');

  const consigneeName = useMemo(() => {
    const c = consignments.find(x => x.id === consignmentId);
    if (!c) return null;
    return c.consigneeName ?? consignees.find(v => v.id === c.consigneeId)?.name ?? null;
  }, [consignmentId, consignments, consignees]);

  /** draft = save only; pending = report: the sold units leave the
   *  holder and the net is due to us (plus any money received now). */
  const save = async (effectiveStatus: 'draft' | 'pending') => {
    if (!consignmentId) { toast.error('Consignment is required'); return; }
    if (!settlementDate) { toast.error('Settlement date is required'); return; }
    if (netAmount < 0) { toast.error('The commission and deductions are more than the sales'); return; }
    const receivedNow = effectiveStatus === 'pending' ? (Number(receivedText) || 0) : 0;
    if (receivedNow < 0 || receivedNow > netAmount + 0.005) {
      toast.error(`${isIn ? 'Paid' : 'Received'} can't be more than the ${fmtMoney(netAmount)} due`);
      return;
    }

    // Guard: block a settlement that has line-item totals but no
    // Gross Sales entered. Draft saves can still park a zero-gross
    // record for later editing, but 'paid' and 'pending' commits with
    // sold units in the table must carry a matching Gross Sales value
    // (or the operator explicitly zeros the sold columns first).
    const pickedForCheck = consignments.find(x => x.id === consignmentId);
    if (pickedForCheck && effectiveStatus !== 'draft') {
      const totalsSum = pickedForCheck.items.reduce((s, it) => {
        const sold  = Number(soldByLine[it.id] ?? '0') || 0;
        const price = it.sellingPrice ?? 0;
        return s + sold * price;
      }, 0);
      const grossEntered = Number(grossSales) || 0;
      if (totalsSum > 0 && grossEntered <= 0) {
        toast.error(
          `Gross sales can't be 0 while line-item Totals is ${fmtMoney(totalsSum)}. ` +
          'Use "Fill Gross + Comm. from Sold" or type a value.'
        );
        return;
      }
    }

    setSaving(true);
    try {
      // Per-line breakdown — on report the server adds each line's sold
      // to the batch (never past what the holder has). Only rows the
      // operator filled (sold > 0) are sent.
      const picked = pickedForCheck;
      const lines = picked
        ? picked.items
            .map(it => ({
              consignmentItemId: it.id,
              sold: Number(soldByLine[it.id] ?? '0') || 0,
            }))
            .filter(l => l.sold > 0)
        : [];
      const req: settlementsApi.ConsignmentSettlementRequest = {
        consignmentId,
        settlementDate,
        // Wire fields still required by the schema; UI retired the
        // period range in favour of a single settlement date. Both
        // pinned to settlementDate so period_to >= period_from
        // (CHECK constraint) always holds.
        periodFrom: settlementDate,
        periodTo:   settlementDate,
        grossSales: Number(grossSales) || 0,
        commissionAmount: Number(commissionAmount) || 0,
        deductionAmount: Number(deductionAmount) || 0,
        netAmount: netAmount < 0 ? 0 : netAmount,
        status: effectiveStatus,
        notes: notes.trim() || null,
        lines: lines.length > 0 ? lines : undefined,
        payment: receivedNow > 0
          ? { amount: receivedNow, paymentDate: settlementDate, method: receivedMethod, reference: receivedRef.trim() || null }
          : null,
      };
      const saved = editing
        ? await settlementsApi.update(editing.id, req)
        : await settlementsApi.create(req);
      toast.success(`${saved.settlementNo}: ${settlementsApi.SETTLEMENT_STATUS_LABELS[saved.status] ?? saved.status}`);
      await onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Two-panel layout: fixed header (title + info tooltip +
          Cancel/Create) at top, scrolling body below. Overrides
          the DialogContent default padding via p-0 so we own the
          rhythm. Matches the Consignment dialog layout so the two
          modals read as one system. */}
      <DialogContent className="sm:max-w-5xl max-h-[90vh] flex flex-col p-0 gap-0">
        <div className="px-6 pt-6 pb-4 border-b bg-white shrink-0">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <DialogTitle className="text-lg font-semibold flex items-center gap-1.5">
                <span>
                  {readOnly && editing
                    ? `View ${editing.settlementNo}`
                    : editing
                      ? `Edit ${editing.settlementNo}`
                      : 'New Settlement'}
                </span>
                {/* Info icon — hovering surfaces the formula. */}
                {!readOnly && (
                  <button
                    type="button"
                    className="text-gray-400 hover:text-gray-600 transition"
                    title={isIn
                      ? "The vendor's units we sold. Net due to the vendor = gross − our commission − deductions."
                      : "The holder's sales for a period. Net due to us = gross − the holder's commission − deductions."}
                    aria-label="Settlement formula info"
                  >
                    <Info className="h-3.5 w-3.5" />
                  </button>
                )}
              </DialogTitle>
              <DialogDescription className="sr-only">
                {readOnly && editing
                  ? `Viewing ${editing.settlementNo}`
                  : editing
                    ? `Editing ${editing.settlementNo}`
                    : "New settlement — net due to us = gross minus the holder's commission minus deductions."}
              </DialogDescription>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4 min-w-0">
        {/* Fieldset with native `disabled` inheritance — same
            treatment as ConsignmentDialog so every input/select/
            button becomes inert in read-only mode. */}
        <fieldset disabled={readOnly} className="contents">
        <div className="space-y-4">

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1 col-span-2">
            <Label className="text-xs">Consignment <span className="text-red-500">*</span></Label>
            <DropdownSelect
              value={consignmentId}
              onChange={e => setConsignmentId(e.target.value)}
              disabled={!!editing}
              className="h-9 w-full rounded-md border border-input bg-white px-2 text-sm disabled:opacity-60 disabled:bg-gray-50"
            >
              <option value="">Select consignment…</option>
              {consignments
                // Only an active batch has stock with its holder to
                // report sales on — a transfer has nothing to settle.
                // Edit / View keep the settlement's own batch listed
                // whatever its state.
                .filter(c => (c.status === 'active' && consignmentsApi.flowOf(c) !== 'transfer') || c.id === consignmentId)
                .map(c =>
                <option key={c.id} value={c.id}>
                  {c.consignmentNo} · {consignmentsApi.FLOW_LABELS[consignmentsApi.flowOf(c)]} — {c.consigneeName ?? 'Unknown holder'}
                </option>)}
            </DropdownSelect>
            {consigneeName && (
              <div className="text-[10px] text-gray-500">{isIn ? 'Vendor' : 'Holder'}: <span className="font-medium text-gray-700">{consigneeName}</span></div>
            )}
          </div>

          <div className="space-y-1">
            <Label className="text-xs">Settlement date <span className="text-red-500">*</span></Label>
            <DateInput value={settlementDate} onChange={v => setSettlementDate(v ?? '')} className="h-9 w-full" />
          </div>
          {editing && (
            <div className="space-y-1">
              <Label className="text-xs">Status</Label>
              <div className="h-9 flex items-center">
                <Badge variant="outline" className={SETTLE_TONE[editing.status]}>
                  {settlementsApi.SETTLEMENT_STATUS_LABELS[editing.status] ?? editing.status}
                </Badge>
              </div>
            </div>
          )}
          <div className="space-y-1">
            <Label className="text-xs">Gross sales</Label>
            <Input type="number" min={0} step={moneyStep} value={grossSales}
              onChange={e => setGrossSales(e.target.value)}
              className="h-9 text-right tabular-nums" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">{isIn ? 'Commission (ours)' : 'Commission (kept by holder)'}</Label>
            <Input type="number" min={0} step={moneyStep} value={commissionAmount}
              onChange={e => setCommissionAmount(e.target.value)}
              className="h-9 text-right tabular-nums" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Deductions</Label>
            <Input type="number" min={0} step={moneyStep} value={deductionAmount}
              onChange={e => setDeductionAmount(e.target.value)}
              className="h-9 text-right tabular-nums" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">{isIn ? 'Net due to vendor' : 'Net due to us'}</Label>
            <div className={`h-9 rounded-md border border-input bg-gray-50 px-2 flex items-center justify-end text-lg font-bold tabular-nums ${isIn ? 'text-violet-700' : 'text-emerald-700'}`}>
              {fmtMoney(netAmount < 0 ? 0 : netAmount)}
            </div>
          </div>
        </div>

        {/* Line items of the picked consignment. Editable Sold
            column starts at 0 per line, capped at Available (=
            receivedQty − soldQty). soldQty tracks cumulative sales
            from prior paid settlements — so a consignment that has
            been partially settled shows the correct remaining
            volume, not the initial consigned Qty. Row Total = sold
            × retail; Total Comm. = sold × commPerUnit; both live-
            update as the operator types. */}
        {(() => {
          const picked = consignments.find(x => x.id === consignmentId);
          if (!picked || picked.items.length === 0) return null;
          let sumGross = 0, sumComm = 0;
          const rows = picked.items.map((it, idx) => {
            const qty       = it.receivedQty ?? 0;
            // Defensive clamp: legacy rows may carry a soldQty above
            // receivedQty (old single-shot save + settlement bump).
            // V311 normalizes the DB; this keeps the display honest
            // for anyone opening the dialog before the migration
            // hits their instance.
            const prevSold  = Math.min(qty, it.soldQty ?? 0);
            // What the holder still has — returns and write-offs out.
            const available = Math.max(0, it.remainingQty ?? (qty - prevSold));
            const soldRaw = soldByLine[it.id] ?? '0';
            const sold = Number(soldRaw) || 0;
            const price = it.sellingPrice ?? 0;
            let commPerUnit = 0;
            if (it.commissionType === 'amount')       commPerUnit = it.commissionValue ?? 0;
            else if (it.commissionType === 'percent') commPerUnit = price * (it.commissionValue ?? 0) / 100;
            const rowTotal = sold * price;
            const rowComm  = sold * commPerUnit;
            sumGross += rowTotal;
            sumComm  += rowComm;
            return { it, idx, qty, prevSold, available, soldRaw, sold, price, commPerUnit, rowTotal, rowComm };
          });
          return (
            <div className="space-y-1 mt-4">
              <Label className="text-xs">Line items in this consignment</Label>
              <div className="border rounded-md overflow-x-auto">
                <ListTable className="max-h-[60vh]">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-8">#</TableHead>
                      <TableHead>Item</TableHead>
                      <TableHead className="text-right w-14">Qty</TableHead>
                      <TableHead className="text-right w-20">
                        <span title="Units already sold on prior settlements">Prev</span>
                      </TableHead>
                      <TableHead className="text-right w-16">
                        <span title={isIn
                          ? "What is still with us. Sold on this settlement can't go above it."
                          : "What the holder still has. Sold on this settlement can't go above it."}>Avail</span>
                      </TableHead>
                      <TableHead className="text-right w-28">Sold</TableHead>
                      <TableHead className="text-right w-24">Retail</TableHead>
                      <TableHead className="text-right w-24">Comm./unit</TableHead>
                      <TableHead className="text-right w-24">Total</TableHead>
                      <TableHead className="text-right w-24">Total Comm.</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map(r => {
                      // Sold is capped at what the holder has — the
                      // server refuses more. A reported settlement's
                      // own sold is already out of Avail, so it is shown
                      // locked rather than checked against it.
                      const locked = !!editing && editing.status !== 'draft';
                      const over = !locked && r.sold > r.available;
                      return (
                        <TableRow key={r.idx}>
                          <TableCell className="tabular-nums text-xs">{r.idx + 1}</TableCell>
                          <TableCell className="text-xs">
                            {itemById.get(r.it.stockItemId)?.name ?? '—'}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-xs">{formatNumber(r.qty)}</TableCell>
                          <TableCell className="text-right tabular-nums text-xs text-gray-500">{formatNumber(r.prevSold)}</TableCell>
                          <TableCell className="text-right tabular-nums text-xs font-medium">{formatNumber(r.available)}</TableCell>
                          <TableCell>
                            <Input
                              type="number"
                              min={0}
                              max={r.available}
                              value={r.soldRaw}
                              // Sold is read-only on Edit — the
                              // settlement's soldQty bumps already
                              // flushed to the parent items on create;
                              // rewriting Sold here would drift from
                              // that accumulator. Value comes from
                              // editing.lineBreakdown via the init
                              // effect so operators still SEE what
                              // was settled.
                              disabled={locked}
                              onChange={e => {
                                const v = Number(e.target.value) || 0;
                                const clamped = Math.max(0, Math.min(v, r.available));
                                setSoldByLine(prev => ({
                                  ...prev,
                                  [r.it.id]: String(clamped),
                                }));
                              }}
                              className={`h-7 text-xs text-right tabular-nums ${over ? 'border-red-400' : ''} disabled:opacity-60 disabled:cursor-not-allowed`}
                              title={locked
                                ? 'Reported — cancel the settlement and report again to change it.'
                                : (over ? (isIn ? `More than the ${r.available} still with us.` : `More than the ${r.available} the holder has.`) : undefined)}
                            />
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-xs">{fmtMoney(r.price)}</TableCell>
                          <TableCell className="text-right tabular-nums text-xs">{fmtMoney(r.commPerUnit)}</TableCell>
                          <TableCell className="text-right tabular-nums text-xs font-medium">{fmtMoney(r.rowTotal)}</TableCell>
                          <TableCell className="text-right tabular-nums text-xs font-medium text-emerald-700">{fmtMoney(r.rowComm)}</TableCell>
                        </TableRow>
                      );
                    })}
                    <TableRow className="border-t-2 border-slate-300 bg-gray-50">
                      <TableCell colSpan={8} className="text-right font-semibold text-xs">Totals:</TableCell>
                      <TableCell className="text-right tabular-nums text-xs font-bold">{fmtMoney(sumGross)}</TableCell>
                      <TableCell className="text-right tabular-nums text-xs font-bold text-emerald-700">{fmtMoney(sumComm)}</TableCell>
                    </TableRow>
                  </TableBody>
                </ListTable>
              </div>
              <div className={`flex items-center justify-end ${readOnly ? 'hidden' : ''}`}>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => {
                    setGrossSales(moneyStr(sumGross, cur));
                    setCommissionAmount(moneyStr(sumComm, cur));
                  }}
                  title="Copy the Sold-driven totals into Gross Sales + Commission above"
                >
                  Fill Gross + Comm. from Sold
                </Button>
              </div>
            </div>
          );
        })()}

        {/* Money the holder hands over with the report. Unsold units
            stay with the holder — returns and closing the batch are on
            the consignment's View. */}
        {reporting && (
          <div className="mt-4 rounded-md border p-3 space-y-2">
            <Label className="text-xs font-semibold">{isIn ? 'Paid now' : 'Received now'}</Label>
            <div className="grid grid-cols-3 gap-3">
              <Input type="number" min={0} step={moneyStep} value={receivedText}
                onChange={e => setReceived(e.target.value)}
                className="h-9 text-right tabular-nums" aria-label={isIn ? 'Amount paid' : 'Amount received'} />
              <DropdownSelect
                value={receivedMethod}
                onChange={e => setReceivedMethod(e.target.value)}
                className="h-9 w-full rounded-md border border-input bg-white px-2 text-sm"
                aria-label="Payment method"
              >
                {PAYMENT_METHODS.map(m => <option key={m.key} value={m.key}>{m.label}</option>)}
              </DropdownSelect>
              <Input value={receivedRef} onChange={e => setReceivedRef(e.target.value)}
                placeholder="Reference (optional)" maxLength={120} className="h-9" />
            </div>
            <p className="text-[11px] text-gray-500">{isIn ? 'Enter 0 to pay the vendor later.' : 'Enter 0 if the holder pays later.'}</p>
          </div>
        )}

        <div className="space-y-1 mt-3">
          <Label className="text-xs">Notes</Label>
          <Textarea rows={2} value={notes} onChange={e => setNotes(e.target.value)}
            placeholder="Optional" />
        </div>

        </div>{/* end space-y-4 inside fieldset */}
        </fieldset>
        {/* Payments sit outside the disabled fieldset so Void works in View. */}
        {editing && editing.status !== 'draft' && (
          <SettlementPayments s={editing}
            canVoid={!!onChanged && canUpdate('consignment')}
            onChanged={async () => { await onChanged?.(); }} />
        )}
        </div>{/* end scrolling body */}

        {/* Actions in a DialogFooter under the scrolling body.
            readOnly: [Print, (Cancel settlement), (Record payment), Close]
            Edit (draft): [Cancel, Save, Report] · Create: [Cancel, Save as Draft, Create]. */}
        <DialogFooter className="px-6 py-4 border-t shrink-0">
          {readOnly && editing && (
            <Button variant="outline" className="sm:mr-auto"
              onClick={() => printSettlementNote(editing, consignments, itemById)}>
              <Printer className="h-4 w-4 mr-1.5" /> Print
            </Button>
          )}
          {readOnly ? (
            <>
              {editing && onChanged && canUpdate('consignment') && editing.status === 'pending'
                && (editing.paidAmount ?? 0) === 0 && (
                <Button variant="outline" disabled={acting} onClick={async () => {
                  if (!(await confirm({
                    title: `Cancel ${editing.settlementNo}?`,
                    message: isIn
                      ? 'Its sold units count as still with us, and nothing is due on it any more.'
                      : 'Its sold units go back to the holder, and nothing is due on it any more.',
                    confirmLabel: 'Cancel settlement',
                    variant: 'destructive',
                  }))) return;
                  setActing(true);
                  try {
                    await settlementsApi.update(editing.id, {
                      consignmentId: editing.consignmentId,
                      settlementDate: editing.settlementDate,
                      periodFrom: editing.periodFrom,
                      periodTo: editing.periodTo,
                      notes: editing.notes,
                      status: 'cancelled',
                    });
                    toast.success(`Cancelled ${editing.settlementNo}`);
                    await onChanged();
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : 'Cancel failed');
                  } finally {
                    setActing(false);
                  }
                }}>
                  <Ban className="h-4 w-4 mr-1.5" /> Cancel settlement
                </Button>
              )}
              {editing && onChanged && canUpdate('consignment')
                && (editing.status === 'pending' || editing.status === 'partial') && (
                <Button onClick={() => setPayOpen(true)} disabled={acting}>
                  <Wallet className="h-4 w-4 mr-1.5" /> {isIn ? 'Pay vendor' : 'Record payment'}
                </Button>
              )}
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Close
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
                Cancel
              </Button>
              <Button variant="outline" onClick={() => save('draft')} disabled={saving}>
                {editing ? 'Save' : 'Save as Draft'}
              </Button>
              {/* Report: the sold units leave the holder, the net is due. */}
              <Button onClick={() => save('pending')} disabled={saving}>
                {saving && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
                {editing ? 'Report' : 'Create'}
              </Button>
            </>
          )}
        </DialogFooter>

        {payOpen && editing && (
          <SettlementPaymentDialog
            settlement={editing}
            onOpenChange={setPayOpen}
            onDone={async () => { setPayOpen(false); await onChanged?.(); }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* v-consignment-out — where a batch stands, its history, held-stock   */
/* actions, and settlement payments                                    */
/* ------------------------------------------------------------------ */

/** View mode of a batch: what the holder has, what sold and what is still
 *  owed, then everything that happened to its stock. */
function ConsignmentStanding({ c, history, itemById }: {
  c: consignmentsApi.Consignment;
  history: consignmentsApi.ConsignmentMovement[] | null;
  itemById: Map<string, itemsApi.Item>;
}) {
  const { formatDate } = useDateFormat();
  const cur = consCurrencyOf(c.currency);
  const flow = consignmentsApi.flowOf(c);
  const isIn = flow === 'in';
  // A transfer carries no money — its history is the whole story.
  const s = flow === 'transfer' ? null : c.summary;
  const kindLabel = (k: consignmentsApi.MovementKind) =>
    isIn && k === 'return' ? 'Returned to vendor' : consignmentsApi.MOVEMENT_KIND_LABELS[k] ?? k;
  const cell = (label: string, value: string, tone = 'text-gray-900') => (
    <div className="rounded-md border bg-gray-50 px-3 py-2">
      <div className="text-[11px] text-gray-500">{label}</div>
      <div className={`text-sm font-semibold tabular-nums ${tone}`}>{value}</div>
    </div>
  );
  return (
    <div className="mt-4 space-y-3">
      {s && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {cell(isIn ? 'With us' : 'Held by holder', formatNumber(s.heldQty))}
          {cell('Sold', formatNumber(s.soldQty))}
          {cell('Sales', formatCurrencyAmount(s.salesAmount, cur))}
          {cell(isIn ? 'Commission (ours)' : "Holder's commission", formatCurrencyAmount(s.commission, cur))}
          {cell(isIn ? 'Due to vendor' : 'Net due', formatCurrencyAmount(s.netDue, cur), 'text-emerald-700')}
          {cell('Paid', formatCurrencyAmount(s.paidAmount, cur))}
          {cell('Outstanding', formatCurrencyAmount(s.outstanding, cur), s.overdue ? 'text-red-600' : 'text-amber-700')}
          {cell('Settle by', c.endDate ? formatDate(c.endDate) : '—', s.overdue ? 'text-red-600' : 'text-gray-900')}
        </div>
      )}
      <div className="space-y-1">
        <Label className="text-xs font-semibold">History</Label>
        {history == null ? (
          <div className="text-xs text-gray-400 flex items-center gap-1.5"><Loader2 className="h-3 w-3 animate-spin" /> Loading…</div>
        ) : history.length === 0 ? (
          <div className="text-xs text-gray-400">Nothing has moved yet.</div>
        ) : (
          <div className="border rounded-md overflow-x-auto">
            <ListTable className="max-h-64">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-28">Date</TableHead>
                  <TableHead className="w-32">What</TableHead>
                  <TableHead>Item</TableHead>
                  <TableHead className="text-right w-20">Qty</TableHead>
                  <TableHead>Ref / note</TableHead>
                  <TableHead className="w-32">By</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map(m => (
                  <TableRow key={m.id}>
                    <TableCell className="text-xs text-gray-600">{formatDate(m.movementDate)}</TableCell>
                    <TableCell className="text-xs">{kindLabel(m.kind)}</TableCell>
                    <TableCell className="text-xs">{m.itemName ?? (m.stockItemId ? itemById.get(m.stockItemId)?.name : null) ?? '—'}</TableCell>
                    <TableCell className={`text-right tabular-nums text-xs font-medium ${m.qty > 0 ? 'text-emerald-700' : m.qty < 0 ? 'text-red-600' : 'text-gray-500'}`}>
                      {m.qty > 0 ? '+' : ''}{formatNumber(m.qty)}
                    </TableCell>
                    <TableCell className="text-xs text-gray-600">{[m.referenceNo, m.notes].filter(Boolean).join(' · ') || '—'}</TableCell>
                    <TableCell className="text-xs text-gray-600">{m.createdByName ?? '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </ListTable>
          </div>
        )}
      </div>
    </div>
  );
}

const HELD_KINDS: { key: consignmentsApi.HeldStockKind; label: string; hint: string }[] = [
  { key: 'return',  label: 'Return',  hint: 'The units come back to the warehouse.' },
  { key: 'damaged', label: 'Damaged', hint: "Written off — they don't come back." },
  { key: 'lost',    label: 'Lost',    hint: "Written off — they don't come back." },
  { key: 'count',   label: 'Count',   hint: 'Enter what the holder has; the difference is written off or added.' },
];

/** In: the vendor's unsold units go back to them — nothing else. */
const IN_HELD_KINDS: typeof HELD_KINDS = [
  { key: 'return', label: 'Return', hint: 'The units leave the warehouse and go back to the vendor.' },
];

/** Something happened to what the holder has: a return, damage, a loss,
 *  or a count. One kind at a time, any number of lines. */
function HeldStockDialog({ consignment, itemById, onOpenChange, onDone }: {
  consignment: consignmentsApi.Consignment;
  itemById: Map<string, itemsApi.Item>;
  onOpenChange: (v: boolean) => void;
  onDone: () => Promise<void> | void;
}) {
  const [kind, setKind] = useState<consignmentsApi.HeldStockKind>('return');
  const [date, setDate] = useState(() => formatLocalDate(new Date(), 'yyyy-MM-dd'));
  const [notes, setNotes] = useState('');
  const [qty, setQty] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const lines = consignment.items;
  // v-consignment-flows — a vendor's units (In) can only go back to the vendor.
  const isIn = consignmentsApi.flowOf(consignment) === 'in';
  const kinds = isIn ? IN_HELD_KINDS : HELD_KINDS;
  // A count starts from what the books say the holder has.
  useEffect(() => {
    const seed: Record<string, string> = {};
    if (kind === 'count') for (const it of lines) seed[it.id] = String(Math.max(0, it.remainingQty ?? 0));
    setQty(seed);
  }, [kind, lines]);
  const hint = kinds.find(k => k.key === kind)?.hint;

  const save = async () => {
    const out: { consignmentItemId: string; qty: number }[] = [];
    for (const it of lines) {
      const raw = qty[it.id];
      if (raw == null || raw === '') continue;
      const n = Number(raw) || 0;
      const holds = Math.max(0, it.remainingQty ?? 0);
      const name = itemById.get(it.stockItemId)?.name ?? 'Item';
      if (n < 0) { toast.error(`"${name}": can't be below 0`); return; }
      if (kind !== 'count' && n > holds) { toast.error(isIn ? `"${name}": ${holds} left with us` : `"${name}": the holder has ${holds}`); return; }
      if (kind !== 'count' && n === 0) continue;
      out.push({ consignmentItemId: it.id, qty: n });
    }
    if (out.length === 0) { toast.error('Enter a quantity on at least one line'); return; }
    setSaving(true);
    try {
      await consignmentsApi.recordStock(consignment.id, { kind, date, notes: notes.trim() || null, lines: out });
      toast.success(`${kinds.find(k => k.key === kind)?.label} recorded on ${consignment.consignmentNo}`);
      await onDone();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{isIn ? 'Return to vendor' : 'Return / adjust'} — {consignment.consignmentNo}</DialogTitle>
          <DialogDescription>{consignment.consigneeName ?? ''}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            {kinds.length > 1 && (
              <Segmented<consignmentsApi.HeldStockKind> label="What happened" value={kind} onChange={setKind}
                options={kinds.map(k => ({ key: k.key, label: k.label }))} />
            )}
            <DateInput value={date} onChange={v => setDate(v ?? '')} className="h-9 w-40" />
          </div>
          {hint && <p className="text-[11px] text-gray-500">{hint}</p>}
          <div className="border rounded-md overflow-x-auto">
            <ListTable className="max-h-[50vh]">
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead className="text-right w-24">{isIn ? 'With us' : 'Holder has'}</TableHead>
                  <TableHead className="text-right w-32">{kind === 'count' ? 'Counted' : 'Qty'}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.map(it => {
                  const holds = Math.max(0, it.remainingQty ?? 0);
                  const n = Number(qty[it.id] ?? '') || 0;
                  const over = kind !== 'count' && n > holds;
                  return (
                    <TableRow key={it.id}>
                      <TableCell className="text-sm">{itemById.get(it.stockItemId)?.name ?? '—'}</TableCell>
                      <TableCell className="text-right tabular-nums text-sm">{formatNumber(holds)}</TableCell>
                      <TableCell>
                        <Input type="number" min={0} max={kind === 'count' ? undefined : holds}
                          value={qty[it.id] ?? ''}
                          placeholder="0"
                          disabled={kind !== 'count' && holds === 0}
                          onChange={e => setQty(p => ({ ...p, [it.id]: e.target.value }))}
                          className={`h-8 text-right tabular-nums ${over ? 'border-red-400' : ''}`} />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </ListTable>
          </div>
          <Textarea rows={2} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Note (optional)" />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving}>
            {saving && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
            Record
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Money received from the holder against a reported settlement. */
function SettlementPaymentDialog({ settlement, onOpenChange, onDone }: {
  settlement: settlementsApi.ConsignmentSettlement;
  onOpenChange: (v: boolean) => void;
  onDone: () => Promise<void> | void;
}) {
  const cur = consCurrencyOf(settlement.currency);
  /** In: we pay the vendor. */
  const isIn = settlement.flow === 'in';
  const balance = settlement.balance
    ?? Math.max(0, (settlement.netAmount ?? 0) - (settlement.paidAmount ?? 0));
  const [amount, setAmount] = useState(() => moneyStr(balance, cur));
  const [date, setDate] = useState(() => formatLocalDate(new Date(), 'yyyy-MM-dd'));
  const [method, setMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    const n = Number(amount) || 0;
    if (n <= 0) { toast.error('Enter an amount'); return; }
    if (n > balance + 0.005) { toast.error(`More than the ${formatCurrencyAmount(balance, cur)} still due`); return; }
    setSaving(true);
    try {
      await settlementsApi.addPayment(settlement.id, {
        amount: n, paymentDate: date || null, method, reference: reference.trim() || null,
      });
      toast.success(`${isIn ? 'Paid' : 'Recorded'} ${formatCurrencyAmount(n, cur)} on ${settlement.settlementNo}`);
      await onDone();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{isIn ? 'Pay vendor' : 'Record payment'}</DialogTitle>
          <DialogDescription>
            {settlement.settlementNo}{settlement.consigneeName ? ` · ${settlement.consigneeName}` : ''} · {formatCurrencyAmount(balance, cur)} due
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="space-y-1">
            <Label className="text-xs">Amount</Label>
            <Input type="number" min={0} step={isWholeUnitCurrency(cur) ? '1' : '0.01'} value={amount}
              onChange={e => setAmount(e.target.value)} className="h-9 text-right tabular-nums" autoFocus />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Date</Label>
              <DateInput value={date} onChange={v => setDate(v ?? '')} className="h-9 w-full" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Method</Label>
              <DropdownSelect value={method} onChange={e => setMethod(e.target.value)}
                className="h-9 w-full rounded-md border border-input bg-white px-2 text-sm">
                {PAYMENT_METHODS.map(m => <option key={m.key} value={m.key}>{m.label}</option>)}
              </DropdownSelect>
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Reference</Label>
            <Input value={reference} onChange={e => setReference(e.target.value)} maxLength={120}
              placeholder="Optional" className="h-9" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving}>
            {saving && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
            Record
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A reported settlement's money: due, paid, balance, and each payment
 *  (a mistaken one can be voided — it then stops counting). */
function SettlementPayments({ s, canVoid, onChanged }: {
  s: settlementsApi.ConsignmentSettlement;
  canVoid: boolean;
  onChanged: () => Promise<void>;
}) {
  const { formatDate } = useDateFormat();
  const confirm = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  const cur = consCurrencyOf(s.currency);
  const fmt = (n: number | null | undefined) => formatCurrencyAmount(n ?? 0, cur);
  const payments = s.payments ?? [];
  const voidOne = async (p: settlementsApi.SettlementPayment) => {
    if (!(await confirm({
      title: `Void ${fmt(p.amount)}?`,
      message: 'It stops counting toward this settlement and leaves Cash Flow.',
      confirmLabel: 'Void',
      variant: 'destructive',
    }))) return;
    setBusy(p.id);
    try {
      await settlementsApi.voidPayment(s.id, p.id);
      toast.success('Payment voided');
      await onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Void failed');
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="mt-4 space-y-2">
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <Label className="text-xs font-semibold">Payments</Label>
        <span className="text-gray-500">Due <span className="font-semibold text-gray-900 tabular-nums">{fmt(s.netAmount)}</span></span>
        <span className="text-gray-500">Paid <span className="font-semibold text-emerald-700 tabular-nums">{fmt(s.paidAmount)}</span></span>
        <span className="text-gray-500">Balance <span className="font-semibold text-amber-700 tabular-nums">{fmt(s.balance)}</span></span>
      </div>
      {payments.length === 0 ? (
        <div className="text-xs text-gray-400">No payment yet.</div>
      ) : (
        <div className="border rounded-md overflow-x-auto">
          <ListTable>
            <TableHeader>
              <TableRow>
                <TableHead className="w-28">Date</TableHead>
                <TableHead className="w-24">Method</TableHead>
                <TableHead>Reference</TableHead>
                <TableHead className="text-right w-28">Amount</TableHead>
                <TableHead className="w-20"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {payments.map(p => (
                <TableRow key={p.id} className={p.voidedAt ? 'opacity-60' : undefined}>
                  <TableCell className="text-xs">{formatDate(p.paymentDate)}</TableCell>
                  <TableCell className="text-xs">{paymentMethodLabel(p.method) || '—'}</TableCell>
                  <TableCell className="text-xs text-gray-600">{p.reference ?? p.notes ?? '—'}</TableCell>
                  <TableCell className={`text-right tabular-nums text-xs font-medium ${p.voidedAt ? 'line-through' : ''}`}>{fmt(p.amount)}</TableCell>
                  <TableCell className="text-right">
                    {p.voidedAt ? (
                      <Badge variant="outline" className={statusBadgeClass('void')}>Void</Badge>
                    ) : canVoid ? (
                      <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-red-600 hover:text-red-700 hover:bg-red-50"
                        disabled={busy === p.id} onClick={() => voidOne(p)}>
                        {busy === p.id ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Void'}
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </ListTable>
        </div>
      )}
    </div>
  );
}
