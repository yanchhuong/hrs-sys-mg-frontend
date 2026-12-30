import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader } from '../ui/card';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Input } from '../ui/input';
import {
  ListTable, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '../ui/table';
import { StatCard } from '../common/StatCard';
import { FilterSelect } from '../common/FilterSelect';
import { FilterStrip } from '../common/FilterStrip';
import { StatCardsSkeleton, TableBodySkeletonRows } from '../common/LoadingSkeletons';
import { ListEmpty, ListError } from '../common/ListStates';
import { PageHeading } from '../common/PageHeading';
import { Pagination } from '../common/Pagination';
import { usePagination } from '../../hooks/usePagination';
import { useDateFormat } from '../../context/DateFormatContext';
import { exportListToExcel } from '../../utils/excelExport';
import { compactCurrencyAmount } from '../../utils/compactMoney';
import * as api from '../../api/efiling';
import { toast } from 'sonner';
import {
  FileSpreadsheet, RefreshCw, FileCheck2, AlertTriangle, Landmark, Files, Download, Search, X,
} from 'lucide-react';

/**
 * E-Filing → Filing history (v-efiling-journals).
 *
 * One row per live declaration, newest period first. "Live" is the
 * point: an amended period shows its current version, because that is
 * what was last declared. The superseded versions are not deleted —
 * they are on the journal screen for that period, which is where
 * someone asking "what did we file in June, before the amendment?"
 * is already looking.
 */

const CATEGORY_FILTERS = [
  { value: 'all',              label: 'All journals' },
  { value: 'sales_journal',    label: 'Sales journal' },
  { value: 'purchase_journal', label: 'Purchase journal' },
];

const STATUS_FILTERS = [
  { value: 'all',       label: 'Any status' },
  { value: 'generated', label: 'Generated' },
  { value: 'filed',     label: 'Filed' },
];

const STATUS_TONE: Record<string, string> = {
  draft:     'bg-slate-100 text-slate-700',
  generated: 'bg-amber-100 text-amber-800',
  filed:     'bg-green-100 text-green-800',
  amended:   'bg-slate-100 text-slate-600',
};

const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft', generated: 'Generated', filed: 'Filed', amended: 'Amended',
};

/** Exact whole riel for a table cell; shortened on the tiles, where a
 *  month of riel would otherwise run to eight digits and wrap. */
