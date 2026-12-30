import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent } from '../ui/card';
import { Button } from '../ui/button';
import { Label } from '../ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import {
  ListTable, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '../ui/table';
import { StatCard } from '../common/StatCard';
import { FilterSelect } from '../common/FilterSelect';
import { DateInput } from '../common/DateInput';
import { StatCardsSkeleton, TableBodySkeletonRows } from '../common/LoadingSkeletons';
import { ListEmpty, ListError } from '../common/ListStates';
import { useDateFormat } from '../../context/DateFormatContext';
import { exportListToExcel } from '../../utils/excelExport';
import * as api from '../../api/fixedAssets';
import { toast } from 'sonner';
import { PageHeading } from '../common/PageHeading';
import {
  Boxes, Landmark, TrendingDown, Wallet, FileSpreadsheet, RefreshCw,
} from 'lucide-react';

/**
 * Reports → Fixed Assets (v-asset-reports).
 *
 * Lives under Reports, not under Fixed Assets: a report is something
 * you go to the Reports menu to read, and the asset group is for doing
 * the work (register, depreciate). The API already made the same call —
 * all three endpoints are gated on {@code fixed_asset:view}, so this
 * leaf rides the existing module rather than minting its own.
 *
 * Three questions, three tabs:
 *   By category — what the company owns, and what it is still worth.
 *   By holder   — where it physically is, grouped by person, department
 *                 or location. The audit list.
 *   Disposals   — what left, and whether it left at a gain or a loss.
 */

type HolderGroup = 'employee' | 'department' | 'location';

const HOLDER_OPTIONS = [
  { value: 'employee',   label: 'By employee' },
  { value: 'department', label: 'By department' },
  { value: 'location',   label: 'By location' },
];

const HOLDER_NOUN: Record<HolderGroup, string> = {
  employee: 'employee', department: 'department', location: 'location',
};

/** Column header for the holder tab. Sentence case, never the raw key. */
const HOLDER_HEADING: Record<HolderGroup, string> = {
  employee: 'Employee', department: 'Department', location: 'Location',
};

