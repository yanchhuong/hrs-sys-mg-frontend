import { useCallback, useEffect, useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import { CheckCircle2, Loader2, RefreshCw, RotateCcw } from 'lucide-react';
import { Card, CardContent, CardHeader } from '../../ui/card';
import { Button } from '../../ui/button';
import { Badge } from '../../ui/badge';
import { ListTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../ui/table';
import { usePagination } from '../../../hooks/usePagination';
import { Pagination } from '../../common/Pagination';
import { TableBodySkeletonRows } from '../../common/LoadingSkeletons';
import { ListEmpty, ListError } from '../../common/ListStates';
import { DropdownSelect } from '../../common/DropdownSelect';
import { useDateFormat } from '../../../context/DateFormatContext';
import { statusBadgeClass } from '../../../utils/statusTones';
import {
  listSupportRequests, reopenSupportRequest, resolveSupportRequest,
  type PlatformSupportRequest, type SupportRequestStatus,
} from '../../../api/platformSupportRequests';

/** A phone number as a tap-to-call link (spaces kept for reading). */
function Phone({ value }: { value: string }) {
  return (
    <a href={`tel:${value.replace(/[^\d+]/g, '')}`} className="block text-[11px] text-sky-700 hover:underline">
      {value}
    </a>
  );
}

const FILTER_SELECT_CLS =
  'h-9 rounded-md border border-input bg-transparent px-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring shrink-0';

/** Told to the menu so its open-count badge follows Mark done / Reopen. */
export const SUPPORT_REQUESTS_CHANGED = 'support-requests-changed';

type StatusFilter = SupportRequestStatus | 'all';
const COLS = 7;

/**
 * v-item-telegram-single-chat — Super Admin → Support Requests: what
 * companies asked support for (first: connecting more Telegram chats for
 * items). Open ones first in view; Mark done when handled, Reopen to undo.
 */
export function SupportRequests() {
  const { formatDateTime } = useDateFormat();
  const [status, setStatus] = useState<StatusFilter>('open');
  const [rows, setRows] = useState<PlatformSupportRequest[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const pager = usePagination(rows, 15);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setRows(await listSupportRequests(status));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load support requests');
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => { void load(); }, [load]);

  const act = async (r: PlatformSupportRequest, done: boolean) => {
    setBusyId(r.id);
    try {
      if (done) await resolveSupportRequest(r.id);
      else await reopenSupportRequest(r.id);
      toast.success(done ? 'Marked done' : 'Reopened');
      window.dispatchEvent(new Event(SUPPORT_REQUESTS_CHANGED));
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to update');
    } finally {
      setBusyId(null);
    }
  };

  const filtered = status !== 'open';

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-end gap-2">
        <Button variant="outline" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="filter-strip">
            <DropdownSelect
              value={status}
              onChange={e => setStatus(e.target.value as StatusFilter)}
              className={FILTER_SELECT_CLS}
              aria-label="Status"
            >
              <option value="open">Status : Open</option>
              <option value="done">Status : Done</option>
              <option value="all">Status : All</option>
            </DropdownSelect>
            {filtered && (
              <Button variant="ghost" size="sm" className="h-9 shrink-0" onClick={() => setStatus('open')}>
                Clear
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="pt-0">
          <ListTable>
            <TableHeader>
              <TableRow>
                <TableHead>Company</TableHead>
                <TableHead>From</TableHead>
                <TableHead className="w-[180px]">Topic</TableHead>
                <TableHead>Message</TableHead>
                <TableHead className="w-[90px]">Status</TableHead>
                <TableHead className="w-[140px]">Sent</TableHead>
                <TableHead className="text-right w-[70px]">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && rows.length === 0 && <TableBodySkeletonRows rows={5} columns={COLS} />}
              {!loading && error && rows.length === 0 && (
                <ListError colSpan={COLS} message={error} onRetry={() => void load()} />
              )}
              {!loading && !error && rows.length === 0 && (
                <ListEmpty colSpan={COLS} noun={status === 'open' ? 'open requests' : 'requests'} filtered={status === 'done'} />
              )}
              {pager.paginatedItems.map(r => {
                const open = r.status === 'open';
                const busy = busyId === r.id;
                return (
                  <TableRow key={r.id} data-support-request={r.id} className="hover:bg-gray-50 align-top">
                    <TableCell>
                      <p className="font-medium text-sm">{r.companyName ?? '—'}</p>
                      {r.companySlug && <p className="text-[11px] text-gray-500">{r.companySlug}</p>}
                      {r.companyPhone && <Phone value={r.companyPhone} />}
                      {r.companyEmail && <p className="text-[11px] text-gray-500">{r.companyEmail}</p>}
                    </TableCell>
                    <TableCell>
                      <p className="text-sm">{r.requesterName ?? '—'}</p>
                      {r.requesterEmail && <p className="text-[11px] text-gray-500">{r.requesterEmail}</p>}
                      {r.requesterPhone && <Phone value={r.requesterPhone} />}
                    </TableCell>
                    <TableCell className="text-sm">{r.topicLabel}</TableCell>
                    <TableCell>
                      <p className="text-sm whitespace-pre-wrap break-words max-w-md">{r.message}</p>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={`${statusBadgeClass(r.status)} text-[10px]`}
                        title={!open && r.resolvedAt
                          ? `Done ${formatDateTime(r.resolvedAt)}${r.resolvedByName ? ` by ${r.resolvedByName}` : ''}`
                          : undefined}>
                        {open ? 'Open' : 'Done'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">
                      <p>{formatDistanceToNow(new Date(r.createdAt), { addSuffix: true })}</p>
                      <p className="text-gray-400">{formatDateTime(r.createdAt)}</p>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="icon"
                        className={`h-7 w-7 ${open ? 'text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50' : ''}`}
                        title={open ? 'Mark done' : 'Reopen'} aria-label={open ? 'Mark done' : 'Reopen'}
                        onClick={() => void act(r, open)} disabled={busy}>
                        {busy
                          ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          : open ? <CheckCircle2 className="h-3.5 w-3.5" /> : <RotateCcw className="h-3.5 w-3.5" />}
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </ListTable>
          <Pagination
            currentPage={pager.currentPage}
            totalPages={pager.totalPages}
            onPageChange={pager.goToPage}
            startIndex={pager.startIndex}
            endIndex={pager.endIndex}
            totalItems={pager.totalItems}
          />
        </CardContent>
      </Card>
    </div>
  );
}
