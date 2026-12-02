import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Plus, Trash2 } from 'lucide-react';

import * as platformApi from '../../../api/platform';
import { platformHolidays, type Holiday, type HolidayRequest } from '../../../api/platformSettings';
import { useConfirm } from '../../../context/ConfirmContext';
import { useDateFormat } from '../../../context/DateFormatContext';
import { TONE_CLASS } from '../../../utils/statusTones';
import { DateInput } from '../../common/DateInput';
import { TableBodySkeletonRows } from '../../common/LoadingSkeletons';
import { ListEmpty, ListError } from '../../common/ListStates';
import { Card, CardContent } from '../../ui/card';
import { Button, PlainButton } from '../../ui/button';
import { Input } from '../../ui/input';
import { Label } from '../../ui/label';
import { Badge } from '../../ui/badge';
import { Switch } from '../../ui/switch';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '../../ui/select';
import {
  ListTable, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '../../ui/table';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '../../ui/dialog';

/**
 * Super Admin · Holidays — pick a tenant from the top dropdown, manage
 * its public + company holiday list. Year filter defaults to current
 * year so HR doesn't drown in historical entries from long-running
 * tenants.
 */
export function PlatformHolidays() {
  const confirm = useConfirm();
  const { formatDate } = useDateFormat();
  const currentYear = new Date().getFullYear();
  const [tenants, setTenants] = useState<platformApi.PlatformTenant[]>([]);
  const [tenantId, setTenantId] = useState<string>('');
  const [year, setYear] = useState<number>(currentYear);
  const [rows, setRows] = useState<Holiday[]>([]);
  const [loadingTenants, setLoadingTenants] = useState(false);
  const [loadingRows, setLoadingRows] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [rowsError, setRowsError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    (async () => {
      setLoadingTenants(true);
      try {
        const ts = await platformApi.tenants.list({ lite: true });
        setTenants(ts);
        if (ts.length > 0 && !tenantId) setTenantId(ts[0].id);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to load tenants');
      } finally {
        setLoadingTenants(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!tenantId) return;
    let cancelled = false;
    (async () => {
      // Clear the previous tenant/year's rows so the skeleton shows
      // instead of a stale list while the new one loads.
      setRows([]);
      setRowsError(null);
      setLoadingRows(true);
      try {
        const list = await platformHolidays.list(tenantId, year);
        if (!cancelled) setRows(list);
      } catch (err) {
        if (!cancelled) setRowsError(err instanceof Error ? err.message : 'Failed to load holidays');
      } finally {
        if (!cancelled) setLoadingRows(false);
      }
    })();
    return () => { cancelled = true; };
  }, [tenantId, year, reloadTick]);

  const handleDelete = async (row: Holiday) => {
    if (!(await confirm({ title: `Delete "${row.name}" (${formatDate(row.date)})?`, variant: 'destructive', confirmLabel: 'Delete' }))) return;
    const prev = rows;
    setRows(rs => rs.filter(r => r.id !== row.id));
    try {
      await platformHolidays.remove(tenantId, row.id);
    } catch (err) {
      setRows(prev);
      toast.error(err instanceof Error ? err.message : 'Failed to delete holiday');
    }
  };

  const handleTogglePaid = async (row: Holiday, paid: boolean) => {
    const prev = rows;
    setRows(rs => rs.map(r => r.id === row.id ? { ...r, paid } : r));
    try {
      await platformHolidays.update(tenantId, row.id, {
        name: row.name,
        date: row.date,
        type: row.type as 'public' | 'company',
        paid,
        description: row.description ?? undefined,
      });
    } catch (err) {
      setRows(prev);
      toast.error(err instanceof Error ? err.message : 'Failed to toggle paid');
    }
  };

  const handleCreated = (created: Holiday) => {
    setRows(rs => [...rs, created].sort((a, b) => a.date.localeCompare(b.date)));
    setAddOpen(false);
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="p-4">
          <div className="grid grid-cols-1 md:grid-cols-[1fr_120px_auto] gap-3 items-end">
            <div className="space-y-1">
              <Label className="text-xs">Tenant</Label>
              <Select value={tenantId} onValueChange={setTenantId} disabled={loadingTenants || tenants.length === 0}>
                <SelectTrigger>
                  <SelectValue placeholder={loadingTenants ? 'Loading…' : 'Select a tenant'} />
                </SelectTrigger>
                <SelectContent>
                  {tenants.map(t => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name} <span className="text-xs text-gray-500">· {t.slug}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Year</Label>
              <Input
                type="number"
                min={2000}
                max={2100}
                value={year}
                onChange={e => {
                  const n = parseInt(e.target.value, 10);
                  if (Number.isFinite(n)) setYear(n);
                }}
              />
            </div>
            <Button onClick={() => setAddOpen(true)} disabled={!tenantId}>
              <Plus className="h-4 w-4 mr-2" />
              Add Holiday
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0 overflow-hidden">
          <div className="px-4 py-3 border-b bg-gray-50 text-sm font-medium flex items-center justify-between">
            <span>Holidays {year}</span>
            <Badge variant="outline" className="text-[11px]">{rows.length}</Badge>
          </div>
          <ListTable>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Type</TableHead>
                <TableHead className="text-center w-24">Status</TableHead>
                <TableHead>Description</TableHead>
                <TableHead className="w-10"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loadingRows && rows.length === 0 && <TableBodySkeletonRows rows={5} columns={6} />}
              {!loadingRows && rowsError && (
                <ListError message={rowsError} onRetry={() => setReloadTick(t => t + 1)} colSpan={6} />
              )}
              {!loadingRows && !rowsError && rows.length === 0 && (
                <ListEmpty noun={`holidays for ${year}`} colSpan={6} />
              )}
              {rows.map(r => (
                <TableRow key={r.id}>
                  <TableCell className="tabular-nums text-xs">{formatDate(r.date)}</TableCell>
                  <TableCell className="font-medium">{r.name}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className="capitalize text-[11px]">{r.type}</Badge>
                  </TableCell>
                  <TableCell className="text-center">
                    <PlainButton
                      type="button"
                      onClick={() => handleTogglePaid(r, !r.paid)}
                      className={`inline-flex items-center text-[11px] font-medium px-2 py-0.5 rounded border transition ${
                        r.paid ? TONE_CLASS.success : TONE_CLASS.neutral
                      }`}
                      title="Click to toggle"
                    >
                      {r.paid ? 'Paid' : 'Unpaid'}
                    </PlainButton>
                  </TableCell>
                  <TableCell className="text-xs text-gray-500">{r.description ?? '—'}</TableCell>
                  <TableCell>
                    <Button variant="ghost" size="icon" className="h-7 w-7 text-red-600 hover:text-red-700" onClick={() => handleDelete(r)} title="Delete">
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </ListTable>
        </CardContent>
      </Card>

      {tenantId && (
        <AddHolidayDialog
          open={addOpen}
          onOpenChange={setAddOpen}
          onCreated={handleCreated}
          tenantId={tenantId}
          defaultYear={year}
        />
      )}
    </div>
  );
}

function AddHolidayDialog({
  open, onOpenChange, onCreated, tenantId, defaultYear,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (created: Holiday) => void;
  tenantId: string;
  defaultYear: number;
}) {
  const [form, setForm] = useState<HolidayRequest>({
    name: '', date: `${defaultYear}-01-01`, type: 'public', paid: true, description: '',
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm({ name: '', date: `${defaultYear}-01-01`, type: 'public', paid: true, description: '' });
  }, [open, defaultYear]);

  const handleSave = async () => {
    if (!form.name.trim() || !form.date) {
      toast.error('Name and date are required');
      return;
    }
    setSaving(true);
    try {
      const created = await platformHolidays.create(tenantId, {
        ...form,
        name: form.name.trim(),
        description: form.description?.trim() || undefined,
      });
      toast.success(`Added ${created.name}`);
      onCreated(created);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create holiday');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Add Holiday</DialogTitle>
          <DialogDescription>For the currently picked tenant.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label className="text-xs">Name <span className="text-red-500">*</span></Label>
            <Input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="King's Birthday" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Date <span className="text-red-500">*</span></Label>
              <DateInput value={form.date} onChange={v => setForm({ ...form, date: v ?? '' })} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Type</Label>
              <Select value={form.type} onValueChange={(v) => setForm({ ...form, type: v as 'public' | 'company' })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="public">Public</SelectItem>
                  <SelectItem value="company">Company</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Switch id="paid" checked={form.paid ?? true} onCheckedChange={(v) => setForm({ ...form, paid: v })} />
            <Label htmlFor="paid" className="text-xs">Paid holiday</Label>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Description (optional)</Label>
            <Input value={form.description ?? ''} onChange={e => setForm({ ...form, description: e.target.value })} placeholder="Annual public holiday…" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
            Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
