import { useState } from 'react';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '../ui/dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Badge } from '../ui/badge';
import { Switch } from '../ui/switch';
import { Textarea } from '../ui/textarea';
import { Pencil, Plus, Trash2, Lock } from 'lucide-react';
import { toast } from 'sonner';
import * as devicesApi from '../../api/attendanceDevices';
import { useAuth } from '../../context/AuthContext';
import { useConfirm } from '../../context/ConfirmContext';
import { DropdownSelect } from './DropdownSelect';
import { DRIVER_LABELS, KNOWN_DRIVERS, MODALITIES, modalityMeta } from './deviceModality';

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  types: devicesApi.DeviceType[];
  /** Drivers reported by connected agents, merged with the known ones. */
  drivers: string[];
  onChanged: () => void;
}

type TypeForm = {
  id?: string;
  code: string;
  name: string;
  modality: string;
  driver: string;
  transport: string;
  port: string;
  timeoutMs: string;
  description: string;
  active: boolean;
  /** defaultConfig keys this form doesn't edit, kept as they are. */
  rest: Record<string, unknown>;
};

const EMPTY: TypeForm = {
  code: '', name: '', modality: 'fingerprint', driver: 'zkteco',
  transport: 'auto', port: '4370', timeoutMs: '10000', description: '', active: true, rest: {},
};

const EDITED_KEYS = ['transport', 'port', 'timeoutMs'];

function summary(cfg: Record<string, unknown>): string {
  const parts: string[] = [];
  if (cfg.transport) parts.push(String(cfg.transport).toUpperCase());
  if (cfg.port != null) parts.push(`:${cfg.port}`);
  if (cfg.timeoutMs != null) parts.push(`${Math.round(Number(cfg.timeoutMs) / 1000)}s`);
  return parts.join(' · ') || '—';
}

/**
 * Device types: built-ins (read-only) plus the tenant's own, e.g. a
 * "ZK over UDP" type whose default config every device of that type
 * inherits. The agent reads the merged config at its next heartbeat.
 */
