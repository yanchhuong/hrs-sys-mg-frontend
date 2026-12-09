import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Calculator, Loader2, Scale, CheckCircle2 } from 'lucide-react';

import * as fdcApi from '../../api/fdcSeverance';
import { Employee } from '../../types/hrms';
import { payrollMoney } from '../../utils/payrollMoney';
import { useDateFormat } from '../../context/DateFormatContext';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Checkbox } from '../ui/checkbox';
import { NumericInput } from '../common/NumericInput';
import { TableBodySkeletonRows } from '../common/LoadingSkeletons';
import { ListEmpty, ListError } from '../common/ListStates';
import { Label } from '../ui/label';
import {
  ListTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../ui/table';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Reserved for future filtering — kept on the props for API
   *  compatibility with the older single-pick version of the dialog. */
  fdcEmployees?: Employee[];
  onCreated?: () => void;
}

/** The rate actually sent to the API for an input string — undefined
 *  (server default) when blank / non-positive. */
function effectiveRate(input: string): number | undefined {
  const rate = Number(input);
  return Number.isFinite(rate) && rate > 0 ? rate : undefined;
}

/**
 * Compute 5% Severance — bulk preview.
 *
 * <p>Lists every employee on an active FDC contract with their
 * quarter-based severance already computed (startSalary × full-quarters
 * × 3 × rate%). HR sees a green check next to each eligible row and
 * can multi-select which contracts to include in the generated batch.
 * Ineligible rows stay in the list with their reason badge so HR can
 * spot-check why anyone dropped from the actionable cohort.
 */