const khr = (v: number | null | undefined) => {
  const n = Number(v || 0);
  const body = `៛ ${Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  return n < 0 ? `− ${body}` : body;
};
const khrShort = (v: number | null | undefined) => compactCurrencyAmount(Number(v || 0), 'KHR');

const categoryLabel = (c: string) =>
  api.CATEGORY_LABELS[c as api.JournalCategory] ?? c.replace(/_/g, ' ');

export function EFilingHistory() {
  const { formatDate } = useDateFormat();

  const [all, setAll] = useState<api.Declaration[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [status, setStatus] = useState('all');

  /** Re-fetches the official workbook for one declaration. The file is
   *  rebuilt from that version's stored rows, so an amended period
   *  still downloads exactly what each version declared. */
  const downloadGdtFile = async (d: api.Declaration) => {
    setDownloadingId(d.id);
    try {
      await api.downloadExcel(d);
      toast.success('GDT file downloaded');
    } catch (e: any) {
      toast.error(e?.message ?? 'Could not build the GDT file');
    } finally {
      setDownloadingId(null);
    }
  };

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      setAll(await api.list());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load the filing history');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const filtered = useMemo(() => {
    let rows = all ?? [];
    if (category !== 'all') rows = rows.filter(d => d.category === category);
    if (status !== 'all') rows = rows.filter(d => d.status === status);
    const q = search.trim().toLowerCase();
    if (q) {
      // A month, a GDT reference, or the person who generated it — the
      // three things someone actually has when they come looking.
      rows = rows.filter(d => [
        d.period, d.gdtReferenceNo, d.generatedByName, d.filedByName,
        categoryLabel(d.category), STATUS_LABEL[d.status] ?? d.status,
      ].some(v => (v ?? '').toLowerCase().includes(q)));
    }
    return rows;
  }, [all, category, status, search]);

  const pagination = usePagination(filtered, 25);
  // A narrowed list must not leave the reader stranded on a page that
  // no longer exists.
  useEffect(() => { pagination.goToPage(1); /* eslint-disable-next-line */ }, [category, status, search]);

  /** Tiles describe everything loaded, not the current filter: the
   *  question they answer is "where do we stand", and a filter the
   *  reader set a second ago should not change the answer. */
  const totals = useMemo(() => {
    const rows = all ?? [];
    return {
      count: rows.length,
      filed: rows.filter(d => d.status === 'filed').length,
      blocked: rows.filter(d => (d.errorCount ?? 0) > 0).length,
      tax: rows.reduce((s, d) => s + Number(d.taxTotal ?? 0), 0),
    };
  }, [all]);

  const exportHistory = () => {
    if (!filtered.length) { toast.error('Nothing to export yet'); return; }
    exportListToExcel({
      filename: 'E-filing-history', sheetName: 'Filing history', rows: filtered,
      columns: [
        { header: 'Period',       value: d => d.period,                             width: 12 },
        { header: 'Journal',      value: d => categoryLabel(d.category),            width: 20 },
        { header: 'Version',      value: d => d.version,                            width: 10 },
        { header: 'Status',       value: d => STATUS_LABEL[d.status] ?? d.status,   width: 14 },
        { header: 'Documents',    value: d => d.sourceCount ?? 0,                   width: 12 },
        { header: 'In the file',  value: d => d.includedCount ?? 0,                 width: 12 },
        { header: 'Left out',     value: d => d.excludedCount ?? 0,                 width: 12 },
        { header: 'Needs attention', value: d => d.errorCount ?? 0,                 width: 16 },
        { header: 'Taxable (KHR)', value: d => Number(d.taxableTotal ?? 0),         width: 18 },
        { header: 'VAT (KHR)',    value: d => Number(d.taxTotal ?? 0),              width: 16 },
        { header: 'Rate (៛/$)',   value: d => (d.exchangeRate == null ? '' : Number(d.exchangeRate)), width: 12 },
        { header: 'Generated',    value: d => d.generatedAt ?? '',                  width: 22 },
        { header: 'Created by',   value: d => d.generatedByName ?? '',              width: 22 },
        { header: 'Filed',        value: d => d.filedAt ?? '',                      width: 22 },
        { header: 'Filed by',     value: d => d.filedByName ?? '',                  width: 22 },
      ],
    });
  };

  return (
    <div className="space-y-6">
      <div className="page-header-strip">
        <PageHeading
          title="Filing History"
          description="Every journal this company has generated, and which ones have actually been filed." />
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="h-9"
            onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button variant="outline" size="sm" className="h-9" onClick={exportHistory}>
            <FileSpreadsheet className="h-4 w-4 mr-1.5" /> Export
          </Button>
        </div>
      </div>

      {loading && !all ? (
        <StatCardsSkeleton cards={4} className="stat-strip stat-cols-4" />
      ) : (
        <div className="stat-strip stat-cols-4">
          <StatCard label="Journals" icon={Files} tone="purple"
            value={totals.count.toLocaleString('en-US')} />
          <StatCard label="Filed" icon={FileCheck2} tone="green"
            value={totals.filed.toLocaleString('en-US')}
            hint={`${totals.count - totals.filed} not yet filed`} />
          <StatCard label="Blocked" icon={AlertTriangle}
            tone={totals.blocked > 0 ? 'red' : 'green'}
            value={totals.blocked.toLocaleString('en-US')}
            hint={totals.blocked > 0 ? 'Rows need attention' : 'Nothing blocked'} />
          <StatCard label="VAT across all periods" icon={Landmark} tone="blue"
            value={khrShort(totals.tax)} />
        </div>
      )}

      <Card>
        {/* Same card as Items and the two journals: filters in the
            header on one scrolling row, search right, ghost Clear. */}
        <CardHeader className="block space-y-0">
          <FilterStrip>
            <FilterSelect value={category} onChange={setCategory}
              options={CATEGORY_FILTERS} aria-label="Journal filter" />
            <FilterSelect value={status} onChange={setStatus}
              options={STATUS_FILTERS} aria-label="Status filter" />
            {(category !== 'all' || status !== 'all' || !!search) && (
              <Button size="sm" variant="ghost" className="h-9 shrink-0"
                onClick={() => { setCategory('all'); setStatus('all'); setSearch(''); }}>
                Clear
              </Button>
            )}
            <div className="relative ml-auto shrink-0">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
              <Input id="efiling-history-search" className="h-9 w-64 pl-8 pr-8"
                placeholder="Period, reference, who generated it…"
                value={search} onChange={e => setSearch(e.target.value)} />
              {search && (
                <button type="button" aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  onClick={() => setSearch('')}>
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </FilterStrip>
        </CardHeader>
        <CardContent className="pt-0">
          <ListTable>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[110px]">Period</TableHead>
                <TableHead className="w-[180px]">Journal</TableHead>
                <TableHead className="w-[150px]">Status</TableHead>
                <TableHead className="w-[220px]">Reconciliation</TableHead>
                <TableHead className="text-right w-[160px]">Taxable</TableHead>
                <TableHead className="text-right w-[150px]">VAT</TableHead>
                <TableHead className="w-[170px]">Created by</TableHead>
                <TableHead className="w-[160px]">Filed</TableHead>
                <TableHead className="w-[90px] text-right">GDT file</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableBodySkeletonRows rows={6} columns={9} />
              ) : error ? (
                <ListError message={error} onRetry={() => void load()} colSpan={9} />
              ) : filtered.length === 0 ? (
                <ListEmpty noun="journals" filtered={category !== 'all' || status !== 'all' || search.trim() !== ''} colSpan={9}>
                  {category === 'all' && status === 'all' && !search.trim() && (
                    <p className="text-sm text-gray-500 mt-1">
                      Open the Sales or Purchase journal, pick a month and generate it.
                    </p>
                  )}
                </ListEmpty>
              ) : pagination.paginatedItems.map(d => (
                <TableRow key={d.id}>
                  <TableCell className="text-sm font-mono">{d.period}</TableCell>
                  <TableCell className="text-sm">{categoryLabel(d.category)}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      <Badge className={STATUS_TONE[d.status] ?? 'bg-slate-100 text-slate-700'}>
                        {STATUS_LABEL[d.status] ?? d.status}
                      </Badge>
                      {d.version > 1 && (
                        <Badge variant="outline" className="font-mono">v{d.version}</Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-sm text-gray-600">
                    {d.includedCount ?? 0} of {d.sourceCount ?? 0} in the file
                    {(d.errorCount ?? 0) > 0 && (
                      <div className="flex items-center gap-1 text-[11px] text-amber-700 leading-tight mt-0.5">
                        <AlertTriangle className="h-3 w-3 shrink-0" />
                        {d.errorCount} missing a required column
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-right text-sm">{khr(d.taxableTotal)}</TableCell>
                  <TableCell className="text-right text-sm font-medium">{khr(d.taxTotal)}</TableCell>
                  {/* Who pressed Generate, and when. A tax return has to
                      be answerable for, so the name travels with it. */}
                  <TableCell className="text-sm">
                    <div className="truncate" title={d.generatedByName ?? ''}>
                      {d.generatedByName ?? <span className="text-gray-400">—</span>}
                    </div>
                    {d.generatedAt && (
                      <div className="text-[11px] text-gray-500 leading-tight">
                        {formatDate(d.generatedAt)}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-sm text-gray-600">
                    {d.filedAt ? formatDate(d.filedAt) : '—'}
                    {d.filedByName && (
                      <div className="text-[11px] text-gray-500 leading-tight truncate"
                        title={d.filedByName}>
                        by {d.filedByName}
                      </div>
                    )}
                  </TableCell>
                  {/* The one action a history row has: fetch the file
                      that was (or would be) uploaded to GDT. A journal
                      with nothing in it has no file worth fetching, so
                      the icon is absent rather than offering a download
                      that turns out to be an empty sheet. */}
                  <TableCell className="text-right">
                    {(d.includedCount ?? 0) > 0 && (
                      <Button
                        variant="ghost" size="icon"
                        className="h-8 w-8 text-gray-500 hover:text-blue-600"
                        title={`Download the GDT file for ${d.period}`}
                        aria-label={`Download the GDT file for ${d.period}`}
                        disabled={downloadingId === d.id}
                        onClick={() => void downloadGdtFile(d)}>
                        <Download className={`h-4 w-4 ${downloadingId === d.id ? 'animate-pulse' : ''}`} />
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </ListTable>
          {pagination.totalPages > 1 && (
            <Pagination
              currentPage={pagination.currentPage}
              totalPages={pagination.totalPages}
              onPageChange={pagination.goToPage}
              startIndex={(pagination.currentPage - 1) * 25}
              endIndex={Math.min(pagination.currentPage * 25, filtered.length)}
              totalItems={filtered.length}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default EFilingHistory;
