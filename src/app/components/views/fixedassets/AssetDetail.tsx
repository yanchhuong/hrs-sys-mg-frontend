import { useCallback, useEffect, useState } from 'react';
import { Button } from '../../ui/button';
import { Input } from '../../ui/input';
import { Label } from '../../ui/label';
import { Textarea } from '../../ui/textarea';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '../../ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../ui/tabs';
import {
  ListTable, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '../../ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select';
import { DateInput } from '../../common/DateInput';
import { NumericInput } from '../../common/NumericInput';
import { useConfirm } from '../../../context/ConfirmContext';
import { useAuth } from '../../../context/AuthContext';
import { useDateFormat } from '../../../context/DateFormatContext';
import * as api from '../../../api/fixedAssets';
import * as employeesApi from '../../../api/employees';
import * as departmentsApi from '../../../api/departments';
import { toast } from 'sonner';
import { ArrowRightLeft, Undo2, Plus, Wrench, PackageMinus } from 'lucide-react';

/**
 * v-fixed-assets — one asset, everything about it.
 *
 * The tabs follow the asset's life in the order it happens: what it
 * is, who has had it, what it has cost the books, what has been done
 * to it, and how it ended. Each tab writes through its own endpoint;
 * none of them can type over a computed value.
 */
export function AssetDetail({ assetId, onClose, onChanged }: {
  assetId: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { canUpdate, canDelete } = useAuth();
  const canEdit = canUpdate('fixed_asset');
  const canDispose = canDelete('fixed_asset');
  const confirm = useConfirm();
  const { formatDate } = useDateFormat();

  const [asset, setAsset] = useState<api.Asset | null>(null);
  const [history, setHistory] = useState<api.Assignment[]>([]);
  const [schedule, setSchedule] = useState<api.ScheduleRow[]>([]);
  const [posted, setPosted] = useState<api.Depreciation[]>([]);
  const [maintenance, setMaintenance] = useState<api.Maintenance[]>([]);
  const [disposals, setDisposals] = useState<api.Disposal[]>([]);
  const [loading, setLoading] = useState(true);

  const [employees, setEmployees] = useState<employeesApi.Employee[]>([]);
  const [departments, setDepartments] = useState<departmentsApi.Department[]>([]);

  const [assignOpen, setAssignOpen] = useState(false);
  const [maintOpen, setMaintOpen] = useState(false);
  const [disposeOpen, setDisposeOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [a, h, sched, post, m, d] = await Promise.all([
        api.get(assetId),
        api.assignments(assetId),
        api.schedule(assetId).catch(() => []),
        api.depreciationForAsset(assetId).catch(() => []),
        api.maintenanceFor(assetId),
        api.disposals(assetId),
      ]);
      setAsset(a);
      setHistory(h);
      setSchedule(sched);
      setPosted(post);
      setMaintenance(m);
      setDisposals(d);
    } catch (e) {
      toast.error('Could not load the asset', {
        description: e instanceof Error ? e.message : undefined,
      });
      onClose();
    } finally {
      setLoading(false);
    }
  }, [assetId, onClose]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    void employeesApi.list({ size: 500 }).then(p => setEmployees(p.content)).catch(() => {});
    void departmentsApi.list().then(setDepartments).catch(() => {});
  }, []);

  const money = (v: number) => `$${Number(v || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })}`;

  const refresh = async () => { await load(); onChanged(); };

  const terminal = asset ? asset.status === 'disposed' || asset.status === 'written_off' : false;

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {asset ? `${asset.assetCode} · ${asset.assetName}` : 'Loading…'}
          </DialogTitle>
          <DialogDescription>
            {asset ? (
              <>
                {api.ASSET_STATUS_LABELS[asset.status]}
                {asset.currentEmployeeName ? ` · held by ${asset.currentEmployeeName}` : ''}
                {asset.currentDepartmentName && !asset.currentEmployeeName
                  ? ` · ${asset.currentDepartmentName}` : ''}
              </>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        {loading || !asset ? (
          <div className="py-10 text-center text-sm text-gray-500">Loading…</div>
        ) : (
          <Tabs defaultValue="overview">
            <TabsList>
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="custody">Custody ({history.length})</TabsTrigger>
              <TabsTrigger value="depreciation">Depreciation</TabsTrigger>
              <TabsTrigger value="maintenance">Maintenance ({maintenance.length})</TabsTrigger>
              <TabsTrigger value="disposal">Disposal</TabsTrigger>
            </TabsList>

            {/* ---------------------------- overview --------------------------- */}
            <TabsContent value="overview" className="pt-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-5">
                <Figure label="Acquisition cost" value={money(asset.acquisitionCost)} />
                <Figure label="Depreciated so far" value={money(asset.accumulatedDepreciation)} />
                <Figure label="Net book value" value={money(asset.bookValue)} strong />
                <Figure label="Residual value" value={money(asset.residualValue)} />
              </div>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
                <Row label="Category" value={asset.categoryName ?? '—'} />
                <Row label="Serial number" value={asset.serialNumber ?? '—'} />
                <Row label="Acquired" value={formatDate(asset.acquisitionDate)} />
                <Row label="In service from"
                  value={asset.inServiceDate ? formatDate(asset.inServiceDate) : 'Not yet in service'} />
                <Row label="Useful life"
                  value={asset.usefulLifeMonths ? `${asset.usefulLifeMonths} months` : '—'} />
                <Row label="Method"
                  value={asset.depreciationMethod === 'none' ? 'Does not depreciate' : 'Straight line'} />
                <Row label="Location" value={asset.location ?? '—'} />
                <Row label="Source" value={
                  asset.source === 'purchase' ? 'Purchase bill'
                  : asset.source === 'opening' ? 'Opening balance' : 'Registered by hand'
                } />
              </dl>
              {asset.notes && (
                <p className="mt-4 text-sm text-gray-600 whitespace-pre-wrap">{asset.notes}</p>
              )}

              {canEdit && !terminal && (
                <div className="mt-5 flex flex-wrap gap-2">
                  {asset.status === 'draft' && (
                    <Button size="sm" variant="outline" onClick={async () => {
                      await api.changeStatus(asset.id, 'active');
                      toast.success('Put into service');
                      await refresh();
                    }}>Put into service</Button>
                  )}
                  {asset.status === 'active' && (
                    <Button size="sm" variant="outline" onClick={async () => {
                      await api.changeStatus(asset.id, 'under_maintenance');
                      await refresh();
                    }}>Mark in maintenance</Button>
                  )}
                  {asset.status === 'under_maintenance' && (
                    <Button size="sm" variant="outline" onClick={async () => {
                      await api.changeStatus(asset.id, 'active');
                      await refresh();
                    }}>Back in service</Button>
                  )}
                </div>
              )}
            </TabsContent>

            {/* ---------------------------- custody ---------------------------- */}
            <TabsContent value="custody" className="pt-4">
              {canEdit && !terminal && (
                <div className="flex gap-2 mb-3">
                  <Button size="sm" onClick={() => setAssignOpen(true)}>
                    <ArrowRightLeft className="h-4 w-4 mr-1.5" />
                    {history.some(h => h.open) ? 'Transfer' : 'Assign'}
                  </Button>
                  {history.some(h => h.open) && (
                    <Button size="sm" variant="outline" onClick={async () => {
                      const ok = await confirm({
                        title: 'Take the asset back?',
                        message: 'The current assignment closes today and the asset becomes unassigned.',
                        confirmLabel: 'Return',
                      });
                      if (!ok) return;
                      await api.returnAsset(asset.id, {
                        returnedDate: new Date().toISOString().slice(0, 10),
                      });
                      toast.success('Returned');
                      await refresh();
                    }}>
                      <Undo2 className="h-4 w-4 mr-1.5" />Return
                    </Button>
                  )}
                </div>
              )}
              <ListTable>
                <TableHeader>
                  <TableRow>
                    <TableHead>Held by</TableHead>
                    <TableHead className="w-[120px]">From</TableHead>
                    <TableHead className="w-[120px]">Until</TableHead>
                    <TableHead className="w-[110px]">Out</TableHead>
                    <TableHead className="w-[110px]">Back</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {history.length === 0 ? (
                    <TableRow><TableCell colSpan={5} className="text-center text-sm text-gray-500 py-6">
                      Never assigned to anyone.
                    </TableCell></TableRow>
                  ) : history.map(h => (
                    <TableRow key={h.id}>
                      <TableCell>
                        <div className="text-sm text-gray-900">
                          {h.employeeName ?? h.departmentName ?? h.location ?? '—'}
                        </div>
                        {h.notes && <div className="text-xs text-gray-500">{h.notes}</div>}
                      </TableCell>
                      <TableCell className="text-sm">{formatDate(h.assignedDate)}</TableCell>
                      <TableCell className="text-sm">
                        {h.returnedDate ? formatDate(h.returnedDate)
                          : <span className="text-green-700 font-medium">Current</span>}
                      </TableCell>
                      <TableCell className="text-sm text-gray-600">
                        {h.conditionOnAssignment ? api.CONDITION_LABELS[h.conditionOnAssignment] : '—'}
                      </TableCell>
                      <TableCell className="text-sm text-gray-600">
                        {h.conditionOnReturn ? api.CONDITION_LABELS[h.conditionOnReturn] : '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </ListTable>
            </TabsContent>

            {/* -------------------------- depreciation -------------------------- */}
            <TabsContent value="depreciation" className="pt-4">
              {asset.depreciationMethod === 'none' ? (
                <p className="text-sm text-gray-500 py-6 text-center">
                  This asset is set not to depreciate.
                </p>
              ) : (
                <>
                  <p className="text-xs text-gray-500 mb-3">
                    Planned schedule. Posted periods are marked; posting happens on the
                    Depreciation page, never here.
                  </p>
                  <ListTable>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[110px]">Period</TableHead>
                        <TableHead className="text-right">Opening</TableHead>
                        <TableHead className="text-right">Charge</TableHead>
                        <TableHead className="text-right">Accumulated</TableHead>
                        <TableHead className="text-right">Closing</TableHead>
                        <TableHead className="w-[90px]">State</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {schedule.length === 0 ? (
                        <TableRow><TableCell colSpan={6} className="text-center text-sm text-gray-500 py-6">
                          No schedule — set a useful life and an in-service date.
                        </TableCell></TableRow>
                      ) : schedule.map(r => (
                        <TableRow key={r.period} className={r.posted ? 'bg-green-50/40' : undefined}>
                          <TableCell className="font-mono text-xs">{r.period}</TableCell>
                          <TableCell className="text-right tabular-nums">{money(r.openingBookValue)}</TableCell>
                          <TableCell className="text-right tabular-nums">{money(r.depreciationAmount)}</TableCell>
                          <TableCell className="text-right tabular-nums">{money(r.accumulatedDepreciation)}</TableCell>
                          <TableCell className="text-right tabular-nums">{money(r.closingBookValue)}</TableCell>
                          <TableCell className="text-xs">
                            {r.posted
                              ? <span className="text-green-700 font-medium">Posted</span>
                              : <span className="text-gray-400">Planned</span>}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </ListTable>
                  {posted.some(p => p.status !== 'posted') && (
                    <p className="mt-3 text-xs text-gray-500">
                      {posted.filter(p => p.status === 'reversal').length} reversal(s) on record.
                    </p>
                  )}
                </>
              )}
            </TabsContent>

            {/* --------------------------- maintenance -------------------------- */}
            <TabsContent value="maintenance" className="pt-4">
              {canEdit && !terminal && (
                <Button size="sm" className="mb-3" onClick={() => setMaintOpen(true)}>
                  <Wrench className="h-4 w-4 mr-1.5" />Log maintenance
                </Button>
              )}
              <p className="text-xs text-gray-500 mb-3">
                Cost here is history only — pay the garage through a supplier bill, so the
                money is counted once.
              </p>
              <ListTable>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[120px]">Date</TableHead>
                    <TableHead className="w-[110px]">Type</TableHead>
                    <TableHead>What was done</TableHead>
                    <TableHead className="w-[150px]">Provider</TableHead>
                    <TableHead className="text-right w-[110px]">Cost</TableHead>
                    <TableHead className="w-[110px]">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {maintenance.length === 0 ? (
                    <TableRow><TableCell colSpan={6} className="text-center text-sm text-gray-500 py-6">
                      Nothing logged yet.
                    </TableCell></TableRow>
                  ) : maintenance.map(m => (
                    <TableRow key={m.id}>
                      <TableCell className="text-sm">{formatDate(m.maintenanceDate)}</TableCell>
                      <TableCell className="text-sm">{api.MAINTENANCE_TYPE_LABELS[m.maintenanceType]}</TableCell>
                      <TableCell className="text-sm text-gray-600">{m.description ?? '—'}</TableCell>
                      <TableCell className="text-sm text-gray-600">{m.serviceProvider ?? '—'}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(m.maintenanceCost)}</TableCell>
                      <TableCell className="text-xs capitalize">{m.status.replace('_', ' ')}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </ListTable>
            </TabsContent>

            {/* ----------------------------- disposal --------------------------- */}
            <TabsContent value="disposal" className="pt-4">
              {disposals.filter(d => d.status === 'posted').length === 0 ? (
                <>
                  <p className="text-sm text-gray-500 mb-3">
                    This asset is still on the books.
                  </p>
                  {canDispose && !terminal && (
                    <Button size="sm" variant="destructive" onClick={() => setDisposeOpen(true)}>
                      <PackageMinus className="h-4 w-4 mr-1.5" />Dispose of this asset
                    </Button>
                  )}
                </>
              ) : (
                <ListTable>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[120px]">Date</TableHead>
                      <TableHead className="w-[120px]">Type</TableHead>
                      <TableHead className="text-right">Proceeds</TableHead>
                      <TableHead className="text-right">Book value</TableHead>
                      <TableHead className="text-right">Gain / loss</TableHead>
                      <TableHead className="w-[100px]">State</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {disposals.map(d => (
                      <TableRow key={d.id}>
                        <TableCell className="text-sm">{formatDate(d.disposalDate)}</TableCell>
                        <TableCell className="text-sm">{api.DISPOSAL_TYPE_LABELS[d.disposalType]}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(d.saleAmount)}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(d.bookValueAtDisposal)}</TableCell>
                        <TableCell className={`text-right tabular-nums font-medium ${
                          d.disposalGainLoss >= 0 ? 'text-green-700' : 'text-red-600'}`}>
                          {d.disposalGainLoss >= 0 ? '+' : '−'}{money(Math.abs(d.disposalGainLoss))}
                        </TableCell>
                        <TableCell className="text-xs">
                          {d.status === 'posted' ? 'Posted' : <span className="text-gray-400">Reversed</span>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </ListTable>
              )}
            </TabsContent>
          </Tabs>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>

      {asset && assignOpen && (
        <AssignDialog
          asset={asset}
          transferring={history.some(h => h.open)}
          employees={employees}
          departments={departments}
          onClose={() => setAssignOpen(false)}
          onDone={async () => { setAssignOpen(false); await refresh(); }}
        />
      )}
      {asset && maintOpen && (
        <MaintenanceDialog
          asset={asset}
          onClose={() => setMaintOpen(false)}
          onDone={async () => { setMaintOpen(false); await refresh(); }}
        />
      )}
      {asset && disposeOpen && (
        <DisposeDialog
          asset={asset}
          onClose={() => setDisposeOpen(false)}
          onDone={async () => { setDisposeOpen(false); await refresh(); }}
        />
      )}
    </Dialog>
  );
}

/* ------------------------------ small bits ------------------------------ */

function Figure({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="rounded-lg border border-gray-100 bg-gray-50/60 px-3 py-2">
      <div className="text-[11px] text-gray-500">{label}</div>
      <div className={`tabular-nums ${strong ? 'text-lg font-semibold text-gray-900' : 'text-sm text-gray-700'}`}>
        {value}
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 border-b border-gray-50 py-1.5">
      <dt className="text-gray-500">{label}</dt>
      <dd className="text-gray-900 text-right">{value}</dd>
    </div>
  );
}

/* ------------------------------ assign ---------------------------------- */

function AssignDialog({ asset, transferring, employees, departments, onClose, onDone }: {
  asset: api.Asset;
  transferring: boolean;
  employees: employeesApi.Employee[];
  departments: departmentsApi.Department[];
  onClose: () => void;
  onDone: () => void | Promise<void>;
}) {
  const [employeeId, setEmployeeId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [location, setLocation] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [condition, setCondition] = useState<api.AssetCondition | ''>('');
  const [returnCondition, setReturnCondition] = useState<api.AssetCondition | ''>('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!employeeId && !departmentId && !location.trim()) {
      toast.error('Say who or where it goes to');
      return;
    }
    setBusy(true);
    try {
      await api.assign(asset.id, {
        employeeId: employeeId || null,
        departmentId: departmentId || null,
        location: location.trim() || null,
        assignedDate: date,
        conditionOnAssignment: condition || null,
        conditionOnReturn: transferring ? (returnCondition || null) : null,
        notes: notes.trim() || null,
      });
      toast.success(transferring ? 'Transferred' : 'Assigned');
      await onDone();
    } catch (e) {
      toast.error('Could not save', { description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{transferring ? 'Transfer the asset' : 'Assign the asset'}</DialogTitle>
          <DialogDescription>
            {transferring
              ? 'The current holder’s record closes on this date and a new one opens. Nothing is overwritten.'
              : 'Hand it to a person, a department, or just record where it sits.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs text-gray-600">Employee</Label>
            <Select value={employeeId || '__none'} onValueChange={v => setEmployeeId(v === '__none' ? '' : v)}>
              <SelectTrigger><SelectValue placeholder="Nobody in particular" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none">Nobody in particular</SelectItem>
                {employees.map(e => (
                  <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs text-gray-600">Department</Label>
            <Select value={departmentId || '__none'} onValueChange={v => setDepartmentId(v === '__none' ? '' : v)}>
              <SelectTrigger><SelectValue placeholder="No department" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none">No department</SelectItem>
                {departments.map(d => (
                  <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs text-gray-600">Location</Label>
              <Input value={location} onChange={e => setLocation(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-gray-600">{transferring ? 'Transfer date' : 'Assigned on'}</Label>
              <DateInput value={date} onChange={setDate} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {transferring && (
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">Condition it came back in</Label>
                <ConditionSelect value={returnCondition} onChange={setReturnCondition} />
              </div>
            )}
            <div className="space-y-1.5">
              <Label className="text-xs text-gray-600">Condition going out</Label>
              <ConditionSelect value={condition} onChange={setCondition} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs text-gray-600">Notes</Label>
            <Textarea rows={2} value={notes} onChange={e => setNotes(e.target.value)} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void submit()} disabled={busy}>
            {busy ? 'Saving…' : transferring ? 'Transfer' : 'Assign'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ConditionSelect({ value, onChange }: {
  value: api.AssetCondition | '';
  onChange: (v: api.AssetCondition | '') => void;
}) {
  return (
    <Select value={value || '__none'} onValueChange={v => onChange(v === '__none' ? '' : v as api.AssetCondition)}>
      <SelectTrigger><SelectValue placeholder="Not recorded" /></SelectTrigger>
      <SelectContent>
        <SelectItem value="__none">Not recorded</SelectItem>
        {(Object.keys(api.CONDITION_LABELS) as api.AssetCondition[]).map(c => (
          <SelectItem key={c} value={c}>{api.CONDITION_LABELS[c]}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/* --------------------------- maintenance -------------------------------- */

function MaintenanceDialog({ asset, onClose, onDone }: {
  asset: api.Asset;
  onClose: () => void;
  onDone: () => void | Promise<void>;
}) {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [type, setType] = useState<api.MaintenanceType>('repair');
  const [description, setDescription] = useState('');
  const [provider, setProvider] = useState('');
  const [cost, setCost] = useState('');
  const [nextDate, setNextDate] = useState('');
  const [status, setStatus] = useState<api.MaintenanceStatus>('completed');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      await api.addMaintenance(asset.id, {
        maintenanceDate: date,
        maintenanceType: type,
        description: description.trim() || null,
        serviceProvider: provider.trim() || null,
        maintenanceCost: cost ? Number(cost) : 0,
        nextMaintenanceDate: nextDate || null,
        status,
      });
      toast.success('Maintenance logged');
      await onDone();
    } catch (e) {
      toast.error('Could not save', { description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Log maintenance</DialogTitle>
          <DialogDescription>
            A record of what was done. Pay for it through a supplier bill as usual.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs text-gray-600">Date</Label>
              <DateInput value={date} onChange={setDate} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-gray-600">Type</Label>
              <Select value={type} onValueChange={v => setType(v as api.MaintenanceType)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(api.MAINTENANCE_TYPE_LABELS) as api.MaintenanceType[]).map(t => (
                    <SelectItem key={t} value={t}>{api.MAINTENANCE_TYPE_LABELS[t]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs text-gray-600">What was done</Label>
            <Textarea rows={2} value={description} onChange={e => setDescription(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs text-gray-600">Service provider</Label>
              <Input value={provider} onChange={e => setProvider(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-gray-600">Cost</Label>
              <NumericInput value={cost} decimals={2} onChange={setCost} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs text-gray-600">Next service due</Label>
              <DateInput value={nextDate} onChange={setNextDate} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-gray-600">Status</Label>
              <Select value={status} onValueChange={v => setStatus(v as api.MaintenanceStatus)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="scheduled">Scheduled</SelectItem>
                  <SelectItem value="in_progress">In progress</SelectItem>
                  <SelectItem value="completed">Completed</SelectItem>
                  <SelectItem value="cancelled">Cancelled</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-[11px] text-gray-500">
                In progress parks the asset as “in maintenance”.
              </p>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void submit()} disabled={busy}>{busy ? 'Saving…' : 'Log it'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ----------------------------- disposal --------------------------------- */

function DisposeDialog({ asset, onClose, onDone }: {
  asset: api.Asset;
  onClose: () => void;
  onDone: () => void | Promise<void>;
}) {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [type, setType] = useState<api.DisposalType>('sold');
  const [amount, setAmount] = useState('');
  const [buyer, setBuyer] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const proceeds = Number(amount || 0);
  const gainLoss = proceeds - Number(asset.bookValue || 0);
  const money = (v: number) => `$${Math.abs(v).toLocaleString('en-US', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })}`;

  const submit = async () => {
    setBusy(true);
    try {
      await api.dispose(asset.id, {
        disposalDate: date,
        disposalType: type,
        saleAmount: proceeds,
        buyer: buyer.trim() || null,
        disposalReason: reason.trim() || null,
      });
      toast.success('Asset disposed of');
      await onDone();
    } catch (e) {
      toast.error('Could not dispose', { description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Dispose of {asset.assetName}</DialogTitle>
          <DialogDescription>
            Depreciation stops here and the asset leaves the holdings reports. Its record
            and history stay on the books.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs text-gray-600">Date</Label>
              <DateInput value={date} onChange={setDate} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-gray-600">What happened</Label>
              <Select value={type} onValueChange={v => setType(v as api.DisposalType)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(api.DISPOSAL_TYPE_LABELS) as api.DisposalType[]).map(t => (
                    <SelectItem key={t} value={t}>{api.DISPOSAL_TYPE_LABELS[t]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs text-gray-600">Proceeds</Label>
              <NumericInput value={amount} decimals={2} onChange={setAmount} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-gray-600">Buyer</Label>
              <Input value={buyer} onChange={e => setBuyer(e.target.value)} />
            </div>
          </div>

          {/* The whole point of the screen, shown before they commit. */}
          <div className="rounded-lg border border-gray-100 bg-gray-50/60 px-3 py-2 text-sm">
            <div className="flex justify-between"><span className="text-gray-500">Book value today</span>
              <span className="tabular-nums">{money(asset.bookValue)}</span></div>
            <div className="flex justify-between"><span className="text-gray-500">Proceeds</span>
              <span className="tabular-nums">{money(proceeds)}</span></div>
            <div className="flex justify-between font-medium mt-1 pt-1 border-t border-gray-200">
              <span>{gainLoss >= 0 ? 'Gain on disposal' : 'Loss on disposal'}</span>
              <span className={`tabular-nums ${gainLoss >= 0 ? 'text-green-700' : 'text-red-600'}`}>
                {gainLoss >= 0 ? '+' : '−'}{money(gainLoss)}
              </span>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs text-gray-600">Reason</Label>
            <Textarea rows={2} value={reason} onChange={e => setReason(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="destructive" onClick={() => void submit()} disabled={busy}>
            {busy ? 'Saving…' : 'Dispose'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
