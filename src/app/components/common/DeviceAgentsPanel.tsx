import { useState } from 'react';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '../ui/dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Switch } from '../ui/switch';
import { Check, Copy, Download, KeyRound, Monitor, Pencil, Plus, RotateCcw, Router, Trash2 } from 'lucide-react';
import { format, formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import * as devicesApi from '../../api/attendanceDevices';
import { API_BASE } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useConfirm } from '../../context/ConfirmContext';

interface Props {
  agents: devicesApi.DeviceAgent[];
  onChanged: () => void;
}

function ago(iso?: string | null): string {
  return iso ? formatDistanceToNow(new Date(iso), { addSuffix: true }) : 'never';
}

/** Online green, disabled amber, offline slate (shared status palette). */
function dot(a: devicesApi.DeviceAgent) {
  if (a.gateway && !a.installId) return { cls: 'bg-amber-500', label: 'Waiting for setup' };
  if (!a.enabled) return { cls: 'bg-amber-500', label: 'Paused' };
  return a.online ? { cls: 'bg-green-500', label: 'Online' } : { cls: 'bg-slate-400', label: 'Offline' };
}

/** What a finished sync command reports, in one line. */
export function syncSummary(result: Record<string, unknown> | null | undefined): string {
  if (!result) return 'done';
  const n = (k: string) => Number(result[k] ?? 0);
  const parts = [`${n('newPunches')} new scan${n('newPunches') === 1 ? '' : 's'}`];
  if (n('sentDays') > 0) parts.push(`${n('sentDays')} day${n('sentDays') === 1 ? '' : 's'} sent`);
  if (n('inserted') + n('updated') > 0) parts.push(`${n('inserted')} added, ${n('updated')} updated`);
  return parts.join(' · ');
}

/**
 * The HRMS Device Agents (Windows service on an office PC) that poll the
 * terminals for this tenant. Each heartbeats every ~10 s; commands from
 * here reach it on its next heartbeat.
 */
