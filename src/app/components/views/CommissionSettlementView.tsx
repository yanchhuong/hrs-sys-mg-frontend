import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '../ui/select';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from '../ui/dialog';
import {
  ListTable, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '../ui/table';
import { DateInput } from '../common/DateInput';
import { Loader2, Plus, RefreshCw, Trash2, Eye, Wallet, ReceiptText, DollarSign, Edit3, Search } from 'lucide-react';
import { StatCard } from '../common/StatCard';
import { formatCurrencyAmount, formatNumber } from '../../utils/format';
import { formatPrimaryTotal, rowsInPrimary } from '../../utils/currencyMath';
import { compactCurrencyAmount } from '../../utils/compactMoney';
import { usePrimaryCurrency } from '../../hooks/usePrimaryCurrency';
import {
  commissionSettlement,
} from '../../api/commissionSettlement';
import type {
  SettlementHeader, SettlementFull, Preview, PaymentMethod, SettlementStatus,
} from '../../api/commissionSettlement';
import * as usersApi from '../../api/users';
import { NumericInput } from '../common/NumericInput';
import { Pagination } from '../common/Pagination';
import { ListEmpty, ListError } from '../common/ListStates';
import { TableRowsSkeleton } from '../common/LoadingSkeletons';
import { usePagination } from '../../hooks/usePagination';
import { useConfirm } from '../../context/ConfirmContext';
import { useAuth } from '../../context/AuthContext';
import { useDateFormat } from '../../context/DateFormatContext';
import { statusBadgeClass } from '../../utils/statusTones';
import { format as formatLocalDate } from 'date-fns';
import { DropdownSelect } from '../common/DropdownSelect';

const STATUS_META: Record<SettlementStatus, { label: string; cls: string }> = {
  // App-wide palette (utils/statusTones) — outline Badges.
  DRAFT:          { label: 'Draft',          cls: statusBadgeClass('draft') },
  CONFIRMED:      { label: 'Confirmed',      cls: statusBadgeClass('confirmed') },
  PARTIALLY_PAID: { label: 'Partially Paid', cls: statusBadgeClass('partially') },
  PAID:           { label: 'Paid',           cls: statusBadgeClass('paid') },
  CANCELLED:      { label: 'Cancelled',      cls: statusBadgeClass('cancelled') },
};

/** v-primary-currency-everywhere — an amount in a settlement's own
 *  currency; the company's primary when an older API sends none. */
function useSettlementMoney() {
  const ccy = usePrimaryCurrency();
  return (n: number | null | undefined, currency?: string | null) => formatCurrencyAmount(n, currency || ccy.primary);
}

const PM_LABEL: Record<PaymentMethod, string> = {
  CASH: 'Cash', BANK: 'Bank Transfer', PAYROLL: 'Payroll',
  MOBILE: 'Mobile Payment', CHEQUE: 'Cheque',
};

/**
 * v-commission-settlement-mvp — the Settlement tab on the
 * Commission page. Lists all settlement records for the tenant
 * with per-status pills; the New Settlement dialog previews an
 * upcoming settlement (server-computed) then commits it.
 */
export function CommissionSettlementView() {
  const [rows, setRows] = useState<SettlementHeader[]>([]);
  const [users, setUsers] = useState<usersApi.User[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [viewing, setViewing] = useState<SettlementFull | null>(null);
  const [editingStatus, setEditingStatus] = useState<SettlementHeader | null>(null);
  const confirm = useConfirm();
  const { formatDate } = useDateFormat();
  const ccy = usePrimaryCurrency();
  const money = useSettlementMoney();
  // CommissionSettlementController is hasAnyRole('ADMIN','MANAGER') on the API.
  const { currentUser } = useAuth();
  const canManage = currentUser?.role === 'admin' || currentUser?.role === 'manager';
  // Client-side filters (the list endpoint returns every run).
  // From/To match on period overlap, like the Commission tab.
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<SettlementStatus | ''>('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ls, up] = await Promise.all([
        commissionSettlement.list(),
        usersApi.list({ size: 200 }).catch(() => ({ data: [] as usersApi.User[] } as any)),
      ]);
      setRows(ls);
      setUsers(((up?.data ?? []) as usersApi.User[]));
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Failed to load settlements');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const userName = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of users) m.set(u.id, u.name?.trim() || u.username?.trim() || u.email);
    return m;
  }, [users]);

  const isFiltered = !!(search || statusFilter || dateFrom || dateTo);
  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(r => {
      if (statusFilter && r.status !== statusFilter) return false;
      if (dateFrom && r.periodEnd < dateFrom) return false;
      if (dateTo && r.periodStart > dateTo) return false;
      if (q) {
        const seller = userName.get(r.sellerId) ?? '';
        const hay = `${r.settlementNo} ${r.referenceNo ?? ''} ${seller}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, search, statusFilter, dateFrom, dateTo, userName]);
  const pagination = usePagination(filteredRows, 20);

  // v-primary-currency-everywhere — tiles total in the company's primary;
  // a settlement made in another currency converts at the company rate.
  const totals = useMemo(() => {
    const sum = (pick: (r: SettlementHeader) => number | null | undefined) =>
      formatPrimaryTotal(rowsInPrimary(filteredRows.map(r => ({ amount: pick(r), currency: r.currency || ccy.primary })), ccy), ccy, compactCurrencyAmount);
    return {
      count: filteredRows.length,
      sales: sum(r => r.totalSales),
      comm: sum(r => r.totalCommission),
      unpaid: sum(r => r.balanceAmount),
    };
  }, [filteredRows, ccy]);

  const doDelete = async (r: SettlementHeader) => {
    if (!(await confirm({
      title: `Delete settlement ${r.settlementNo}?`,
      message: 'Its invoices become available for settlement again.',
      confirmLabel: 'Delete',
      variant: 'destructive',
    }))) return;
    try {
      await commissionSettlement.remove(r.id);
      toast.success('Settlement deleted');
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Delete failed');
    }
  };
  const doView = async (r: SettlementHeader) => {
    try { setViewing(await commissionSettlement.get(r.id)); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Load failed'); }
  };

  return (
    <div className="space-y-4">
      <div className="stat-strip stat-cols-4">
        <StatCard label="Settlements"  value={formatNumber(totals.count)}  icon={ReceiptText} tone="blue" />
        <StatCard label="Total Sales"  value={totals.sales.value} sub={totals.sales.sub} icon={DollarSign}  tone="green" />
        <StatCard label="Total Commission" value={totals.comm.value} sub={totals.comm.sub} icon={Wallet}      tone="amber" />
        <StatCard label="Outstanding"  value={totals.unpaid.value} sub={totals.unpaid.sub} icon={Wallet}      tone="orange"
          hint="Sum of balance_amount on settlements not yet fully paid" />
      </div>

      <Card>
        <CardHeader className="space-y-3">
          <div className="flex flex-row items-center justify-between gap-3">
          <CardTitle>Commission Settlements</CardTitle>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={load} disabled={loading}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            </Button>
            {canManage && (
              <Button size="sm" onClick={() => setDialogOpen(true)}>
                <Plus className="h-4 w-4 mr-1.5" /> New settlement
              </Button>
            )}
          </div>
          </div>
          {/* One filter strip, same as Transactions. */}
          <div className="filter-strip">
            <div className="relative shrink-0">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400" />
              <Input
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search No, refer no, seller…"
                className="h-9 w-64 pl-7 text-sm"
              />
            </div>
            <DropdownSelect
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value as SettlementStatus | '')}
              className="h-9 rounded-md border border-input bg-transparent px-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring shrink-0"
            >
              <option value="">Status : All</option>
              {(Object.keys(STATUS_META) as SettlementStatus[]).map(k => (
                <option key={k} value={k}>Status : {STATUS_META[k].label}</option>
              ))}
            </DropdownSelect>
            <Label className="text-xs text-gray-500">From</Label>
            <DateInput value={dateFrom || null} onChange={v => setDateFrom(v ?? '')} max={dateTo || undefined} />
            <Label className="text-xs text-gray-500">To</Label>
            <DateInput value={dateTo || null} onChange={v => setDateTo(v ?? '')} min={dateFrom || undefined} />
            {isFiltered && (
              <Button
                size="sm" variant="ghost" className="h-9 shrink-0"
                onClick={() => { setSearch(''); setStatusFilter(''); setDateFrom(''); setDateTo(''); }}
              >
                Clear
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
            <ListEmpty noun="settlements" filtered={isFiltered} />
          ) : (
            <>
            <ListTable>
              <TableHeader>
                <TableRow>
                  <TableHead>Settlement No</TableHead>
                  {/* The payment reference captured on the create /
                      status dialogs (a bank TRX-… or receipt number).
                      It was stored and shown only inside the detail
                      dialog, so reconciling a bank statement against
                      this list meant opening every row. */}
                  <TableHead>Refer No.</TableHead>
                  <TableHead>Seller</TableHead>
                  <TableHead>Period</TableHead>
                  <TableHead className="text-right">Invoices</TableHead>
                  <TableHead className="text-right">Total Sales</TableHead>
                  <TableHead className="text-right">Commission</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-24">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pagination.paginatedItems.map(r => {
                  const s = STATUS_META[r.status];
                  return (
                    <TableRow key={r.id} className="hover:bg-gray-50">
                      <TableCell className="font-medium">{r.settlementNo}</TableCell>
                      <TableCell className="text-xs tabular-nums text-gray-600">
                        {r.referenceNo || '—'}
                      </TableCell>
                      <TableCell>{userName.get(r.sellerId) ?? r.sellerId.slice(0, 8)}</TableCell>
                      <TableCell className="text-xs text-gray-600">
                        {formatDate(r.periodStart)} → {formatDate(r.periodEnd)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatNumber(r.invoiceCount)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(r.totalSales, r.currency)}</TableCell>
                      <TableCell className="text-right tabular-nums font-medium text-emerald-700">
                        {money(r.totalCommission, r.currency)}
                      </TableCell>
                      <TableCell className={`text-right tabular-nums ${r.balanceAmount > 0 ? 'text-amber-700' : ''}`}>
                        {money(r.balanceAmount, r.currency)}
                      </TableCell>
                      <TableCell><Badge variant="outline" className={s.cls}>{s.label}</Badge></TableCell>
                      <TableCell>
                        <div className="flex gap-1">
                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => doView(r)} title="View details">
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                          {canManage && (
                            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setEditingStatus(r)} title="Update status / payment">
                              <Edit3 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {canManage && (
                            <Button variant="ghost" size="icon" className="h-7 w-7 text-red-600 hover:text-red-700 hover:bg-red-50" onClick={() => doDelete(r)} title="Delete">
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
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

      <NewSettlementDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        users={users}
        onCreated={() => { setDialogOpen(false); void load(); }}
      />

      <ViewSettlementDialog
        full={viewing}
        onOpenChange={o => { if (!o) setViewing(null); }}
        sellerName={viewing ? (userName.get(viewing.header.sellerId) ?? viewing.header.sellerId.slice(0, 8)) : ''}
      />

      <StatusUpdateDialog
        row={editingStatus}
        onOpenChange={o => { if (!o) setEditingStatus(null); }}
        onSaved={() => { setEditingStatus(null); void load(); }}
      />
    </div>
  );
}

/* ------------------------------------------------------------ */
/* New settlement dialog — Seller + period → preview → confirm  */
/* ------------------------------------------------------------ */

function NewSettlementDialog({
  open, onOpenChange, users, onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  users: usersApi.User[];
  onCreated: () => void;
}) {
  const { formatDate } = useDateFormat();
  // Local calendar date — toISOString() is UTC (yesterday before 07:00).
  const today = formatLocalDate(new Date(), 'yyyy-MM-dd');
  const firstOfMonth = today.slice(0, 8) + '01';
  const [sellerId, setSellerId] = useState<string>('');
  const [from, setFrom] = useState<string>(firstOfMonth);
  const [to,   setTo]   = useState<string>(today);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | ''>('');
  const [referenceNo, setReferenceNo] = useState('');
  const [remark, setRemark] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving]  = useState(false);
  const money = useSettlementMoney();
  const lineCur = preview?.currency;

  useEffect(() => {
    if (open) {
      setSellerId(''); setFrom(firstOfMonth); setTo(today);
      setPaymentMethod(''); setReferenceNo(''); setRemark('');
      setPreview(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /** Client-side guardrails so an obviously-broken period never
   *  hits the wire. Server enforces the same rules — this is
   *  belt-and-braces so the operator sees a fast, precise error. */
  const periodError = (() => {
    if (!from || !to) return 'Pick a period';
    if (from > to)    return `From (${from}) is after To (${to}). Swap the dates.`;
    if (to > today)   return `To (${to}) is in the future. Settlements can only cover past sales.`;
    return null;
  })();

  const doPreview = async () => {
    if (!sellerId) { toast.error('Pick a seller first'); return; }
    if (periodError) { toast.error(periodError); return; }
    setLoading(true);
    try {
      setPreview(await commissionSettlement.preview({
        sellerId, periodStart: from, periodEnd: to,
      }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Preview failed');
    } finally { setLoading(false); }
  };

  const doConfirm = async () => {
    if (!sellerId) { toast.error('Pick a seller first'); return; }
    if (periodError) { toast.error(periodError); return; }
    if (!preview || preview.invoiceCount === 0) {
      toast.error('Nothing to settle — preview first and check for unsettled invoices in this range.');
      return;
    }
    setSaving(true);
    try {
      await commissionSettlement.create({
        sellerId, periodStart: from, periodEnd: to,
        paymentMethod: paymentMethod || null,
        referenceNo: referenceNo || null,
        remark: remark || null,
      });
      toast.success('Settlement created');
      onCreated();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Create failed');
    } finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New Commission Settlement</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label>Seller <span className="text-red-500">*</span></Label>
              <Select value={sellerId} onValueChange={setSellerId}>
                <SelectTrigger><SelectValue placeholder="Pick a seller" /></SelectTrigger>
                <SelectContent>
                  {users.map(u => (
                    <SelectItem key={u.id} value={u.id}>
                      {u.name?.trim() || u.username?.trim() || u.email}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Payment Method</Label>
              <Select value={paymentMethod} onValueChange={v => setPaymentMethod(v as PaymentMethod)}>
                <SelectTrigger><SelectValue placeholder="—" /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(PM_LABEL) as PaymentMethod[]).map(k => (
                    <SelectItem key={k} value={k}>{PM_LABEL[k]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1">
            <Label>Period <span className="text-red-500">*</span></Label>
            <div className="filter-strip">
              <Label className="text-xs text-gray-500 shrink-0">From</Label>
              <DateInput value={from} onChange={setFrom} max={to || today} className="h-9 w-40 text-sm shrink-0" title="From date" />
              <Label className="text-xs text-gray-500">To</Label>
              <DateInput value={to}   onChange={setTo}   min={from || undefined} max={today} className="h-9 w-40 text-sm" title="To date" />
              <Button size="sm" variant="outline"
                onClick={doPreview}
                disabled={loading || !sellerId || !!periodError}
                className="h-9">
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Preview'}
              </Button>
            </div>
            {periodError && (
              <p className="text-[11px] text-red-600 mt-1">{periodError}</p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label>Reference No</Label>
              <Input value={referenceNo} onChange={e => setReferenceNo(e.target.value)} placeholder="TRX-…" maxLength={120} />
            </div>
            <div className="space-y-1">
              <Label>Remark</Label>
              <Input value={remark} onChange={e => setRemark(e.target.value)} placeholder="optional" maxLength={500} />
            </div>
          </div>

          {preview && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Preview</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-3 gap-3 text-sm mb-3">
                  <div>
                    <div className="text-xs text-gray-500">Invoices</div>
                    <div className="font-medium">{formatNumber(preview.invoiceCount)}</div>
                  </div>
                  <div>
                    <div className="text-xs text-gray-500">Total Sales</div>
                    <div className="font-medium">{money(preview.totalSales, preview.currency)}</div>
                  </div>
                  <div>
                    <div className="text-xs text-gray-500">Total Commission</div>
                    <div className="font-medium text-emerald-700">{money(preview.totalCommission, preview.currency)}</div>
                  </div>
                </div>
                {preview.skippedAlreadySettled > 0 && (
                  <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1 mb-3">
                    {preview.skippedAlreadySettled}{' '}invoice{preview.skippedAlreadySettled === 1 ? '' : 's'} in this range {preview.skippedAlreadySettled === 1 ? 'was' : 'were'} already covered by another settlement and excluded.
                  </p>
                )}
                {preview.invoiceCount === 0 ? (
                  <div className="text-center py-4 text-xs text-gray-500">
                    No unsettled sale invoices for this seller in this period.
                  </div>
                ) : (
                  <ListTable className="max-h-56">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Invoice</TableHead>
                        <TableHead>Date</TableHead>
                        <TableHead className="text-right">Sale</TableHead>
                        <TableHead className="text-right">Commission</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {preview.lines.map(l => (
                        <TableRow key={l.invoiceId}>
                          <TableCell className="text-xs font-medium">{l.invoiceNo ?? l.invoiceId.slice(0, 8)}</TableCell>
                          <TableCell className="text-xs text-gray-600">{l.issueDate ? formatDate(l.issueDate) : '—'}</TableCell>
                          <TableCell className="text-right text-xs tabular-nums">{money(l.saleAmount, lineCur)}</TableCell>
                          <TableCell className="text-right text-xs tabular-nums text-emerald-700">
                            {money(l.commissionAmount, lineCur)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </ListTable>
                )}
              </CardContent>
            </Card>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={doConfirm} disabled={saving || !preview || preview.invoiceCount === 0}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> : null}
            Confirm settlement
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------ */
/* View settlement dialog — read-only details table             */
/* ------------------------------------------------------------ */

function ViewSettlementDialog({
  full, sellerName, onOpenChange,
}: {
  full: SettlementFull | null;
  sellerName: string;
  onOpenChange: (v: boolean) => void;
}) {
  const { formatDate } = useDateFormat();
  const money = useSettlementMoney();
  const lineCur = full?.header.currency;
  return (
    <Dialog open={!!full} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {full ? full.header.settlementNo : 'Settlement'}
          </DialogTitle>
        </DialogHeader>
        {full && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-3 gap-3">
              <div><div className="text-xs text-gray-500">Seller</div><div>{sellerName}</div></div>
              <div><div className="text-xs text-gray-500">Period</div><div>{formatDate(full.header.periodStart)} → {formatDate(full.header.periodEnd)}</div></div>
              <div><div className="text-xs text-gray-500">Status</div><div><Badge variant="outline" className={STATUS_META[full.header.status].cls}>{STATUS_META[full.header.status].label}</Badge></div></div>
              <div><div className="text-xs text-gray-500">Invoices</div><div>{formatNumber(full.header.invoiceCount)}</div></div>
              <div><div className="text-xs text-gray-500">Total Sales</div><div>{money(full.header.totalSales, full.header.currency)}</div></div>
              <div><div className="text-xs text-gray-500">Commission</div><div className="text-emerald-700 font-medium">{money(full.header.totalCommission, full.header.currency)}</div></div>
              <div><div className="text-xs text-gray-500">Payment Method</div><div>{full.header.paymentMethod ? PM_LABEL[full.header.paymentMethod] : '—'}</div></div>
              <div><div className="text-xs text-gray-500">Reference</div><div>{full.header.referenceNo || '—'}</div></div>
              <div><div className="text-xs text-gray-500">Balance</div><div>{money(full.header.balanceAmount, full.header.currency)}</div></div>
            </div>
            {full.header.remark && (
              <div>
                <div className="text-xs text-gray-500">Remark</div>
                <div className="whitespace-pre-wrap">{full.header.remark}</div>
              </div>
            )}
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">Detail</CardTitle></CardHeader>
              <CardContent>
                <ListTable>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Invoice</TableHead>
                      <TableHead className="text-right">Sale</TableHead>
                      <TableHead className="text-right">Commission</TableHead>
                      <TableHead>Plan</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {full.lines.map(l => (
                      <TableRow key={l.id}>
                        <TableCell className="text-xs font-medium">{l.invoiceNo ?? l.invoiceId.slice(0, 8)}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{money(l.saleAmount, lineCur)}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums text-emerald-700">{money(l.commissionAmount, lineCur)}</TableCell>
                        <TableCell className="text-xs text-gray-500">{l.planSnapshot ?? '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </ListTable>
              </CardContent>
            </Card>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------ */
/* Status update dialog — flip Draft/Confirmed/Partial/Paid/    */
/* Cancelled and capture the payment details when relevant.     */
/* ------------------------------------------------------------ */

function StatusUpdateDialog({
  row, onOpenChange, onSaved,
}: {
  row: SettlementHeader | null;
  onOpenChange: (v: boolean) => void;
  onSaved: () => void;
}) {
  const [status, setStatus] = useState<SettlementStatus>('CONFIRMED');
  const [paidAmount, setPaidAmount] = useState<string>('');
  const [paymentDate, setPaymentDate] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | ''>('');
  const [referenceNo, setReferenceNo] = useState('');
  const [remark, setRemark] = useState('');
  const [saving, setSaving] = useState(false);
  const confirm = useConfirm();
  const money = useSettlementMoney();

  useEffect(() => {
    if (row) {
      setStatus(row.status);
      setPaidAmount(row.paidAmount != null ? String(row.paidAmount) : '');
      setPaymentDate(row.paymentDate ?? '');
      setPaymentMethod(row.paymentMethod ?? '');
      setReferenceNo(row.referenceNo ?? '');
      setRemark(row.remark ?? '');
    }
  }, [row]);

  if (!row) return null;

  const needsPaidAmount = status === 'PARTIALLY_PAID';
  // The server clears the payment date when a run goes to Draft,
  // Confirmed or Cancelled (applyStatusEffects "re-arm"), so the field
  // only shows — and is only sent — for a status that keeps it.
  const keepsPaymentDate = status === 'PARTIALLY_PAID' || status === 'PAID';
  const parsedPaid = paidAmount.trim() === '' ? null : Number(paidAmount);
  const paidError = (() => {
    if (!needsPaidAmount) return null;
    if (parsedPaid == null || Number.isNaN(parsedPaid) || parsedPaid <= 0) {
      return 'Enter the amount received so far (must be > 0).';
    }
    if (parsedPaid >= row.totalCommission) {
      return `Partial payment must be less than the total commission (${money(row.totalCommission, row.currency)}). Use Paid for a full settlement.`;
    }
    return null;
  })();

  const submit = async () => {
    if (paidError) { toast.error(paidError); return; }
    if (status === 'CANCELLED' && row.status !== 'CANCELLED') {
      if (!(await confirm({
        title: `Cancel settlement ${row.settlementNo}?`,
        message: "Its invoices are released and become eligible for a new settlement.",
        confirmLabel: 'Cancel settlement',
        cancelLabel: 'Back',
        variant: 'destructive',
      }))) return;
    }
    setSaving(true);
    try {
      await commissionSettlement.updateStatus(row.id, {
        status,
        paidAmount: parsedPaid,
        paymentDate: keepsPaymentDate ? (paymentDate || null) : null,
        paymentMethod: paymentMethod || null,
        referenceNo: referenceNo || null,
        remark: remark || null,
      });
      toast.success('Settlement updated');
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Update failed');
    } finally { setSaving(false); }
  };

  return (
    <Dialog open={!!row} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Update {row.settlementNo}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <div className="text-gray-500">Total Commission</div>
              <div className="font-medium">{money(row.totalCommission, row.currency)}</div>
            </div>
            <div>
              <div className="text-gray-500">Currently</div>
              <div><Badge variant="outline" className={STATUS_META[row.status].cls}>{STATUS_META[row.status].label}</Badge></div>
            </div>
          </div>

          <div className="space-y-1">
            <Label>Status <span className="text-red-500">*</span></Label>
            <Select value={status} onValueChange={v => setStatus(v as SettlementStatus)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.keys(STATUS_META) as SettlementStatus[]).map(k => (
                  <SelectItem key={k} value={k}>{STATUS_META[k].label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {status === 'PAID' && (
              <p className="text-[11px] text-gray-500">
                Marking as Paid sets the amount to the full commission and clears the balance.
              </p>
            )}
            {status === 'CANCELLED' && (
              <p className="text-[11px] text-amber-700">
                Cancelling releases this settlement's invoices — they'll be eligible for a new settlement.
              </p>
            )}
          </div>

          {needsPaidAmount && (
            <div className="space-y-1">
              <Label>Amount received <span className="text-red-500">*</span></Label>
              <NumericInput
                value={paidAmount}
                onChange={setPaidAmount}
                placeholder="e.g. 500.00"
              />
              {paidError && <p className="text-[11px] text-red-600">{paidError}</p>}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            {keepsPaymentDate && (
              <div className="space-y-1">
                <Label>Payment Date</Label>
                <DateInput value={paymentDate || null} onChange={v => setPaymentDate(v ?? '')} className="h-9 text-sm" />
                <p className="text-[11px] text-gray-500">Leave blank for today.</p>
              </div>
            )}
            <div className={`space-y-1 ${keepsPaymentDate ? '' : 'col-span-2'}`}>
              <Label>Payment Method</Label>
              <Select value={paymentMethod} onValueChange={v => setPaymentMethod(v as PaymentMethod)}>
                <SelectTrigger><SelectValue placeholder="—" /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(PM_LABEL) as PaymentMethod[]).map(k => (
                    <SelectItem key={k} value={k}>{PM_LABEL[k]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label>Reference No</Label>
              <Input value={referenceNo} onChange={e => setReferenceNo(e.target.value)} placeholder="TRX-…" maxLength={120} />
            </div>
            <div className="space-y-1">
              <Label>Remark</Label>
              <Input value={remark} onChange={e => setRemark(e.target.value)} maxLength={500} />
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving || !!paidError}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> : null}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