export function FdcSeveranceDialog({ open, onOpenChange, onCreated }: Props) {
  const { formatDate } = useDateFormat();
  const [ratePercent, setRatePercent] = useState<string>('5');
  const [preview, setPreview] = useState<fdcApi.FdcSeveranceAll | null>(null);
  // v-payroll-primary-currency — every amount in the preview (start
  // salary included) and the batch is in the payroll (primary) currency
  // the server names; an older API without `currency` means dollars.
  const money = (n: number | null | undefined) => payrollMoney(n, preview?.currency || 'USD');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** Rate the current preview was computed with. Generate is blocked
   *  while the input differs from it, so the batch can never be created
   *  at a rate HR typed but never previewed (Recalc). */
  const [appliedRate, setAppliedRate] = useState<number | undefined>(undefined);
  const [creating, setCreating] = useState(false);
  /** Per-row include toggle keyed by contractId. Seeded from eligible rows. */
  const [included, setIncluded] = useState<Set<string>>(new Set());
  // 'all' default — FDC contracts spend most of their first quarter
  // pre-maturity, so the "Eligible" view is often empty. Showing
  // everything keeps HR's first impression of the dialog informative.
  const [statusFilter, setStatusFilter] = useState<'eligible' | 'all'>('all');

  useEffect(() => {
    if (!open) return;
    setRatePercent('5');
    setPreview(null);
    setLoadError(null);
    setIncluded(new Set());
    setStatusFilter('all');
  }, [open]);

  // Auto-pull the full list as soon as the dialog opens so HR doesn't
  // have to click Preview before seeing the cohort.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const rate = effectiveRate(ratePercent);
        const res = await fdcApi.previewAll(rate);
        if (!cancelled) {
          setPreview(res);
          setAppliedRate(rate);
          setIncluded(new Set(res.items.filter(i => i.eligible).map(i => i.contractId)));
        }
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : 'Failed to load FDC employees');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // ratePercent intentionally omitted — rate edits go through Recalc.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleRecalc = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const rate = effectiveRate(ratePercent);
      const res = await fdcApi.previewAll(rate);
      setPreview(res);
      setAppliedRate(rate);
      setIncluded(new Set(res.items.filter(i => i.eligible).map(i => i.contractId)));
    } catch (err) {
      if (preview) toast.error(err instanceof Error ? err.message : 'Failed to reload FDC employees');
      else setLoadError(err instanceof Error ? err.message : 'Failed to load FDC employees');
    } finally {
      setLoading(false);
    }
  };

  const handleCreate = async () => {
    if (rateDirty) {
      toast.error('Rate changed — click Recalc before generating the batch');
      return;
    }
    if (!preview || included.size === 0) {
      toast.error('Pick at least one eligible employee to include in the batch');
      return;
    }
    setCreating(true);
    try {
      // Bulk createBatch wants the (from, to) window covering every
      // included contract's endDate. Picking min(startDate) → max(endDate)
      // guarantees they all land inside the preview's window-scan.
      const included_rows = preview.items.filter(i => included.has(i.contractId));
      const from = included_rows.reduce((m, r) => r.startDate < m ? r.startDate : m, included_rows[0].startDate);
      const to   = included_rows.reduce((m, r) => r.endDate   > m ? r.endDate   : m, included_rows[0].endDate);
      await fdcApi.createBatch({
        from,
        to,
        // The rate the preview was computed with — never an un-recalculated edit.
        ratePercent: appliedRate,
        contractIds: Array.from(included),
      });
      toast.success(`5% Severance batch created for ${included.size} employee${included.size === 1 ? '' : 's'}`);
      onCreated?.();
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create severance payroll');
    } finally {
      setCreating(false);
    }
  };

  const rateDirty = effectiveRate(ratePercent) !== appliedRate;

  const toggleAll = () => {
    if (!preview) return;
    const all = preview.items.filter(i => i.eligible).map(i => i.contractId);
    setIncluded(prev => prev.size === all.length ? new Set() : new Set(all));
  };

  const visibleRows = preview
    ? (statusFilter === 'eligible' ? preview.items.filter(i => i.eligible) : preview.items)
    : [];

  const includedTotal = preview?.items
    .filter(i => included.has(i.contractId))
    .reduce((s, i) => s + (i.severance || 0), 0) ?? 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[95vw] sm:max-w-[1400px] max-h-[90vh] flex flex-col p-0 gap-0 overflow-hidden">
        <DialogHeader className="px-6 pt-4 pb-3 border-b shrink-0">
          <DialogTitle className="flex items-center gap-2 text-base">
            <Scale className="h-5 w-5 text-amber-600" />
            Compute 5% Severance
            <span className="text-xs font-normal text-gray-500 ml-1">— quarter-based payout for active FDC contracts</span>
          </DialogTitle>
        </DialogHeader>

        {/* Controls strip — fixed. */}
        <div className="px-6 py-3 border-b shrink-0 bg-white">
          <div className="grid grid-cols-1 md:grid-cols-[auto_auto_1fr] gap-3 items-end">
            <div className="space-y-1">
              <Label className="text-xs">Rate (%)</Label>
              <div className="flex items-center gap-1.5">
                <NumericInput
                  value={ratePercent}
                  onChange={setRatePercent}
                  decimals={2}
                  maxInt={3}
                  placeholder="5"
                  className="w-24"
                />
                <span className="text-sm text-gray-500">%</span>
              </div>
            </div>
            <Button
              onClick={handleRecalc}
              disabled={loading}
              variant={rateDirty ? 'default' : 'outline'}
              title={rateDirty ? 'Rate changed — recalculate before generating' : undefined}
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Calculator className="h-4 w-4 mr-2" />}
              Recalc
            </Button>
            <p className="text-[11px] text-gray-500 self-end">
              {rateDirty && preview && (
                <span className="block text-amber-700 font-medium">
                  Rate changed from {preview.ratePercent}% — click Recalc to update the amounts.
                </span>
              )}
              One installment per completed <strong>3-month block</strong>, locked to the <strong>salary at contract start</strong>.
            </p>
          </div>
        </div>

        {/* Summary chips — fixed when preview loaded. */}
        {preview && (
          <div className="px-6 py-2 border-b bg-gray-50 shrink-0 flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-3 flex-wrap text-sm">
              <div>
                <span className="font-medium">{preview.rosterSize}</span> on FDC
                <span className="text-gray-400 mx-2">·</span>
                <span className="font-medium text-emerald-700">{preview.eligibleCount}</span> eligible
                <span className="text-gray-400 mx-2">·</span>
                <span className="text-gray-600">Rate {preview.ratePercent}%</span>
              </div>
              <div className="flex items-center gap-1 ml-2">
                <button
                  type="button"
                  onClick={() => setStatusFilter('eligible')}
                  className={`px-2.5 py-1 text-xs rounded-md border transition ${
                    statusFilter === 'eligible'
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-700 font-medium'
                      : 'border-gray-200 text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  Eligible ({preview.eligibleCount})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('all')}
                  className={`px-2.5 py-1 text-xs rounded-md border transition ${
                    statusFilter === 'all'
                      ? 'border-gray-500 bg-gray-100 text-gray-800 font-medium'
                      : 'border-gray-200 text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  All ({preview.items.length})
                </button>
              </div>
            </div>
            <div className="text-sm">
              Included total: <span className="font-semibold text-amber-700 tabular-nums">{money(includedTotal)}</span>
            </div>
          </div>
        )}

        {/* Table — only this scrolls. */}
        <div className="flex-1 min-h-0 overflow-auto">
          {!preview && loading && (
            <ListTable className="list-table-flow">
              <TableBody><TableBodySkeletonRows columns={10} /></TableBody>
            </ListTable>
          )}
          {!preview && !loading && loadError && (
            <ListError message={loadError} onRetry={() => void handleRecalc()} />
          )}
          {preview && (
                  <ListTable className="list-table-flow">
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-10">
                          <Checkbox
                            checked={included.size > 0 && included.size === preview.items.filter(i => i.eligible).length}
                            onCheckedChange={toggleAll}
                            aria-label="Toggle all eligible rows"
                          />
                        </TableHead>
                        <TableHead className="w-12 text-center">Status</TableHead>
                        <TableHead>Employee</TableHead>
                        <TableHead>Contract</TableHead>
                        <TableHead title="First installment matures on startDate + 3 months">Mature Date</TableHead>
                        <TableHead className="text-right">Start Salary</TableHead>
                        <TableHead className="text-center">Months</TableHead>
                        <TableHead className="text-center" title="matured ÷ total quarters">Quarters</TableHead>
                        <TableHead className="text-right">Total Wages</TableHead>
                        <TableHead className="text-right">Severance</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visibleRows.length === 0 && (
                        statusFilter === 'eligible' ? (
                          <TableRow>
                            <TableCell colSpan={10} className="text-center text-sm text-gray-500 py-6">
                              No eligible FDC employees. Switch to All to see why any rows dropped.
                            </TableCell>
                          </TableRow>
                        ) : (
                          <ListEmpty colSpan={10} noun="active FDC contracts" />
                        )
                      )}
                      {visibleRows.map(row => (
                        <TableRow key={row.contractId} className={row.eligible ? '' : 'opacity-60'}>
                          <TableCell>
                            <Checkbox
                              checked={included.has(row.contractId)}
                              disabled={!row.eligible}
                              onCheckedChange={() => {
                                setIncluded(prev => {
                                  const next = new Set(prev);
                                  if (next.has(row.contractId)) next.delete(row.contractId);
                                  else next.add(row.contractId);
                                  return next;
                                });
                              }}
                            />
                          </TableCell>
                          <TableCell className="text-center">
                            {row.eligible ? (
                              <CheckCircle2
                                className="h-5 w-5 text-emerald-600 inline-block"
                                aria-label="Eligible — can be calculated"
                              />
                            ) : (
                              <Badge
                                variant="outline"
                                className="bg-gray-50 text-gray-600 border-gray-200 text-[10px]"
                                title={row.reason ?? ''}
                              >
                                ✕
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell>
                            <div className="text-sm font-medium">{row.name}</div>
                            {row.empNo && <div className="text-[11px] text-gray-500">{row.empNo}</div>}
                          </TableCell>
                          <TableCell className="text-xs">
                            <div>{formatDate(row.startDate)}</div>
                            <div className="text-gray-500">→ {formatDate(row.endDate)}</div>
                            {row.terminationReason && (
                              <div className="mt-1">
                                <Badge
                                  variant="outline"
                                  className={
                                    row.terminationReason.toLowerCase() === 'misconduct'
                                      ? 'text-[10px] bg-red-50 text-red-700 border-red-200'
                                      : 'text-[10px] bg-gray-50 text-gray-600 border-gray-200'
                                  }
                                >
                                  {row.terminationReason}
                                </Badge>
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-xs">
                            {row.matureDate ? (
                              <div className={row.maturedQuarters > 0 ? 'text-emerald-700 font-medium' : 'text-amber-700'}>
                                {formatDate(row.matureDate)}
                                <div className="text-[10px] opacity-80">
                                  {row.maturedQuarters > 0 ? 'matured' : 'pending'}
                                </div>
                              </div>
                            ) : (
                              <span className="text-gray-400">—</span>
                            )}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-sm">{money(row.startSalary)}</TableCell>
                          <TableCell className="text-center text-sm">{row.contractMonths}</TableCell>
                          <TableCell className="text-center text-sm font-medium" title={`${row.maturedQuarters} matured of ${row.fullQuarters} total`}>
                            <span className={row.maturedQuarters > 0 ? 'text-emerald-700' : 'text-gray-400'}>
                              {row.maturedQuarters}
                            </span>
                            <span className="text-gray-400 mx-0.5">/</span>
                            <span>{row.fullQuarters}</span>
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-sm">{money(row.totalWages)}</TableCell>
                          <TableCell className="text-right tabular-nums text-sm font-semibold text-amber-700">{money(row.severance)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </ListTable>
          )}
        </div>

        <DialogFooter className="px-6 py-3 border-t shrink-0">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={creating}>
            Cancel
          </Button>
          <Button
            onClick={handleCreate}
            disabled={!preview || included.size === 0 || creating || loading || rateDirty}
            title={rateDirty ? 'Rate changed — click Recalc first' : undefined}
          >
            {creating ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
            Generate Payroll ({included.size})
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