export function DeviceAgentsPanel({ agents, onChanged }: Props) {
  const { canCreate, canUpdate, canDelete } = useAuth();
  const confirm = useConfirm();
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<devicesApi.DeviceAgent | null>(null);
  const [naming, setNaming] = useState(false);
  const [shownKey, setShownKey] = useState<devicesApi.GatewayKey | null>(null);

  const newKey = async (a: devicesApi.DeviceAgent) => {
    const ok = await confirm({
      title: `New key for "${a.name}"?`,
      message: a.installId
        ? 'The current key stops working at once: the gateway PC stops syncing until it is set up with the new key. Its devices stay.'
        : 'The key made before stops working.',
      confirmLabel: 'New key',
      variant: 'destructive',
    });
    if (!ok) return;
    try {
      setShownKey(await devicesApi.newGatewayKey(a.id));
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not make a new key');
    }
  };

  const mark = (id: string, on: boolean) => setBusy(prev => {
    const next = new Set(prev);
    if (on) next.add(id); else next.delete(id);
    return next;
  });

  const syncNow = async (a: devicesApi.DeviceAgent) => {
    mark(a.id, true);
    try {
      const cmd = await devicesApi.runCommand({ type: 'sync_now', agentId: a.id }, 180_000);
      if (cmd.status === 'done') toast.success(`${a.name}: ${syncSummary(cmd.result)}`);
      else if (cmd.status === 'failed') toast.error(`${a.name}: ${cmd.message ?? 'sync failed'}`);
      else if (cmd.status === 'expired') toast.error(`${a.name} did not pick up the request`);
      else toast.info(`${a.name} is still syncing`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Sync failed');
    } finally {
      mark(a.id, false);
      onChanged();
    }
  };

  const remove = async (a: devicesApi.DeviceAgent) => {
    const ok = await confirm({
      title: `Remove ${a.gateway ? 'gateway' : 'agent'} "${a.name}"?`,
      message: a.gateway
        ? 'Its key stops working. The devices added on it stay here, but their passwords were kept on that PC: type them again under Edit before they are read. Scans already imported stay.'
        : a.online
          ? 'It is still running and will register again at its next heartbeat. Uninstall it on the PC first to remove it for good.'
          : 'Devices pinned to it go back to "any agent". Scans already imported stay.',
      confirmLabel: 'Remove',
      variant: 'destructive',
    });
    if (!ok) return;
    try {
      await devicesApi.removeAgent(a.id);
      toast.success(`Removed "${a.name}"`);
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Remove failed');
    }
  };

  const newGatewayButton = canCreate('office') && (
    <Button size="sm" variant="outline" className="h-7 shrink-0 text-xs" onClick={() => setNaming(true)}>
      <Plus className="h-3 w-3 mr-1" />
      New gateway
    </Button>
  );
  const dialogs = (
    <>
      {naming && (
        <NewGatewayDialog
          onClose={() => setNaming(false)}
          onMade={k => { setNaming(false); setShownKey(k); onChanged(); }}
        />
      )}
      {shownKey && <GatewayKeyDialog made={shownKey} onClose={() => setShownKey(null)} />}
    </>
  );

  if (agents.length === 0) {
    return (
      <div className="mb-4 flex items-center gap-2 rounded-md border border-dashed px-3 py-2.5 text-xs text-gray-500">
        <Monitor className="h-4 w-4 shrink-0 text-gray-400" />
        <span className="flex-1">
          No Device Agent connected. Make a gateway, then set up <code>hrms-agent</code> on an office PC with its key.
        </span>
        {newGatewayButton}
        {dialogs}
      </div>
    );
  }

  return (
    <div className="mb-4 space-y-1.5">
      {newGatewayButton && <div className="flex justify-end">{newGatewayButton}</div>}
      {agents.map(a => {
        const d = dot(a);
        const syncing = busy.has(a.id);
        return (
          <div key={a.id} className="flex items-center gap-3 rounded-md border bg-gray-50/60 px-3 py-2">
            {a.gateway
              ? <Router className="h-4 w-4 text-gray-500 shrink-0" />
              : <Monitor className="h-4 w-4 text-gray-500 shrink-0" />}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-sm font-medium">
                <span className={`h-2 w-2 rounded-full ${d.cls}`} title={d.label} />
                <span className="truncate">{a.name}</span>
                {a.gateway && (
                  <span
                    className="rounded border px-1.5 text-[10px] font-normal text-gray-600"
                    title="Devices are added on this PC, which keeps their passwords"
                  >
                    Gateway
                  </span>
                )}
                <span className="text-xs font-normal text-gray-500 truncate">
                  {[a.hostname, a.version && `v${a.version}`, a.lastIp].filter(Boolean).join(' · ')}
                </span>
              </div>
              <div className="text-xs text-gray-500 truncate" title={a.lastSeenAt ? format(new Date(a.lastSeenAt), 'PPpp') : undefined}>
                {a.gateway && !a.installId
                  ? <>{d.label} · set up a PC with its key</>
                  : <>{d.label} · seen {ago(a.lastSeenAt)} · synced {ago(a.lastSyncAt)}</>}
                {a.keyLastFour && <span title={a.keyCreatedAt ? `Made ${format(new Date(a.keyCreatedAt), 'PPp')}` : undefined}> · key …{a.keyLastFour}</span>}
                {a.assignedDevices > 0 && ` · ${a.assignedDevices} pinned device${a.assignedDevices === 1 ? '' : 's'}`}
                {a.pushUrl && <span title={`Cameras send to ${a.pushUrl}/<device>/<token>`}> · receives camera events</span>}
                {a.lastSyncError && <span className="text-red-600" title={a.lastSyncError}> · last sync failed</span>}
              </div>
            </div>
            {canUpdate('office') && (
              <>
                <Button
                  size="sm" variant="outline" className="h-7 text-xs"
                  disabled={!a.online || !a.enabled || syncing}
                  onClick={() => syncNow(a)}
                >
                  <Download className="h-3 w-3 mr-1" />
                  {syncing ? 'Syncing…' : 'Sync now'}
                </Button>
                {a.gateway && (
                  <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title="New key" onClick={() => newKey(a)}>
                    <KeyRound className="h-3.5 w-3.5" />
                  </Button>
                )}
                <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title="Settings" onClick={() => setEditing(a)}>
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
              </>
            )}
            {canDelete('office') && (
              <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-red-600 hover:text-red-700" title="Remove" onClick={() => remove(a)}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        );
      })}

      {editing && (
        <AgentSettingsDialog agent={editing} onClose={() => setEditing(null)} onChanged={onChanged} />
      )}
      {dialogs}
    </div>
  );
}

function NewGatewayDialog({ onClose, onMade }: {
  onClose: () => void;
  onMade: (k: devicesApi.GatewayKey) => void;
}) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const make = async () => {
    setSaving(true);
    try {
      onMade(await devicesApi.createGateway(name.trim()));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not make the gateway');
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open onOpenChange={v => { if (!v && !saving) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>New gateway</DialogTitle>
          <DialogDescription>An office PC that finds and adds its own devices.</DialogDescription>
        </DialogHeader>
        <form className="space-y-1.5" onSubmit={e => { e.preventDefault(); if (name.trim()) void make(); }}>
          <Label>Name</Label>
          <Input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Head office" />
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={make} disabled={saving || !name.trim()}>{saving ? 'Making…' : 'Make gateway'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The API address an agent on the office LAN uses: the one this page talks to. */
function agentApiBase(): string {
  if (/^https?:\/\//i.test(API_BASE)) return API_BASE.replace(/\/+$/, '');
  return (window.location.origin + API_BASE).replace(/\/+$/, '');
}

function GatewayKeyDialog({ made, onClose }: { made: devicesApi.GatewayKey; onClose: () => void }) {
  const [copied, setCopied] = useState<string | null>(null);
  const setup = `hrms-agent setup --api ${agentApiBase()}`;
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(c => (c === what ? null : c)), 1500);
    } catch {
      toast.error('Could not copy: select it and copy by hand');
    }
  };
  const row = (what: string, text: string) => (
    <div className="flex items-center gap-2 rounded-md bg-gray-50 px-3 py-2">
      <code className="min-w-0 flex-1 break-all text-xs">{text}</code>
      <Button size="sm" variant="ghost" className="h-7 w-7 shrink-0 p-0" title={`Copy ${what}`} onClick={() => copy(text, what)}>
        {copied === what ? <Check className="h-3.5 w-3.5 text-green-600" /> : <Copy className="h-3.5 w-3.5" />}
      </Button>
    </div>
  );
  return (
    <Dialog open onOpenChange={v => { if (!v) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Key for "{made.agent.name}"</DialogTitle>
          <DialogDescription>Shown this once. Keep it until the PC is set up.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          {row('key', made.key)}
          <ol className="list-decimal space-y-2 pl-5 text-gray-700">
            <li>On the office PC, install <code>hrms-agent</code>.</li>
            <li>
              Run this, and paste the key when it asks:
              <div className="mt-1.5">{row('command', setup)}</div>
            </li>
            <li>Open the agent's dashboard → Devices → Add devices.</li>
          </ol>
        </div>
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AgentSettingsDialog({ agent, onClose, onChanged }: {
  agent: devicesApi.DeviceAgent;
  onClose: () => void;
  onChanged: () => void;
}) {
  const s = agent.settings ?? {};
  const str = (k: string) => (s[k] != null ? String(s[k]) : '');
  const [name, setName] = useState(agent.name);
  const [enabled, setEnabled] = useState(agent.enabled);
  const [pollSeconds, setPollSeconds] = useState(str('pollSeconds'));
  const [fromDate, setFromDate] = useState(str('fromDate'));
  const [toDate, setToDate] = useState(str('toDate'));
  const [resyncFrom, setResyncFrom] = useState('');
  const [saving, setSaving] = useState(false);
  const [resyncing, setResyncing] = useState(false);

  const save = async () => {
    const settings: Record<string, unknown> = { ...s };
    for (const k of ['pollSeconds', 'fromDate', 'toDate']) delete settings[k];
    if (pollSeconds.trim()) settings.pollSeconds = Number(pollSeconds);
    if (fromDate) settings.fromDate = fromDate;
    if (toDate) settings.toDate = toDate;
    setSaving(true);
    try {
      await devicesApi.updateAgent(agent.id, { name: name.trim() || agent.name, enabled, settings });
      toast.success('Agent settings saved — it picks them up within seconds');
      onChanged();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const resync = async () => {
    setResyncing(true);
    try {
      const cmd = await devicesApi.runCommand(
        { type: 'resync', agentId: agent.id, payload: resyncFrom ? { fromDate: resyncFrom } : {} },
        300_000,
      );
      if (cmd.status === 'done') toast.success(`Resent: ${syncSummary(cmd.result)}`);
      else if (cmd.status === 'failed') toast.error(cmd.message ?? 'Resync failed');
      else if (cmd.status === 'expired') toast.error(`${agent.name} did not pick up the request`);
      else toast.info('Resync is still running on the agent');
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Resync failed');
    } finally {
      setResyncing(false);
    }
  };

  return (
    <Dialog open onOpenChange={v => { if (!v) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Agent settings</DialogTitle>
          <DialogDescription>{agent.hostname ?? agent.installId}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Name</Label>
            <Input value={name} onChange={e => setName(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={enabled} onCheckedChange={setEnabled} />
            Polling enabled
          </label>
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label>Poll every (s)</Label>
              <Input value={pollSeconds} onChange={e => setPollSeconds(e.target.value)} placeholder="60" />
            </div>
            <div className="space-y-1.5">
              <Label>Scans from</Label>
              <Input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Scans to</Label>
              <Input type="date" value={toDate} onChange={e => setToDate(e.target.value)} />
            </div>
          </div>
          <div className="rounded-md border px-3 py-2.5 space-y-2">
            <Label className="text-xs text-gray-600">Send every stored scan again from</Label>
            <div className="flex gap-2">
              <Input type="date" value={resyncFrom} onChange={e => setResyncFrom(e.target.value)} />
              <Button
                variant="outline" className="shrink-0"
                disabled={!agent.online || resyncing}
                onClick={resync}
              >
                <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                {resyncing ? 'Resending…' : 'Resync'}
              </Button>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