const money = (v: number) =>
  `$${Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function AssetReports() {
  const { formatDate } = useDateFormat();

  /* ------------------------------ by category ----------------------------- */
  const [cats, setCats] = useState<api.CategorySummary[] | null>(null);
  const [catsError, setCatsError] = useState<string | null>(null);
  const [catsLoading, setCatsLoading] = useState(true);

  const loadCats = useCallback(async () => {
    setCatsLoading(true); setCatsError(null);
    try {
      setCats(await api.byCategory());
    } catch (e) {
      setCatsError(e instanceof Error ? e.message : 'Failed to load the category report');
    } finally {
      setCatsLoading(false);
    }
  }, []);

  /* ------------------------------- by holder ------------------------------ */
  const [groupBy, setGroupBy] = useState<HolderGroup>('employee');
  const [holders, setHolders] = useState<api.HolderSummary[] | null>(null);
  const [holdersError, setHoldersError] = useState<string | null>(null);
  const [holdersLoading, setHoldersLoading] = useState(true);

  const loadHolders = useCallback(async () => {
    setHoldersLoading(true); setHoldersError(null);
    try {
      setHolders(await api.byHolder(groupBy));
    } catch (e) {
      setHoldersError(e instanceof Error ? e.message : 'Failed to load the holder report');
    } finally {
      setHoldersLoading(false);
    }
  }, [groupBy]);

  /* ------------------------------- disposals ------------------------------ */
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [disposals, setDisposals] = useState<api.Disposal[] | null>(null);
  const [disposalsError, setDisposalsError] = useState<string | null>(null);
  const [disposalsLoading, setDisposalsLoading] = useState(true);

  const loadDisposals = useCallback(async () => {
    setDisposalsLoading(true); setDisposalsError(null);
    try {
      setDisposals(await api.disposalReport(from || undefined, to || undefined));
    } catch (e) {
      setDisposalsError(e instanceof Error ? e.message : 'Failed to load the disposal report');
    } finally {
      setDisposalsLoading(false);
    }
  }, [from, to]);

  useEffect(() => { void loadCats(); }, [loadCats]);
  useEffect(() => { void loadHolders(); }, [loadHolders]);
  // Disposals load once; the date range is applied on demand so typing a
  // half-finished date does not fire a request per keystroke.
  useEffect(() => { void loadDisposals(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  /* -------------------------------- totals -------------------------------- */
  // The tiles read from the category report because it covers every asset
  // exactly once — a holder report double-counts nothing but omits
  // anything nobody is holding, and disposals cover only what left.
  const totals = useMemo(() => (cats ?? []).reduce((a, c) => ({
    assetCount: a.assetCount + c.assetCount,
    totalCost: a.totalCost + Number(c.totalCost || 0),
    totalAccumulatedDepreciation: a.totalAccumulatedDepreciation + Number(c.totalAccumulatedDepreciation || 0),
    totalBookValue: a.totalBookValue + Number(c.totalBookValue || 0),
  }), { assetCount: 0, totalCost: 0, totalAccumulatedDepreciation: 0, totalBookValue: 0 }), [cats]);

  const holderTotals = useMemo(() => (holders ?? []).reduce((a, h) => ({
    assetCount: a.assetCount + h.assetCount,
    totalCost: a.totalCost + Number(h.totalCost || 0),
    totalBookValue: a.totalBookValue + Number(h.totalBookValue || 0),
  }), { assetCount: 0, totalCost: 0, totalBookValue: 0 }), [holders]);

  const disposalTotals = useMemo(() => (disposals ?? []).reduce((a, d) => ({
    proceeds: a.proceeds + Number(d.saleAmount || 0),
    bookValue: a.bookValue + Number(d.bookValueAtDisposal || 0),
    gainLoss: a.gainLoss + Number(d.disposalGainLoss || 0),
  }), { proceeds: 0, bookValue: 0, gainLoss: 0 }), [disposals]);

  /* -------------------------------- exports ------------------------------- */
  const exportCats = () => {
    if (!cats?.length) { toast.error('Nothing to export yet'); return; }
    exportListToExcel({
      filename: 'Assets-by-category', sheetName: 'By category', rows: cats,
      columns: [
        { header: 'Category',     value: c => c.categoryName ?? 'Uncategorised',             width: 30 },
        { header: 'Assets',       value: c => c.assetCount,                                  width: 10 },
        { header: 'Cost',         value: c => Number(c.totalCost || 0),                      width: 14 },
        { header: 'Depreciation', value: c => Number(c.totalAccumulatedDepreciation || 0),   width: 16 },
        { header: 'Book value',   value: c => Number(c.totalBookValue || 0),                 width: 14 },
      ],
    });
  };

  const exportHolders = () => {
    if (!holders?.length) { toast.error('Nothing to export yet'); return; }
    exportListToExcel({
      filename: `Assets-by-${groupBy}`, sheetName: 'By holder', rows: holders,
      columns: [
        { header: 'Holder',      value: h => h.holderName ?? 'Unassigned',       width: 30 },
        { header: 'Assets',      value: h => h.assetCount,                       width: 10 },
        { header: 'Cost',        value: h => Number(h.totalCost || 0),           width: 14 },
        { header: 'Book value',  value: h => Number(h.totalBookValue || 0),      width: 14 },
        { header: 'Asset codes', value: h => (h.assets ?? []).map(a => a.assetCode).join(', '), width: 50 },
      ],
    });
  };

  const exportDisposals = () => {
    if (!disposals?.length) { toast.error('Nothing to export yet'); return; }
    exportListToExcel({
      filename: 'Asset-disposals', sheetName: 'Disposals', rows: disposals,
      columns: [
        { header: 'Date',        value: d => d.disposalDate,                                   width: 12 },
        { header: 'Code',        value: d => d.assetCode ?? '',                                width: 14 },
        { header: 'Asset',       value: d => d.assetName ?? '',                                width: 30 },
        { header: 'Type',        value: d => api.DISPOSAL_TYPE_LABELS[d.disposalType],         width: 14 },
        { header: 'Proceeds',    value: d => Number(d.saleAmount || 0),                        width: 14 },
        { header: 'Book value',  value: d => Number(d.bookValueAtDisposal || 0),               width: 14 },
        { header: 'Gain / loss', value: d => Number(d.disposalGainLoss || 0),                  width: 14 },
        { header: 'Status',      value: d => (d.status === 'reversed' ? 'Reversed' : 'Posted'), width: 12 },
      ],
    });
  };

  /** Gain is green, loss is red, and the sign is always written out so a
   *  printed page reads the same as the screen. */
  const gainLoss = (v: number) => {
    const n = Number(v || 0);
    if (n === 0) return <span className="text-gray-500">—</span>;
    return (
      <span className={n > 0 ? 'text-green-700' : 'text-red-600'}>
        {n > 0 ? '+' : '−'}{money(Math.abs(n))}
      </span>
    );
  };

  return (
    <div className="space-y-6">
      <div className="page-header-strip">
        <PageHeading
          title="Asset Reports"
          description="What the company owns, who holds it, and what has left." />
      </div>

      {catsLoading && !cats ? (
        <StatCardsSkeleton cards={4} className="stat-strip stat-cols-4" />
      ) : (
        <div className="stat-strip stat-cols-4">
          <StatCard label="Assets" icon={Boxes} tone="purple"
            value={totals.assetCount.toLocaleString('en-US')} />
          <StatCard label="Acquisition cost" icon={Landmark} tone="blue"
            value={money(totals.totalCost)} />
          <StatCard label="Depreciation to date" icon={TrendingDown} tone="amber"
            value={money(totals.totalAccumulatedDepreciation)} />
          <StatCard label="Net book value" icon={Wallet} tone="green"
            value={money(totals.totalBookValue)} />
        </div>
      )}

      <Tabs defaultValue="category" className="space-y-4">
        <TabsList className="grid w-full max-w-xl grid-cols-3">
          <TabsTrigger value="category">By category</TabsTrigger>
          <TabsTrigger value="holder">By holder</TabsTrigger>
          <TabsTrigger value="disposals">Disposals</TabsTrigger>
        </TabsList>

        {/* ------------------------------ by category ------------------------- */}
        <TabsContent value="category" className="space-y-4">
          <Card>
            <CardContent className="py-3">
              <div className="filter-strip">
                <Button variant="outline" size="sm" className="h-9 shrink-0"
                  onClick={() => void loadCats()} disabled={catsLoading}>
                  <RefreshCw className={`h-4 w-4 mr-1.5 ${catsLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </Button>
                <Button variant="outline" size="sm" className="h-9 shrink-0" onClick={exportCats}>
                  <FileSpreadsheet className="h-4 w-4 mr-1.5" /> Export
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-6">
              <ListTable>
                <TableHeader>
                  <TableRow>
                    <TableHead>Category</TableHead>
                    <TableHead className="text-right w-[110px]">Assets</TableHead>
                    <TableHead className="text-right w-[150px]">Cost</TableHead>
                    <TableHead className="text-right w-[170px]">Depreciation</TableHead>
                    <TableHead className="text-right w-[150px]">Book value</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {catsLoading && !cats ? (
                    <TableBodySkeletonRows rows={4} columns={5} />
                  ) : catsError ? (
                    <ListError colSpan={5} message={catsError} onRetry={() => { void loadCats(); }} />
                  ) : (cats ?? []).length === 0 ? (
                    <ListEmpty noun="assets" filtered={false} colSpan={5} />
                  ) : (
                    <>
                      {cats!.map(c => (
                        <TableRow key={c.categoryId}>
                          <TableCell className="font-medium text-gray-900">
                            {c.categoryName ?? 'Uncategorised'}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{c.assetCount}</TableCell>
                          <TableCell className="text-right tabular-nums">{money(c.totalCost)}</TableCell>
                          <TableCell className="text-right tabular-nums text-amber-700">
                            {money(c.totalAccumulatedDepreciation)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums font-medium">
                            {money(c.totalBookValue)}
                          </TableCell>
                        </TableRow>
                      ))}
                      <TableRow className="bg-gray-50 font-semibold">
                        <TableCell>Total</TableCell>
                        <TableCell className="text-right tabular-nums">{totals.assetCount}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(totals.totalCost)}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(totals.totalAccumulatedDepreciation)}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(totals.totalBookValue)}</TableCell>
                      </TableRow>
                    </>
                  )}
                </TableBody>
              </ListTable>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ------------------------------- by holder -------------------------- */}
        <TabsContent value="holder" className="space-y-4">
          <Card>
            <CardContent className="py-3">
              <div className="filter-strip">
                <FilterSelect
                  value={groupBy}
                  onChange={v => setGroupBy(v as HolderGroup)}
                  options={HOLDER_OPTIONS}
                  aria-label="Group assets by"
                />
                <Button variant="outline" size="sm" className="h-9 shrink-0"
                  onClick={() => void loadHolders()} disabled={holdersLoading}>
                  <RefreshCw className={`h-4 w-4 mr-1.5 ${holdersLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </Button>
                <Button variant="outline" size="sm" className="h-9 shrink-0" onClick={exportHolders}>
                  <FileSpreadsheet className="h-4 w-4 mr-1.5" /> Export
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-6">
              <ListTable>
                <TableHeader>
                  <TableRow>
                    <TableHead>{HOLDER_HEADING[groupBy]}</TableHead>
                    <TableHead className="text-right w-[110px]">Assets</TableHead>
                    <TableHead className="text-right w-[150px]">Cost</TableHead>
                    <TableHead className="text-right w-[150px]">Book value</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {holdersLoading && !holders ? (
                    <TableBodySkeletonRows rows={4} columns={4} />
                  ) : holdersError ? (
                    <ListError colSpan={4} message={holdersError} onRetry={() => { void loadHolders(); }} />
                  ) : (holders ?? []).length === 0 ? (
                    <ListEmpty noun={`assets held by any ${HOLDER_NOUN[groupBy]}`} filtered={false} colSpan={4} />
                  ) : (
                    <>
                      {holders!.map((h, i) => (
                        <TableRow key={h.holderId ?? `unassigned-${i}`}>
                          <TableCell>
                            <div className="font-medium text-gray-900">
                              {h.holderName ?? 'Unassigned'}
                            </div>
                            {/* The codes themselves, so a stock-take can be done
                                from this page without opening each asset. */}
                            {(h.assets ?? []).length > 0 && (
                              <div className="text-[11px] text-gray-500 truncate font-mono">
                                {h.assets.map(a => a.assetCode).join(', ')}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{h.assetCount}</TableCell>
                          <TableCell className="text-right tabular-nums">{money(h.totalCost)}</TableCell>
                          <TableCell className="text-right tabular-nums font-medium">
                            {money(h.totalBookValue)}
                          </TableCell>
                        </TableRow>
                      ))}
                      <TableRow className="bg-gray-50 font-semibold">
                        <TableCell>Total</TableCell>
                        <TableCell className="text-right tabular-nums">{holderTotals.assetCount}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(holderTotals.totalCost)}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(holderTotals.totalBookValue)}</TableCell>
                      </TableRow>
                    </>
                  )}
                </TableBody>
              </ListTable>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ------------------------------- disposals -------------------------- */}
        <TabsContent value="disposals" className="space-y-4">
          <Card>
            <CardContent className="py-3">
              <div className="filter-strip">
                <Label className="text-xs text-gray-500 shrink-0">From</Label>
                <div className="shrink-0">
                  <DateInput value={from} onChange={v => setFrom(v ?? '')} max={to || undefined} title="From date" />
                </div>
                <Label className="text-xs text-gray-500 shrink-0">To</Label>
                <div className="shrink-0">
                  <DateInput value={to} onChange={v => setTo(v ?? '')} min={from || undefined} title="To date" />
                </div>
                <Button size="sm" className="h-9 shrink-0"
                  onClick={() => void loadDisposals()} disabled={disposalsLoading}>
                  {disposalsLoading ? 'Loading…' : 'Apply'}
                </Button>
                {(from || to) && (
                  <Button variant="ghost" size="sm" className="h-9 shrink-0"
                    onClick={() => { setFrom(''); setTo(''); }}>
                    Clear
                  </Button>
                )}
                <Button variant="outline" size="sm" className="h-9 shrink-0" onClick={exportDisposals}>
                  <FileSpreadsheet className="h-4 w-4 mr-1.5" /> Export
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-6">
              <ListTable>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[120px]">Date</TableHead>
                    <TableHead className="w-[130px]">Code</TableHead>
                    <TableHead>Asset</TableHead>
                    <TableHead className="w-[120px]">Type</TableHead>
                    <TableHead className="text-right w-[130px]">Proceeds</TableHead>
                    <TableHead className="text-right w-[130px]">Book value</TableHead>
                    <TableHead className="text-right w-[140px]">Gain / loss</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {disposalsLoading && !disposals ? (
                    <TableBodySkeletonRows rows={4} columns={7} />
                  ) : disposalsError ? (
                    <ListError colSpan={7} message={disposalsError} onRetry={() => { void loadDisposals(); }} />
                  ) : (disposals ?? []).length === 0 ? (
                    <ListEmpty noun="disposals" filtered={!!(from || to)} colSpan={7} />
                  ) : (
                    <>
                      {disposals!.map(d => (
                        <TableRow key={d.id} className={d.status === 'reversed' ? 'opacity-60' : undefined}>
                          <TableCell className="text-sm">{formatDate(d.disposalDate)}</TableCell>
                          <TableCell className="font-mono text-xs">{d.assetCode ?? '—'}</TableCell>
                          <TableCell className="text-sm">
                            {d.assetName ?? '—'}
                            {d.status === 'reversed' && (
                              <span className="ml-2 text-[11px] text-gray-500">(reversed)</span>
                            )}
                          </TableCell>
                          <TableCell className="text-sm text-gray-600">
                            {api.DISPOSAL_TYPE_LABELS[d.disposalType]}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{money(d.saleAmount)}</TableCell>
                          <TableCell className="text-right tabular-nums">{money(d.bookValueAtDisposal)}</TableCell>
                          <TableCell className="text-right tabular-nums">{gainLoss(d.disposalGainLoss)}</TableCell>
                        </TableRow>
                      ))}
                      <TableRow className="bg-gray-50 font-semibold">
                        <TableCell colSpan={4}>Total</TableCell>
                        <TableCell className="text-right tabular-nums">{money(disposalTotals.proceeds)}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(disposalTotals.bookValue)}</TableCell>
                        <TableCell className="text-right tabular-nums">{gainLoss(disposalTotals.gainLoss)}</TableCell>
                      </TableRow>
                    </>
                  )}
                </TableBody>
              </ListTable>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
