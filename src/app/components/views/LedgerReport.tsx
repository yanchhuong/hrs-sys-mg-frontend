import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Label } from '../ui/label';
import { DateInput } from '../common/DateInput';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { Users, UserRound } from 'lucide-react';
import {
  ListTable, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '../ui/table';
import { format, startOfMonth, endOfMonth } from 'date-fns';
import { toast } from 'sonner';
import { BookOpen, Printer, Eye, ArrowLeft, Info, FileText, TrendingUp, DollarSign, RotateCcw } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip';
import * as ledgerApi from '../../api/ledgerReports';
import { formatCurrencyAmount } from '../../utils/format';
import { formatPrimaryTotal, paymentRailsText, toPrimary, type CompanyCurrencyPair } from '../../utils/currencyMath';
import { compactCurrencyAmount } from '../../utils/compactMoney';
import { usePrimaryCurrency } from '../../hooks/usePrimaryCurrency';
import { useDateFormat } from '../../context/DateFormatContext';
import { useI18n } from '../../i18n/I18nContext';
import { StatCard } from '../common/StatCard';
import { StatCardsSkeleton, TableBodySkeletonRows } from '../common/LoadingSkeletons';
import { ListError } from '../common/ListStates';

/** Render an amount with the currency in front ("$1,200.00",
 *  "៛ 20,000", "₩ 1,300"). Unsigned — callers add their own sign. */
const fmtMoney = (n: number, currency: string): string =>
  formatCurrencyAmount(Math.abs(n ?? 0), currency);
/** Same as {@link fmtMoney} but preserves a minus sign — used for CN
 *  rows on the Total column so the negative contribution is visually
 *  distinct ("− $X", space after the minus, as on Invoice / Bill). */
const signedMoney = (n: number, currency: string): string =>
  formatCurrencyAmount(n ?? 0, currency);

/**
 * v-primary-currency-everywhere — the ledger reads in the company's
 * primary currency: every document at its own saved rate, every payment
 * at its own rate (the server sends these as `amountPrimary`,
 * `receivedPrimary`, `refundPrimary`; the group and grand figures come
 * already in the primary). An older server without them is converted
 * here at each document's rate.
 */
function entryInPrimary(e: ledgerApi.LedgerEntry, ccy: CompanyCurrencyPair) {
  const rate = e.exchangeRate && e.exchangeRate > 0 ? e.exchangeRate : null;
  const conv = (n: number | null | undefined, cur: string | null | undefined) =>
    toPrimary(n ?? 0, cur, ccy, rate) ?? 0;
  return {
    amount: e.amountPrimary ?? conv(e.amount, e.currency),
    received: e.receivedPrimary ?? (conv(e.receivedUsd, 'USD') + conv(e.receivedKhr, 'KHR')),
    refund: e.refundPrimary ?? (conv(e.refundUsd, 'USD') + conv(e.refundKhr, 'KHR')),
  };
}

/** A figure with a small grey line under it (the document's own amount,
 *  or the payment rails) when there is one. */
function WithHint({ main, hint }: { main: ReactNode; hint?: string }) {
  if (!hint) return <>{main}</>;
  return (
    <div className="flex flex-col items-end leading-tight">
      <span>{main}</span>
      <span className="text-[11px] text-gray-400 font-normal">{hint}</span>
    </div>
  );
}

interface LedgerReportProps {
  /** Drives the endpoint + labels. 'sale' shows AR (customer side);
   *  'purchase' shows AP (vendor side). */
  kind: 'sale' | 'purchase';
}

/** Hover-hint that sits next to the "Received" / "Paid" header cells
 *  in the grand totals strip. Spells out what the column actually is
 *  in P&L terms — Income (+) on the sale side, Expense (-) on
 *  purchase — so a reader can map the friendly label back to the
 *  accounting concept without leaving the page. */
function SettledTooltip({ kind }: { kind: 'sale' | 'purchase' }) {
  const text = kind === 'sale'
    ? 'Total Income (+) — money received from customers in this range.'
    : 'Total Expense (−) — money paid to vendors in this range.';
  return (
    <TooltipProvider delayDuration={120}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex items-center text-gray-400 hover:text-gray-600 cursor-help">
            <Info className="h-3 w-3" />
          </span>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-xs text-xs leading-relaxed">
          {text}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/**
 * Sale / Purchase Ledger report. One component drives both reports
 * because the data shape is identical and only the labels differ.
 *
 * <p>Per-party cards, chronological rows, running balance per group,
 * grand totals at the top. Date range defaults to the current month
 * so the page lands with a useful view on first open. Empty groups
 * (party with no in-range activity but a non-zero opening) still
 * render so the user can see the carry-forward state.</p>
 *
 * <p>v-primary-currency-everywhere — every money column is in the
 * company's primary currency (one Received / Paid column instead of a
 * column per payment currency); a document or payment in the other
 * currency shows its own amount as a small grey line under the figure.</p>
 */
export function LedgerReport({ kind }: LedgerReportProps) {
  const { formatDate } = useDateFormat();
  const { t } = useI18n();
  const ccy = usePrimaryCurrency();
  // Default range = the current month; Clear returns to it.
  const [defaultFrom] = useState<string>(() => format(startOfMonth(new Date()), 'yyyy-MM-dd'));
  const [defaultTo]   = useState<string>(() => format(endOfMonth(new Date()),   'yyyy-MM-dd'));
  const [from, setFrom] = useState<string>(defaultFrom);
  const [to, setTo]     = useState<string>(defaultTo);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [report, setReport] = useState<ledgerApi.LedgerReportResponse | null>(null);
  const [loading, setLoading] = useState(false);
  // Drives the two-level navigation: null = summary list (one row
  // per party), partyId = detail page for that customer / vendor.
  // Lives in component state instead of the URL because the Ledger
  // is mounted via a single nav leaf — keeps the change scoped.
  const [selectedPartyId, setSelectedPartyId] = useState<string | null>(null);
  const selectedGroup = useMemo(
    () => report?.groups.find(g => g.partyId === selectedPartyId) ?? null,
    [report, selectedPartyId]
  );

  /** The currency every figure on the page is in: the server says
   *  (`currency`); an older server's report falls back to the company's
   *  primary as read here. */
  const rc = report?.currency || ccy.primary;
  /** True when the server already sent group / balance figures in the
   *  primary. An older server sent each group in its first document's
   *  currency — those are converted below at the company rate. */
  const serverPrimary = !!report?.currency;
  const company: CompanyCurrencyPair = useMemo(
    () => ({
      primary: rc,
      // The company's other currency, seen from the report's currency.
      secondary: rc === ccy.primary ? ccy.secondary : (ccy.secondary === rc ? ccy.primary : ccy.secondary),
      rate: ccy.rate,
    }),
    [rc, ccy.primary, ccy.secondary, ccy.rate],
  );
  const groupMoney = (n: number, g: ledgerApi.LedgerGroup) =>
    serverPrimary ? n : (toPrimary(n, g.currency, company) ?? n);

  const labels = useMemo(() => kind === 'sale'
    ? {
        // Title reads from the i18n catalogue so the page heading
        // follows the sidebar's active language — a Khmer sidebar
        // shouldn't land the operator on an "English-only" page.
        title: t('nav.reports.sale_ledger'),
        party: 'Customer',
        // "Received" reads the way the user thinks about it on the sale
        // side — money the company collected, even though accountants
        // call this column Credit. Same number, friendlier label.
        amountHeader: 'Total',
        settledHeader: 'Received',
        // Refund on Sales = cash OUT to customer (we refunded them).
        // Negative contribution to "received", shown with leading −.
        refundHeader: 'Refund (-)',
        refundSign: '−',
        balanceLabel: 'AR',
        balanceMeaning: 'Accounts Receivable (customer owes us)',
      }
    : {
        title: t('nav.reports.purchase_ledger'),
        party: 'Vendor',
        amountHeader: 'Total',
        settledHeader: 'Paid',
        // Return on Purchases = cash / credit IN from vendor (we
        // returned goods or got refunded). Positive contribution,
        // shown with leading + to mirror the (-) sign on the sale
        // side and stay symmetric.
        refundHeader: 'Return (+)',
        refundSign: '+',
        balanceLabel: 'AP',
        balanceMeaning: 'Accounts Payable (we owe vendor)',
      },
    // `t` is stable across renders but including it silences the
    // exhaustive-deps lint and future-proofs against a language flip
    // while the ledger page is open.
    [kind, t]);

  const load = async (range?: { from: string; to: string }) => {
    setLoading(true);
    setLoadError(null);
    try {
      const fn = kind === 'sale' ? ledgerApi.saleLedger : ledgerApi.purchaseLedger;
      const r = await fn(range ?? { from, to });
      setReport(r);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to load ledger';
      // Keep a previously loaded report on screen and toast; with
      // nothing loaded yet, the inline error + Retry below explains
      // the blank page.
      if (report) toast.error(msg);
      else setLoadError(msg);
    } finally {
      setLoading(false);
    }
  };

  // Auto-load on mount + whenever the date range changes via Apply.
  // Not on every keystroke — the Apply button is the trigger so
  // half-typed dates don't fire a fetch.
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const grandClass = (n: number) => n === 0
    ? 'text-gray-500'
    : (kind === 'sale' ? (n > 0 ? 'text-amber-700' : 'text-emerald-700')
                       : (n > 0 ? 'text-rose-700'  : 'text-emerald-700'));

  /** Per-group figures in the primary. Received comes from the entries
   *  (each payment at its own rate) so the column agrees with the rows
   *  of the detail view; the rest is the server's group figure. */
  const groupFigures = useMemo(() => {
    const out: Record<string, { opening: number; total: number; received: number; refund: number; closing: number }> = {};
    for (const g of report?.groups ?? []) {
      let received = 0;
      for (const e of g.entries) received += entryInPrimary(e, company).received;
      out[g.partyId] = {
        opening: groupMoney(g.openingBalance, g),
        total: groupMoney(g.totalAmount, g),
        received: serverPrimary ? g.totalReceived : received,
        refund: groupMoney(g.totalRefund, g),
        closing: groupMoney(g.closingBalance, g),
      };
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, company, serverPrimary]);

  /** v-sale-ledger-sellers — regroup the flat entry list by
   *  seller (invoice.createdById). Only the parent doc rows count
   *  (child CN/DN carry balance=null but still contribute to
   *  Total / Received / Refund). Empty when no entry carries a
   *  seller ID (e.g., pre-v-sale-ledger-sellers data or Purchase
   *  side). Every figure in the primary. */
  const sellerGroups = useMemo(() => {
    const acc = new Map<string, {
      sellerId: string; sellerName: string;
      invoiceCount: number; itemCount: number;
      total: number; received: number; refund: number;
    }>();
    for (const g of report?.groups ?? []) {
      for (const e of g.entries) {
        if (!e.sellerId) continue;
        // Only count parent docs (balance != null) as invoices
        // toward the "Invoices" count — CN/DN children roll their
        // amount + refund up here but shouldn't inflate the count.
        // != null: the API leaves null fields out, so a child row's
        // balance arrives as undefined, not null.
        const isRoot = e.balance != null;
        const cur = acc.get(e.sellerId) ?? {
          sellerId: e.sellerId,
          sellerName: e.sellerName ?? '(unknown)',
          invoiceCount: 0, itemCount: 0, total: 0, received: 0, refund: 0,
        };
        const p = entryInPrimary(e, company);
        cur.invoiceCount += isRoot ? 1 : 0;
        cur.itemCount    += e.itemQty ?? 0;
        cur.total        += p.amount;
        cur.received     += p.received;
        cur.refund       += p.refund;
        acc.set(e.sellerId, cur);
      }
    }
    return Array.from(acc.values()).sort((a, b) => a.sellerName.localeCompare(b.sellerName));
  }, [report, company]);

  /** Grand strip — every party in the primary. */
  const grand = useMemo(() => {
    const s = { total: 0, received: 0, refund: 0, closing: 0 };
    for (const id in groupFigures) {
      const f = groupFigures[id];
      s.total += f.total; s.received += f.received; s.refund += f.refund; s.closing += f.closing;
    }
    return s;
  }, [groupFigures]);
  /** Tile text: the figure in the primary, "≈ other currency" under it. */
  const tile = (n: number) => formatPrimaryTotal({ total: n, apart: {} }, company, compactCurrencyAmount);

  /** Render a cell — em-dash when there is no activity so the column
   *  doesn't fill with $0.00 / ៛ 0. */
  const moneyOrDash = (n: number) =>
    Math.abs(n) < 1e-9 ? <span className="text-gray-300">—</span> : fmtMoney(n, rc);
  const refundText = (n: number) =>
    Math.abs(n) < 1e-9 ? fmtMoney(0, rc) : `${labels.refundSign}${fmtMoney(n, rc)}`;

  /** Compact date-range filter — matches Transactions verbatim
   *  (feedback: filter strips must be consistent across list
   *  pages). "From" / "To" labels next to their DateInputs,
   *  no calendar icon or arrow. Apply stays here (Reports load
   *  on click, not on change, for backend cost reasons). */
  const inlineFilter = (
    <div className="filter-strip print:hidden">
      <Label className="text-xs text-gray-500">From</Label>
      <DateInput
        value={from}
        onChange={setFrom}
        className="h-9 w-36 text-sm"
        title="From date"
      />
      <Label className="text-xs text-gray-500">To</Label>
      <DateInput
        value={to}
        onChange={setTo}
        className="h-9 w-36 text-sm"
        title="To date"
      />
      <Button size="sm" onClick={() => load()} disabled={loading} className="h-9 shrink-0">
        {loading ? 'Loading…' : 'Apply'}
      </Button>
      {(from !== defaultFrom || to !== defaultTo) && (
        <Button size="sm" variant="ghost" className="h-9 shrink-0" onClick={() => {
          setFrom(defaultFrom);
          setTo(defaultTo);
          return load({ from: defaultFrom, to: defaultTo });
        }}>
          Clear
        </Button>
      )}
    </div>
  );

  /** v-sale-ledger-sellers — extracted so both the Sale-side
   *  Customers tab and the Purchase-side single card render the
   *  same per-party summary without JSX drift. */
  const renderCustomerTable = () => (
    <ListTable>
      <TableHeader>
        <TableRow>
          <TableHead>{labels.party}</TableHead>
          <TableHead className="text-right w-28">Opening</TableHead>
          <TableHead className="text-right w-28">{labels.amountHeader}</TableHead>
          <TableHead className="text-right w-28">{labels.settledHeader}</TableHead>
          <TableHead className="text-right w-28">{labels.refundHeader}</TableHead>
          <TableHead className="text-right w-32">Closing ({labels.balanceLabel})</TableHead>
          <TableHead className="w-28 print:hidden"></TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {report!.groups.map(g => {
          const f = groupFigures[g.partyId];
          return (
            <TableRow key={g.partyId} className="hover:bg-gray-50 cursor-pointer"
                      onClick={() => setSelectedPartyId(g.partyId)}>
              <TableCell>
                <div className="flex items-center gap-2">
                  <span className="font-medium">{g.partyName}</span>
                  {g.partyType && (
                    <Badge variant="outline" className={g.partyType === 'business'
                      ? 'bg-violet-50 text-violet-700 border-violet-200'
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200'}>
                      {g.partyType}
                    </Badge>
                  )}
                </div>
              </TableCell>
              <TableCell className="text-right tabular-nums text-sm">{signedMoney(f.opening, rc)}</TableCell>
              <TableCell className="text-right tabular-nums text-sm">{signedMoney(f.total, rc)}</TableCell>
              <TableCell className="text-right tabular-nums text-sm">{moneyOrDash(f.received)}</TableCell>
              <TableCell className={`text-right tabular-nums text-sm ${kind === 'sale' ? 'text-rose-600' : 'text-emerald-700'}`}>
                {refundText(f.refund)}
              </TableCell>
              <TableCell className={`text-right tabular-nums text-sm font-medium ${grandClass(f.closing)}`}>
                {signedMoney(f.closing, rc)}
              </TableCell>
              <TableCell className="text-right print:hidden">
                <Button size="sm" variant="outline"
                        onClick={ev => { ev.stopPropagation(); setSelectedPartyId(g.partyId); }}>
                  <Eye className="h-3.5 w-3.5 mr-1" /> View Details
                </Button>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </ListTable>
  );

  const grandTotal = tile(grand.total);
  const grandReceived = tile(grand.received);
  const grandRefund = tile(grand.refund);
  const grandClosing = tile(grand.closing);

  return (
    <div className="space-y-6 print:space-y-3">
      <div className="page-header-strip print:hidden">
        <div className="flex items-center gap-2">
          <BookOpen className="h-6 w-6 text-gray-500" />
          <h1 className="text-3xl font-bold">{labels.title}</h1>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button variant="outline" onClick={() => window.print()}>
            <Printer className="h-4 w-4 mr-1.5" /> Print
          </Button>
        </div>
      </div>

      {/* Date range is always on screen (it used to render only next
          to a non-empty party list, so an empty month left no way to
          pick another range). Hidden on the per-party detail view. */}
      {selectedPartyId === null && inlineFilter}

      {loadError && !report && !loading && (
        <Card>
          <CardContent className="pt-4">
            <ListError message={loadError} onRetry={() => { void load(); }} />
          </CardContent>
        </Card>
      )}

      {/* v-skeleton-loading — first-load placeholder for the stat
          strip + the group table. Matches the shape of the real
          content so nothing shifts when {@link load} resolves.
          Only fires when we have neither data yet nor an error;
          re-runs (clicking Apply on a reloaded range) keep the
          previous report visible so the operator can compare
          old vs. new without a jarring re-mount. */}
      {loading && !report && (
        <>
          <StatCardsSkeleton cards={4} />
          <Card>
            <CardContent className="pt-4">
              <ListTable>
                <TableHeader>
                  <TableRow>
                    <TableHead>{labels.party}</TableHead>
                    <TableHead className="text-right w-28">Opening</TableHead>
                    <TableHead className="text-right w-28">{labels.amountHeader}</TableHead>
                    <TableHead className="text-right w-28">{labels.settledHeader}</TableHead>
                    <TableHead className="text-right w-28">{labels.refundHeader}</TableHead>
                    <TableHead className="text-right w-32">Closing</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableBodySkeletonRows rows={6} columns={6} />
                </TableBody>
              </ListTable>
            </CardContent>
          </Card>
        </>
      )}

      {/* Grand totals strip — one Card per metric, Payroll Report
          style, every figure in the primary with the other currency
          on the second line. */}
      {report && (
        // `.stat-strip` turns this row into a swipeable horizontal
        // strip on mobile (cards keep a readable 260px width instead
        // of cramping into a 2-col grid) and reverts to the desired
        // column count on ≥md via the `.stat-cols-N` modifier. See
        // styles/index.css for the responsive contract.
        <div className="stat-strip stat-cols-4">
          <StatCard
            icon={FileText}
            tone="blue"
            label="Total"
            value={grandTotal.value}
            sub={grandTotal.sub}
          />
          <StatCard
            icon={TrendingUp}
            tone="green"
            label={labels.settledHeader}
            value={grandReceived.value}
            sub={grandReceived.sub}
            hint={<SettledTooltip kind={kind} />}
          />
          <StatCard
            icon={RotateCcw}
            tone={kind === 'sale' ? 'red' : 'green'}
            label={labels.refundHeader}
            value={Math.abs(grand.refund) < 1e-9 ? grandRefund.value : `${labels.refundSign}${grandRefund.value}`}
            sub={grandRefund.sub}
          />
          <StatCard
            icon={DollarSign}
            tone="purple"
            label={`Closing Balance (${labels.balanceLabel})`}
            value={grandClosing.value}
            sub={grandClosing.sub}
          />
        </div>
      )}

      {report && report.groups.length === 0 && (
        <Card>
          <CardContent className="py-12 text-center text-gray-500">
            No activity in this period.
          </CardContent>
        </Card>
      )}

      {/* v-sale-ledger-sellers — Sale-side gets two tabs:
          Customers (existing per-party summary) + Sellers (per-
          cashier aggregate). Purchase side has no cashier concept
          so it keeps the single Vendors view. */}
      {report && report.groups.length > 0 && selectedPartyId === null && kind === 'sale' && (
        <Tabs defaultValue="customers" className="space-y-4">
          {/* Tabs on the LEFT, date filter on the RIGHT — same
              row. Wraps on narrow screens without collapsing the
              underline of the tab strip. */}
          <div className="flex items-center gap-3">
            <TabsList>
              <TabsTrigger value="customers">
                <Users className="h-3.5 w-3.5" />
                Customers
              </TabsTrigger>
              <TabsTrigger value="sellers">
                <UserRound className="h-3.5 w-3.5" />
                Sellers
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="sellers" className="mt-0">
            <Card className="print:shadow-none print:border-0">
              {/* Card title dropped — the tab label above already
                  reads "Sellers", so a second heading is noise. */}
              <CardContent className="pt-3">
                {sellerGroups.length === 0 ? (
                  <p className="text-sm text-gray-500 py-6 text-center">
                    No seller data in this period.
                  </p>
                ) : (
                  <ListTable>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Seller</TableHead>
                        <TableHead className="text-right w-28">Invoices</TableHead>
                        <TableHead className="text-right w-24">Items</TableHead>
                        <TableHead className="text-right w-28">{labels.amountHeader}</TableHead>
                        <TableHead className="text-right w-28">{labels.settledHeader}</TableHead>
                        <TableHead className="text-right w-28">{labels.refundHeader}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {sellerGroups.map(s => (
                        <TableRow key={s.sellerId}>
                          <TableCell>
                            <span className="font-medium">{s.sellerName}</span>
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-sm">
                            {s.invoiceCount}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-sm">
                            {s.itemCount.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-sm">
                            {signedMoney(s.total, rc)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-sm">
                            {moneyOrDash(s.received)}
                          </TableCell>
                          <TableCell className={`text-right tabular-nums text-sm ${kind === 'sale' ? 'text-rose-600' : 'text-emerald-700'}`}>
                            {refundText(s.refund)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </ListTable>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="customers" className="mt-0">
            <Card className="print:shadow-none print:border-0">
              {/* Card title dropped — tab label above says
                  "Customers" already. */}
              <CardContent className="pt-3">
                {renderCustomerTable()}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      )}

      {/* Purchase side keeps the single Vendors card (no seller
          concept on bills). Uses the shared renderCustomerTable
          helper defined above so both sides stay in visual sync.
          Date filter sits inline with the CardTitle so it's on
          the same row as the "Vendors" heading. */}
      {report && report.groups.length > 0 && selectedPartyId === null && kind === 'purchase' && (
        <Card className="print:shadow-none print:border-0">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">{labels.party}s</CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            {renderCustomerTable()}
          </CardContent>
        </Card>
      )}

      {/* Back button — only on detail view. Lives above the per-party
          card so it's the first action the user sees on the page. */}
      {report && selectedPartyId !== null && (
        <div className="flex items-center gap-2 print:hidden">
          <Button variant="outline" size="sm" onClick={() => setSelectedPartyId(null)}>
            <ArrowLeft className="h-3.5 w-3.5 mr-1" /> Back to {labels.party}s
          </Button>
          {selectedGroup && (
            <span className="text-sm text-gray-600">
              · {selectedGroup.partyName}
            </span>
          )}
        </div>
      )}

      {report && selectedPartyId !== null && report.groups
        .filter(g => g.partyId === selectedPartyId)
        .map(g => {
        const f = groupFigures[g.partyId];
        return (
        <Card key={g.partyId} className="print:shadow-none print:border print:break-inside-avoid">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <CardTitle className="text-base flex items-center gap-2">
                {g.partyName}
                {g.partyType && (
                  <Badge variant="outline" className={g.partyType === 'business'
                    ? 'bg-violet-50 text-violet-700 border-violet-200'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'}>
                    {g.partyType}
                  </Badge>
                )}
              </CardTitle>
              <div className="text-xs text-gray-500 flex gap-4">
                <span>Opening: <span className="tabular-nums">{signedMoney(f.opening, rc)}</span></span>
                <span>Closing: <span className={`tabular-nums font-medium ${grandClass(f.closing)}`}>
                  {signedMoney(f.closing, rc)}
                </span></span>
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-0">
            <ListTable>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-28">Date</TableHead>
                  <TableHead className="w-44">Doc No</TableHead>
                  <TableHead className="w-32">Type</TableHead>
                  <TableHead>Reference</TableHead>
                  <TableHead className="text-right w-28">{labels.amountHeader}</TableHead>
                  <TableHead className="text-right w-28">{labels.settledHeader}</TableHead>
                  <TableHead className="text-right w-28">{labels.refundHeader}</TableHead>
                  <TableHead className="text-right w-32">Balance</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {Math.abs(f.opening) > 1e-9 && (
                  <TableRow className="bg-gray-50/60">
                    <TableCell className="text-xs text-gray-500" colSpan={7}>Opening balance</TableCell>
                    <TableCell className="text-right tabular-nums text-xs">
                      {signedMoney(f.opening, rc)}
                    </TableCell>
                  </TableRow>
                )}
                {g.entries.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center text-gray-400 py-6 text-sm">
                      No activity in this period.
                    </TableCell>
                  </TableRow>
                ) : g.entries.map(e => {
                  // Child rows (Credit / Debit Note) carry balance = null,
                  // which is how the backend signals "indent + hide
                  // Balance cell". Same shape as the Invoice list page:
                  // one Balance line per chain, on the parent row.
                  const isChild = e.balance == null;
                  const p = entryInPrimary(e, company);
                  const docCur = e.currency || rc;
                  // The document's own amount under the primary figure,
                  // only when it is in another currency.
                  const amountHint = docCur !== rc && e.amount !== 0 ? signedMoney(e.amount, docCur) : undefined;
                  const balance = e.balance == null ? null
                    : serverPrimary ? e.balance : (toPrimary(e.balance, docCur, company, e.exchangeRate) ?? e.balance);
                  return (
                  <TableRow key={e.id} className={isChild ? 'bg-gray-50/40' : ''}>
                    <TableCell className={`text-sm ${isChild ? 'pl-8 text-gray-500' : ''}`}>{formatDate(e.date)}</TableCell>
                    <TableCell className={`tabular-nums text-xs ${isChild ? 'text-gray-500' : ''}`}>
                      {isChild && <span className="text-gray-400 mr-1">└</span>}
                      {e.docNo}
                    </TableCell>
                    <TableCell className={`text-sm ${isChild ? 'text-gray-500' : ''}`}>{e.docType}</TableCell>
                    <TableCell className="text-xs text-gray-500">{e.reference}</TableCell>
                    <TableCell className={`text-right tabular-nums text-sm ${p.amount < 0 ? 'text-rose-600' : ''}`}>
                      {e.amount === 0 ? '—' : <WithHint main={signedMoney(p.amount, rc)} hint={amountHint} />}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-sm">
                      {Math.abs(p.received) < 1e-9 && !paymentRailsText(e.receivedUsd, e.receivedKhr, rc)
                        ? <span className="text-gray-300">—</span>
                        : <WithHint main={fmtMoney(p.received, rc)} hint={paymentRailsText(e.receivedUsd, e.receivedKhr, rc)} />}
                    </TableCell>
                    <TableCell className={`text-right tabular-nums text-sm ${kind === 'sale' ? 'text-rose-600' : 'text-emerald-700'}`}>
                      {Math.abs(p.refund) < 1e-9 && !paymentRailsText(e.refundUsd, e.refundKhr, rc)
                        ? '—'
                        : <WithHint main={`${labels.refundSign}${fmtMoney(p.refund, rc)}`} hint={paymentRailsText(e.refundUsd, e.refundKhr, rc)} />}
                    </TableCell>
                    <TableCell className={`text-right tabular-nums text-sm ${balance == null ? 'text-gray-300' : grandClass(balance)}`}>
                      {balance == null ? '—' : signedMoney(balance, rc)}
                    </TableCell>
                  </TableRow>
                  );
                })}
                {/* Subtotal — the party's figures in the primary. */}
                <TableRow className="bg-gray-50 font-medium">
                  <TableCell colSpan={4}>Subtotal</TableCell>
                  <TableCell className="text-right tabular-nums">{signedMoney(f.total, rc)}</TableCell>
                  <TableCell className="text-right tabular-nums">{moneyOrDash(f.received)}</TableCell>
                  <TableCell className={`text-right tabular-nums ${kind === 'sale' ? 'text-rose-600' : 'text-emerald-700'}`}>
                    {refundText(f.refund)}
                  </TableCell>
                  <TableCell className={`text-right tabular-nums ${grandClass(f.closing)}`}>
                    {signedMoney(f.closing, rc)}
                  </TableCell>
                </TableRow>
              </TableBody>
            </ListTable>
          </CardContent>
        </Card>
        );
      })}
    </div>
  );
}

/** Sale Ledger wrapper for the nav system — keeps the leaf
 *  configuration tidy without a custom `initialView` prop. */
export function SaleLedger()     { return <LedgerReport kind="sale" />; }
/** Purchase Ledger wrapper — same idea, vendor-side. */
export function PurchaseLedger() { return <LedgerReport kind="purchase" />; }

// StatCard is imported from common/StatCard — single source of truth
// shared with Reports.tsx and ProfitLossReport.tsx.