export function DeviceTypesDialog({ open, onOpenChange, types, drivers, onChanged }: Props) {
  const { canCreate, canUpdate, canDelete } = useAuth();
  const confirm = useConfirm();
  const [form, setForm] = useState<TypeForm | null>(null);
  const [saving, setSaving] = useState(false);

  const driverOptions = Array.from(new Set([...KNOWN_DRIVERS, ...drivers]));

  const openEdit = (t: devicesApi.DeviceType) => {
    const cfg = t.defaultConfig ?? {};
    const rest = Object.fromEntries(Object.entries(cfg).filter(([k]) => !EDITED_KEYS.includes(k)));
    setForm({
      id: t.id, code: t.code, name: t.name, modality: t.modality, driver: t.driver,
      transport: cfg.transport != null ? String(cfg.transport) : '',
      port: cfg.port != null ? String(cfg.port) : '',
      timeoutMs: cfg.timeoutMs != null ? String(cfg.timeoutMs) : '',
      description: t.description ?? '', active: t.active, rest,
    });
  };

  const save = async () => {
    if (!form) return;
    if (!form.name.trim()) { toast.error('Name is required'); return; }
    if (!form.id && !/^[a-z0-9][a-z0-9_-]{1,39}$/.test(form.code.trim())) {
      toast.error('Code: 2–40 lowercase letters, digits, - or _');
      return;
    }
    const cfg: Record<string, unknown> = { ...form.rest };
    if (form.transport && form.driver === 'zkteco') cfg.transport = form.transport;
    if (form.port.trim()) cfg.port = Number(form.port);
    if (form.timeoutMs.trim()) cfg.timeoutMs = Number(form.timeoutMs);
    const body: devicesApi.DeviceTypeRequest = {
      name: form.name.trim(),
      modality: form.modality,
      driver: form.driver,
      defaultConfig: cfg,
      description: form.description.trim() || null,
      active: form.active,
    };
    setSaving(true);
    try {
      if (form.id) await devicesApi.updateType(form.id, body);
      else await devicesApi.createType({ ...body, code: form.code.trim() });
      toast.success(form.id ? `Updated "${body.name}"` : `Added "${body.name}"`);
      setForm(null);
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (t: devicesApi.DeviceType) => {
    const ok = await confirm({
      title: `Delete type "${t.name}"?`,
      message: 'Devices can no longer pick it. Nothing else changes.',
      confirmLabel: 'Delete',
      variant: 'destructive',
    });
    if (!ok) return;
    try {
      await devicesApi.removeType(t.id);
      toast.success(`Deleted "${t.name}"`);
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Delete failed');
    }
  };

  return (
    <Dialog open={open} onOpenChange={v => { if (!v) setForm(null); onOpenChange(v); }}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{form ? (form.id ? 'Edit device type' : 'New device type') : 'Device types'}</DialogTitle>
          <DialogDescription>
            {form
              ? 'Devices of this type inherit these connection defaults.'
              : 'Built-in types are read-only. Add your own for a model that needs other defaults.'}
          </DialogDescription>
        </DialogHeader>

        {!form ? (
          <div className="space-y-1.5 max-h-[55vh] overflow-y-auto">
            {types.map(t => {
              const m = modalityMeta(t.modality);
              const I = m.Icon;
              return (
                <div key={t.id} className="flex items-center gap-3 rounded-md border px-3 py-2">
                  <span className={`h-8 w-8 rounded-md flex items-center justify-center ${m.bg}`}>
                    <I className={`h-4 w-4 ${m.tone}`} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-sm font-medium">
                      <span className="truncate">{t.name}</span>
                      <code className="text-[11px] text-gray-500">{t.code}</code>
                      {t.builtIn && (
                        <Badge variant="outline" className="h-5 gap-1 text-[10px] font-normal text-slate-600">
                          <Lock className="h-2.5 w-2.5" /> Built-in
                        </Badge>
                      )}
                      {!t.active && (
                        <Badge className="h-5 border-0 bg-slate-100 text-[10px] font-normal text-slate-600">Inactive</Badge>
                      )}
                    </div>
                    <div className="text-xs text-gray-500 truncate">
                      {t.driver} · {summary(t.defaultConfig ?? {})} · {t.deviceCount} device{t.deviceCount === 1 ? '' : 's'}
                    </div>
                  </div>
                  {!t.builtIn && canUpdate('office') && (
                    <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title="Edit" onClick={() => openEdit(t)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                  )}
                  {!t.builtIn && canDelete('office') && (
                    <Button
                      size="sm" variant="ghost" className="h-7 w-7 p-0 text-red-600 hover:text-red-700"
                      title={t.deviceCount > 0 ? 'In use by devices' : 'Delete'}
                      disabled={t.deviceCount > 0}
                      onClick={() => remove(t)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Name <span className="text-red-500">*</span></Label>
                <Input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="e.g. ZK K40 over UDP" />
              </div>
              <div className="space-y-1.5">
                <Label>Code <span className="text-red-500">*</span></Label>
                <Input
                  value={form.code}
                  disabled={!!form.id}
                  onChange={e => setForm({ ...form, code: e.target.value.toLowerCase() })}
                  placeholder="zk-udp"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Modality</Label>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {MODALITIES.map(m => {
                  const I = m.Icon;
                  const active = form.modality === m.value;
                  return (
                    <button
                      key={m.value}
                      type="button"
                      onClick={() => setForm({ ...form, modality: m.value })}
                      className={`h-14 rounded-md border flex flex-col items-center justify-center gap-1 text-[11px] transition ${
                        active ? `border-blue-600 ${m.bg} ${m.tone} font-medium ring-1 ring-blue-200` : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                      }`}
                    >
                      <I className={`h-4 w-4 ${active ? m.tone : 'text-gray-400'}`} />
                      <span>{m.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="grid grid-cols-4 gap-3">
              <div className="space-y-1.5">
                <Label>Driver</Label>
                <DropdownSelect
                  value={form.driver}
                  onChange={e => setForm({ ...form, driver: e.target.value })}
                  className="w-full h-9 px-3 border rounded-md text-sm bg-white"
                >
                  {driverOptions.map(d => <option key={d} value={d}>{DRIVER_LABELS[d] ?? d}</option>)}
                </DropdownSelect>
              </div>
              <div className={`space-y-1.5 ${form.driver === 'zkteco' ? '' : 'invisible'}`}>
                <Label>Transport</Label>
                <DropdownSelect
                  value={form.transport}
                  onChange={e => setForm({ ...form, transport: e.target.value })}
                  className="w-full h-9 px-3 border rounded-md text-sm bg-white"
                >
                  <option value="">Not set</option>
                  <option value="auto">Auto</option>
                  <option value="tcp">TCP</option>
                  <option value="udp">UDP</option>
                </DropdownSelect>
              </div>
              <div className="space-y-1.5">
                <Label>Port</Label>
                <Input value={form.port} onChange={e => setForm({ ...form, port: e.target.value })} placeholder={form.driver === 'zkteco' ? '4370' : '80'} />
              </div>
              <div className="space-y-1.5">
                <Label>Timeout (ms)</Label>
                <Input value={form.timeoutMs} onChange={e => setForm({ ...form, timeoutMs: e.target.value })} placeholder="10000" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Description</Label>
              <Textarea rows={2} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={form.active} onCheckedChange={v => setForm({ ...form, active: v })} />
              Active
            </label>
          </div>
        )}

        <DialogFooter>
          {form ? (
            <>
              <Button variant="outline" onClick={() => setForm(null)} disabled={saving}>Back</Button>
              <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : (form.id ? 'Save changes' : 'Add type')}</Button>
            </>
          ) : (
            canCreate('office') && (
              <Button onClick={() => setForm(EMPTY)}>
                <Plus className="h-4 w-4 mr-1.5" /> New type
              </Button>
            )
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
