/**
 * v-attendance-start — the day attendance starts counting for an employee,
 * and the dialog HR uses to set it.
 *
 * Rule (server: AttendanceStartService):
 *   • Official date set by HR → exactly that date (it overrides the rest).
 *   • Otherwise → the employee's first check-in.
 *   • Neither → not started; nothing is counted.
 * Days before the start have no absent / late / missing punch.
 *
 * Who may set it: Admin, Manager, or full permission (view, create, update,
 * delete) on Employees. Every change is logged with a reason.
 */
import { useEffect, useState } from 'react';
import { CalendarCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from '../ui/dialog';
import { Button } from '../ui/button';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import { DateInput } from './DateInput';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip';
import { useDateFormat } from '../../context/DateFormatContext';
import * as employeesApi from '../../api/employees';

export interface AttendanceStartInfo {
  apiId?: string;
  name: string;
  officialAttendanceStartDate?: string | null;
  firstCheckInDate?: string | null;
  attendanceStartDate?: string | null;
}

/** "Attendance starts" value for a profile, plus the Set button. */
export function AttendanceStartField({ employee, canSet, onSaved }: {
  employee: AttendanceStartInfo;
  canSet: boolean;
  onSaved: (e: employeesApi.Employee) => void;
}) {
  const { formatDate } = useDateFormat();
  const [open, setOpen] = useState(false);
  const official = employee.officialAttendanceStartDate;
  const first = employee.firstCheckInDate;
  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0">
        {official ? (
          <p>{formatDate(official)} <span className="text-xs text-blue-700 bg-blue-50 rounded px-1.5 py-0.5 ml-1">Official</span></p>
        ) : first ? (
          <p>{formatDate(first)} <span className="text-xs text-gray-500 ml-1">first check-in</span></p>
        ) : (
          <p className="text-gray-400">Not started</p>
        )}
      </div>
      {canSet && employee.apiId && (
        <TooltipProvider delayDuration={120}>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => setOpen(true)}
                aria-label="Set official attendance start date">
                <CalendarCheck className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Set official attendance start date</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
      {open && employee.apiId && (
        <AttendanceStartDialog employee={employee} onClose={() => setOpen(false)}
          onSaved={e => { setOpen(false); onSaved(e); }} />
      )}
    </div>
  );
}

function AttendanceStartDialog({ employee, onClose, onSaved }: {
  employee: AttendanceStartInfo;
  onClose: () => void;
  onSaved: (e: employeesApi.Employee) => void;
}) {
  const { formatDate } = useDateFormat();
  const [date, setDate] = useState<string | null>(employee.officialAttendanceStartDate ?? null);
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [history, setHistory] = useState<employeesApi.AttendanceStartChange[] | null>(null);
  const current = employee.officialAttendanceStartDate ?? null;
  const unchanged = (date ?? null) === current;

  useEffect(() => {
    let off = false;
    employeesApi.attendanceStartHistory(employee.apiId!)
      .then(h => { if (!off) setHistory(h); })
      .catch(() => { if (!off) setHistory([]); });
    return () => { off = true; };
  }, [employee.apiId]);

  const save = async () => {
    try {
      const updated = await employeesApi.setAttendanceStart(employee.apiId!, date, reason.trim());
      toast.success(date
        ? `Attendance for ${employee.name} counts from ${formatDate(date)}`
        : `Official date cleared — attendance counts from the first check-in`);
      onSaved(updated);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Please try again.');
    }
  };

  const fallback = employee.firstCheckInDate
    ? `the first check-in (${formatDate(employee.firstCheckInDate)})`
    : 'the first check-in (none yet)';

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Official attendance start</DialogTitle>
          <DialogDescription>
            {employee.name}: attendance counts from this date. Days before it have no absent, late
            or missing check-in. Without an official date it counts from {fallback}.
          </DialogDescription>
        </DialogHeader>

        {!confirming ? (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Official start date</Label>
              <DateInput value={date} onChange={v => setDate(v ?? null)} className="h-9" />
            </div>
            <div className="space-y-1.5">
              <Label>Reason</Label>
              <Textarea value={reason} onChange={e => setReason(e.target.value)} rows={2} maxLength={500}
                placeholder="e.g. System tested, attendance goes live" />
            </div>
          </div>
        ) : (
          <div className="rounded-md bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900">
            {date
              ? <>Attendance for <b>{employee.name}</b> will count from <b>{formatDate(date)}</b>. Absences and lateness before that date will no longer be counted.</>
              : <>The official date will be removed. Attendance for <b>{employee.name}</b> will count from {fallback}.</>}
          </div>
        )}

        {history && history.length > 0 && (
          <div className="border-t pt-3">
            <p className="text-xs font-medium text-gray-500 mb-1.5">Changes</p>
            <ul className="space-y-1 max-h-32 overflow-y-auto text-xs text-gray-600">
              {history.map(h => (
                <li key={h.id}>
                  {formatDate(h.createdAt)} · {h.changedByName ?? 'Someone'}:{' '}
                  {h.previousStartDate ? formatDate(h.previousStartDate) : 'none'} → {h.newStartDate ? formatDate(h.newStartDate) : 'none'}
                  {h.changeReason ? <span className="text-gray-400"> — {h.changeReason}</span> : null}
                </li>
              ))}
            </ul>
          </div>
        )}

        <DialogFooter>
          {!confirming ? (
            <>
              {current && (
                <Button variant="ghost" onClick={() => { setDate(null); setConfirming(true); }}>Remove official date</Button>
              )}
              <Button variant="outline" onClick={onClose}>Cancel</Button>
              <Button disabled={unchanged || !date} onClick={() => setConfirming(true)}>Review</Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => { setDate(employee.officialAttendanceStartDate ?? null); setConfirming(false); }}>Back</Button>
              <Button onClick={save}>Confirm</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
