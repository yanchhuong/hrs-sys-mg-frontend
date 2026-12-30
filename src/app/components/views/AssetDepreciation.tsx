import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardHeader } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '../ui/dialog';
import {
  ListTable, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '../ui/table';
import { StatCard } from '../common/StatCard';
import { TableBodySkeletonRows } from '../common/LoadingSkeletons';
import { ListError } from '../common/ListStates';
import { useConfirm } from '../../context/ConfirmContext';
import { useAuth } from '../../context/AuthContext';
import { useDateFormat } from '../../context/DateFormatContext';
import * as api from '../../api/fixedAssets';
import { toast } from 'sonner';
import { PageHeading } from '../common/PageHeading';
import { Play, Undo2, TrendingDown, CheckCircle2, SkipForward } from 'lucide-react';

/**
 * Fixed Assets → Depreciation (v-fixed-assets, §6).
 *
 * One screen, one job: close a month. Pick the period, run it, and see
 * what was charged and what was passed over.
 *
 * Running the same period twice is safe and deliberately boring — the
 * assets already posted come back as skips with a reason, not as a
 * second charge. That is enforced in the database, not here, so two
 * people clicking at once cannot both get through.
 *
 * A posted row is never edited or deleted. A mistake is undone with a
 * reversal, which leaves both the charge and its undoing on the books
 * where an auditor can see them.
 */

/** Default to last month: you close a month once it is over. */
function lastMonth(): string {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function AssetDepreciation() {
  const { canCreate, canUpdate } = useAuth();
  const canRun = canCreate('asset_depreciation');
  const canReverse = canUpdate('asset_depreciation');
  const confirm = useConfirm();
  const { formatDate } = useDateFormat();

  const [period, setPeriod] = useState(lastMonth());
  const [rows, setRows] = useState<api.Depreciation[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<api.RunResult | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setRows(await api.depreciationForPeriod(period));
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Failed to load the period');
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) void load();
  }, [load, period]);

  const money = (v: number) => `$${Number(v || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })}`;

  const periodTotal = rows.reduce((s, r) => s + Number(r.depreciationAmount || 0), 0);

  const run = async () => {
    const ok = await confirm({
      title: `Post depreciation for ${period}?`,
      message: 'Every asset in service is charged its month. Assets already posted for '
        + 'this period are skipped, so running it again is safe.',
      confirmLabel: 'Post the period',
    });
    if (!ok) return;
    setRunning(true);
    try {
      const res = await api.runDepreciation(period);
      setResult(res);
      await load();
      if (res.posted > 0) {
        toast.success(`Posted ${res.posted} asset${res.posted === 1 ? '' : 's'}`, {
          description: `${money(res.totalAmount)} charged for ${period}.`,
        });
      } else {
        toast.info('Nothing to post', { description: `All ${res.skipped} were skipped.` });
      }
    } catch (e) {
      toast.error('Could not post', { description: e instanceof Error ? e.message : undefined });
    } finally {
      setRunning(false);
    }
  };

  const reverse = async (d: api.Depreciation) => {
    const ok = await confirm({
      title: `Reverse ${d.assetCode} for ${d.period}?`,
      message: 'The charge stays on the books, marked reversed, and a reversal entry '
        + 'is posted against it. The asset gets its book value back.',
      confirmLabel: 'Reverse',
      variant: 'destructive',
    });
    if (!ok) return;
    try {
      await api.reverseDepreciation(d.id);
      toast.success('Reversed');
      await load();
    } catch (e) {
      toast.error('Could not reverse', { description: e instanceof Error ? e.message : undefined });
    }
  };

  return (
    <div className="p-4 sm:p-6">
      <div className="flex items-center justify-between gap-3 mb-4">
        <PageHeading size="sm"
          title="Depreciation"
          description="Close a month: charge each asset in service its share of what it cost." />
      </div>

      <Card className="mb-4">
        <CardHeader className="block space-y-0">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs text-gray-600">Accounting period</Label>
              <Input
                type="month"
                className="h-9 w-44"
                value={period}
                onChange={e => setPeriod(e.target.value)}
              />
            </div>
            {canRun && (
              <Button onClick={() => void run()} disabled={running}>
                <Play className="h-4 w-4 mr-1.5" />
                {running ? 'Posting…' : `Post ${period}`}
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent>
          <div className="stat-strip stat-cols-3 mb-4">
            <StatCard label="Entries this period" icon={CheckCircle2} tone="green"
              value={rows.length.toLocaleString('en-US')} />
            <StatCard label="Charged this period" icon={TrendingDown} tone="amber"
              value={money(periodTotal)} />
            <StatCard label="Skipped on last run" icon={SkipForward} tone="purple"
              value={result ? String(result.skipped) : '—'} />
          </div>

          <ListTable>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[110px]">Code</TableHead>
                <TableHead>Asset</TableHead>
                <TableHead className="w-[110px]">Date</TableHead>
                <TableHead className="text-right">Opening</TableHead>
                <TableHead className="text-right">Charge</TableHead>
                <TableHead className="text-right">Closing</TableHead>
                <TableHead className="w-[100px]">State</TableHead>
                <TableHead className="text-right w-[100px]">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableBodySkeletonRows rows={4} columns={8} />
              ) : loadError ? (
                <ListError colSpan={8} message={loadError} onRetry={() => { void load(); }} />
              ) : rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center text-sm text-gray-500 py-8">
                    Nothing posted for {period} yet.
                  </TableCell>
                </TableRow>
              ) : rows.map(d => (
                <TableRow key={d.id} className={d.status === 'reversal' ? 'bg-red-50/40' : undefined}>
                  <TableCell className="font-mono text-xs">{d.assetCode ?? '—'}</TableCell>
                  <TableCell className="text-sm">{d.assetName ?? '—'}</TableCell>
                  <TableCell className="text-sm">{formatDate(d.depreciationDate)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(d.openingBookValue)}</TableCell>
                  <TableCell className={`text-right tabular-nums font-medium ${
                    d.depreciationAmount < 0 ? 'text-red-600' : ''}`}>
                    {money(d.depreciationAmount)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{money(d.closingBookValue)}</TableCell>
                  <TableCell className="text-xs">
                    {d.status === 'posted' ? <span className="text-green-700 font-medium">Posted</span>
                      : d.status === 'reversal' ? <span className="text-red-600">Reversal</span>
                      : <span className="text-gray-400">Reversed</span>}
                  </TableCell>
                  <TableCell className="text-right">
                    {canReverse && d.status === 'posted' && (
                      <Button variant="ghost" size="icon" className="h-8 w-8"
                        aria-label={`Reverse ${d.assetCode} ${d.period}`}
                        onClick={() => void reverse(d)}>
                        <Undo2 className="h-4 w-4 text-gray-500" />
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </ListTable>
        </CardContent>
      </Card>

      {/* What the run skipped, and why — shown because a skip is usually
          the answer to "why is this asset not on the list". */}
      <Dialog open={!!result?.skips?.length} onOpenChange={o => { if (!o) setResult(null); }}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{result?.period} — {result?.posted} posted, {result?.skipped} skipped</DialogTitle>
            <DialogDescription>
              A skip is not a failure. These assets were passed over for the reason shown.
            </DialogDescription>
          </DialogHeader>
          <ListTable>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[110px]">Code</TableHead>
                <TableHead>Asset</TableHead>
                <TableHead>Why</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(result?.skips ?? []).map(s => (
                <TableRow key={s.assetId}>
                  <TableCell className="font-mono text-xs">{s.assetCode}</TableCell>
                  <TableCell className="text-sm">{s.assetName}</TableCell>
                  <TableCell className="text-sm text-gray-600">{s.reason}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </ListTable>
          <DialogFooter>
            <Button onClick={() => setResult(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
