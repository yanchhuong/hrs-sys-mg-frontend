import { useEffect, useState } from 'react';
import {
  Card, CardContent, CardHeader, CardTitle,
} from '../ui/card';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Badge } from '../ui/badge';
import {
  ListTable, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '../ui/table';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '../ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '../ui/alert-dialog';
import { Switch } from '../ui/switch';
import {
  Fingerprint, Plus, Pencil, Trash2, Wifi, WifiOff, HelpCircle, Zap, Download,
  Eye, EyeOff, Copy, RefreshCw, Layers, Info, Dices, Radio,
} from 'lucide-react';
import { format, formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import * as devicesApi from '../../api/attendanceDevices';
import { importFingerprint } from '../../utils/apiClient';
import { useAuth } from '../../context/AuthContext';
import { DropdownSelect } from './DropdownSelect';
import { FALLBACK_TYPES, modalityMeta, newPushToken } from './deviceModality';
import { DeviceTypesDialog } from './DeviceTypesDialog';
import { DeviceAgentsPanel, syncSummary } from './DeviceAgentsPanel';

const COMM_TYPES = ['Ethernet', 'RS-232', 'RS-485', 'USB'] as const;
type CommType = (typeof COMM_TYPES)[number];
type DeviceStatus = 'connected' | 'disconnected' | 'unknown';

/** device.config keys the dialog edits; any other key is kept as it is. */
const CONFIG_KEYS = ['transport', 'timeoutMs', 'timezone', 'scheme', 'username', 'password', 'token', 'checkReachable'];

/** What the server shows instead of a stored device password; sent back, it keeps the password. */
const PASSWORD_MASK = '********';

type FormState = {
  id?: string;
  name: string;
  ip: string;
  port: string;
  commKey: string;
  location: string;
  commType: CommType;
  /** Device-type code. */
  deviceType: string;
  machineNo: string;
  baudRate: string;
  enabled: boolean;
  /** '' = any agent. */
  agentId: string;
  /** '' = the type's default. */
  transport: string;
  timeoutMs: string;
  timezone: string;
  /** Hikvision: '' (type default) | http | https, and the device's admin login. */
  scheme: string;
  username: string;
  password: string;
  /** Push cameras: the secret in their address, and whether the agent pings them. */
  token: string;
  checkReachable: boolean;
  configRest: Record<string, unknown>;
  /** 'gateway': its connection and passwords live on the gateway PC; only name, location and on/off change here. */
  managedBy: string;
};

const EMPTY: FormState = {
  name: '', ip: '', port: '4370', commKey: '', location: '',
  commType: 'Ethernet', deviceType: 'fingerprint',
  machineNo: '1', baudRate: '115200',
  enabled: true, agentId: '', transport: '', timeoutMs: '', timezone: '',
  scheme: '', username: '', password: '', token: '', checkReachable: true, configRest: {},
  managedBy: 'web',
};

/** One line from what the agent read off the device. */
function infoLine(info: Record<string, unknown> | null | undefined): string {
  if (!info) return '';
  const parts: string[] = [];
  if (info.model) parts.push(String(info.model));
  if (info.serialNumber) parts.push(`SN ${info.serialNumber}`);
  if (info.firmware) parts.push(String(info.firmware));
  if (info.users != null) parts.push(`${info.users} users`);
  if (info.records != null) parts.push(`${info.records} scans stored`);
  return parts.join(' · ');
}

function statusBadge(status: string) {
  if (status === 'connected') {
    return (
      <Badge className="bg-green-100 text-green-800 border-0 gap-1">
        <Wifi className="h-3 w-3" /> Connected
      </Badge>
    );
  }
  if (status === 'disconnected') {
    return (
      <Badge className="bg-red-100 text-red-800 border-0 gap-1">
        <WifiOff className="h-3 w-3" /> Disconnected
      </Badge>
    );
  }
  return (
    <Badge className="bg-gray-100 text-gray-700 border-0 gap-1">
      <HelpCircle className="h-3 w-3" /> Unknown
    </Badge>
  );
}

/**
 * Cross-origin TCP reachability check used by the "Test" button. The browser
 * cannot read the device's body (no CORS), but a successful no-cors fetch
 * confirms a TCP response reached us. Timeout 3 s — generous for a LAN device.
 */
async function testDeviceReachable(ip: string, port: number): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3000);
  try {
    await fetch(`http://${ip}:${port}/`, { mode: 'no-cors', signal: ctrl.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function DevicesCard() {
  const { canCreate, canUpdate, canDelete } = useAuth();
  const [devices, setDevices] = useState<devicesApi.AttendanceDevice[]>([]);
  const [types, setTypes] = useState<devicesApi.DeviceType[]>(FALLBACK_TYPES);
  // null = the server has no agent API (pre-V443): Test/Sync use the old paths.
  const [agents, setAgents] = useState<devicesApi.DeviceAgent[] | null>(null);
  const [typesOpen, setTypesOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [testingIds, setTestingIds] = useState<Set<string>>(new Set());
  const [syncingIds, setSyncingIds] = useState<Set<string>>(new Set());

  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [submitting, setSubmitting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<devicesApi.AttendanceDevice | null>(null);
  // Per-device secret-key UI state. The secret is shown masked by
  // default; clicking the eye toggles plaintext for that one row.
  // `regenerateTarget` opens a confirm dialog before rotating the key.
  const [revealedSecrets, setRevealedSecrets] = useState<Set<string>>(new Set());
  const [regenerateTarget, setRegenerateTarget] = useState<devicesApi.AttendanceDevice | null>(null);
  const [regenerating, setRegenerating] = useState(false);

  const toggleReveal = (id: string) => {
    setRevealedSecrets(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const copySecret = async (key: string | undefined) => {
    if (!key) return;
    try {
      await navigator.clipboard.writeText(key);
      toast.success('Secret key copied to clipboard');
    } catch {
      toast.error('Failed to copy — your browser blocked clipboard access');
    }
  };

  const handleRegenerate = async () => {
    if (!regenerateTarget) return;
    setRegenerating(true);
    try {
      const updated = await devicesApi.regenerateSecret(regenerateTarget.id);
      setDevices(prev => prev.map(x => x.id === updated.id ? updated : x));
      // Auto-reveal the new key so the admin can copy it immediately;
      // they're already authenticated as admin, no extra friction needed.
      setRevealedSecrets(prev => new Set(prev).add(updated.id));
      toast.success('Secret key rotated — copy and paste into the worker config');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to regenerate secret');
    } finally {
      setRegenerating(false);
      setRegenerateTarget(null);
    }
  };

  const refresh = async () => {
    setLoading(true);
    try {
      const [rows, typeRows, agentRows] = await Promise.allSettled([
        devicesApi.list(), devicesApi.listTypes(), devicesApi.listAgents(),
      ]);
      if (rows.status === 'fulfilled') setDevices(rows.value);
      else toast.error(`Failed to load devices: ${rows.reason instanceof Error ? rows.reason.message : rows.reason}`);
      setTypes(typeRows.status === 'fulfilled' && typeRows.value.length > 0 ? typeRows.value : FALLBACK_TYPES);
      setAgents(agentRows.status === 'fulfilled' ? agentRows.value : null);
    } finally {
      setLoading(false);
    }
  };

  const typeOf = (code: string | null | undefined) => types.find(t => t.code === (code || 'fingerprint'));

  /** Name + icon for a device-type code, even one this list doesn't know. */
  const typeMeta = (code: string | null | undefined) => {
    const t = typeOf(code);
    const m = modalityMeta(t?.modality ?? code);
    return { ...m, label: t?.name ?? code ?? m.label };
  };

  const agentName = (id: string | null | undefined) => agents?.find(a => a.id === id)?.name;

  const driverOf = (code: string | null | undefined) => typeOf(code)?.driver ?? 'zkteco';

  /**
   * Where a push camera must send its events: its agent's address plus the
   * device id and token. Unknown until the device is saved and an agent
   * listens; ambiguous when several agents could take an unassigned device.
   */
  const pushAddress = (deviceId: string | undefined, agentId: string | null | undefined, token: unknown) => {
    const listening = (agents ?? []).filter(a => a.pushUrl);
    const agent = agentId ? listening.find(a => a.id === agentId) : listening.length === 1 ? listening[0] : undefined;
    if (!agent || !deviceId || typeof token !== 'string' || !token) return null;
    return `${agent.pushUrl}/${deviceId}/${token}`;
  };

  const copyText = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${what} copied`);
    } catch {
      toast.error('Failed to copy — your browser blocked clipboard access');
    }
  };

  // False on a server without /device-types: the picker then shows the four built-ins only.
  const typesApi = !types.some(t => t.id.startsWith('builtin-'));

  // Test / Sync go through an online agent when there is one: it sits on
  // the device's LAN, the browser and the cloud usually don't.
  const viaAgent = (agents ?? []).some(a => a.online && a.enabled);

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openCreate = () => {
    setForm(EMPTY);
    setDialogOpen(true);
  };

  const openEdit = (d: devicesApi.AttendanceDevice) => {
    const cfg = d.config ?? {};
    setForm({
      id: d.id,
      name: d.name,
      ip: d.ip,
      port: String(d.port),
      commKey: d.commKey != null ? String(d.commKey) : '',
      location: d.location ?? '',
      commType: (COMM_TYPES.includes(d.commType as CommType) ? d.commType : 'Ethernet') as CommType,
      deviceType: d.deviceType || 'fingerprint',
      machineNo: String(d.machineNo),
      baudRate: d.baudRate != null ? String(d.baudRate) : '115200',
      enabled: d.enabled !== false,
      agentId: d.agentId ?? '',
      transport: cfg.transport != null ? String(cfg.transport) : '',
      timeoutMs: cfg.timeoutMs != null ? String(cfg.timeoutMs) : '',
      timezone: cfg.timezone != null ? String(cfg.timezone) : '',
      scheme: cfg.scheme != null ? String(cfg.scheme) : '',
      username: cfg.username != null ? String(cfg.username) : '',
      password: cfg.password != null ? String(cfg.password) : '',
      token: cfg.token != null ? String(cfg.token) : '',
      checkReachable: cfg.checkReachable !== false,
      configRest: Object.fromEntries(Object.entries(cfg).filter(([k]) => !CONFIG_KEYS.includes(k))),
      managedBy: d.managedBy ?? 'web',
    });
    setDialogOpen(true);
  };

  /**
   * Picking a type takes its default port (a new device, or one still on
   * the old type's default), and a push camera gets a token at once.
   */
  const pickType = (code: string) => {
    const next = typeOf(code);
    setForm(f => {
      const port = next?.defaultConfig?.port;
      const oldPort = typeOf(f.deviceType)?.defaultConfig?.port ?? 4370;
      const takePort = port != null && (!f.id || f.port === String(oldPort));
      return {
        ...f,
        deviceType: code,
        ...(takePort ? { port: String(port) } : {}),
        ...(next?.driver === 'push' && !f.token ? { token: newPushToken() } : {}),
      };
    });
  };

  /** A gateway's device: only what the web app may change. */
  const saveGatewayDevice = async (id: string) => {
    if (!form.name.trim()) {
      toast.error('Name is required');
      return;
    }
    setSubmitting(true);
    try {
      await devicesApi.update(id, { name: form.name.trim(), location: form.location.trim(), enabled: form.enabled });
      toast.success(`Updated "${form.name.trim()}"`);
      setDialogOpen(false);
      await refresh();
    } catch (e) {
      toast.error(`Save failed: ${e instanceof Error ? e.message : e}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async () => {
    if (form.id && form.managedBy === 'gateway') {
      await saveGatewayDevice(form.id);
      return;
    }
    const port = Number(form.port);
    const machineNo = Number(form.machineNo);
    if (!form.name.trim() || !form.ip.trim()) {
      toast.error('Name and IP address are required');
      return;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      toast.error('Port must be an integer between 1 and 65535');
      return;
    }
    if (!Number.isInteger(machineNo) || machineNo < 1 || machineNo > 255) {
      toast.error('Machine No must be an integer between 1 and 255');
      return;
    }
    const timeoutMs = form.timeoutMs.trim() ? Number(form.timeoutMs) : null;
    if (timeoutMs != null && (!Number.isInteger(timeoutMs) || timeoutMs < 500 || timeoutMs > 120000)) {
      toast.error('Timeout must be between 500 and 120000 ms');
      return;
    }
    const driver = driverOf(form.deviceType);
    const config: Record<string, unknown> = { ...form.configRest };
    if (form.transport && driver === 'zkteco') config.transport = form.transport;
    if (timeoutMs != null) config.timeoutMs = timeoutMs;
    if (form.timezone.trim()) config.timezone = form.timezone.trim();
    if (driver === 'hikvision') {
      if (!form.password) {
        toast.error("Enter the device's admin password");
        return;
      }
      if (form.scheme) config.scheme = form.scheme;
      if (form.username.trim()) config.username = form.username.trim();
      config.password = form.password;
    }
    if (driver === 'push') {
      config.token = form.token || newPushToken();
      if (!form.checkReachable) config.checkReachable = false;
    }
    const isSerial = driver === 'zkteco' && (form.commType === 'RS-232' || form.commType === 'RS-485');
    const body: devicesApi.DeviceRequest = {
      config,
      enabled: form.enabled,
      ...(agents ? { agentId: form.agentId } : {}),
      name: form.name.trim(),
      ip: form.ip.trim(),
      port,
      commKey: driver === 'zkteco' && form.commKey.trim() ? Number(form.commKey) : null,
      location: form.location.trim() || null,
      commType: form.commType,
      deviceType: form.deviceType,
      machineNo,
      baudRate: isSerial && form.baudRate.trim() ? Number(form.baudRate) : null,
    };
    setSubmitting(true);
    try {
      if (form.id) {
        await devicesApi.update(form.id, body);
        toast.success(`Updated "${form.name}"`);
      } else {
        await devicesApi.create(body);
        toast.success(`Added "${form.name}"`);
      }
      setDialogOpen(false);
      await refresh();
    } catch (e) {
      toast.error(`Save failed: ${e instanceof Error ? e.message : e}`);
    } finally {
      setSubmitting(false);
    }
  };

  const unmark = (setter: typeof setTestingIds, id: string) => setter(prev => {
    const next = new Set(prev);
    next.delete(id);
    return next;
  });

  /** Test through the agent: it opens a real ZK session and reads the device. */
  const testViaAgent = async (d: devicesApi.AttendanceDevice) => {
    setTestingIds(prev => new Set(prev).add(d.id));
    try {
      const cmd = await devicesApi.runCommand({ type: 'test_device', deviceId: d.id }, 60_000);
      if (cmd.status === 'done') {
        const line = infoLine(cmd.result);
        toast.success(`${d.name} answered${line ? ` · ${line}` : ''}`);
      } else if (cmd.status === 'failed') {
        toast.error(`${d.name}: ${cmd.message ?? 'no answer'}`);
      } else if (cmd.status === 'expired') {
        toast.error('No agent picked up the test');
      } else {
        toast.info(`${d.name}: the test is still running on the agent`);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Test failed');
    } finally {
      unmark(setTestingIds, d.id);
      void refresh();
    }
  };

  const syncViaAgent = async (d: devicesApi.AttendanceDevice) => {
    setSyncingIds(prev => new Set(prev).add(d.id));
    try {
      const cmd = await devicesApi.runCommand({ type: 'sync_now', deviceId: d.id }, 180_000);
      const pulled = (cmd.result?.devices as { id: string; ok: boolean; error?: string }[] | undefined)
        ?.find(x => x.id === d.id);
      if (cmd.status === 'done' && pulled && !pulled.ok) {
        toast.error(`${d.name}: ${pulled.error ?? 'could not read the device'}`);
      } else if (cmd.status === 'done') {
        toast.success(`${d.name}: ${syncSummary(cmd.result)}`);
      } else if (cmd.status === 'failed') {
        toast.error(`${d.name}: ${cmd.message ?? 'sync failed'}`);
      } else if (cmd.status === 'expired') {
        toast.error('No agent picked up the sync');
      } else {
        toast.info(`${d.name}: still syncing on the agent`);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Sync failed');
    } finally {
      unmark(setSyncingIds, d.id);
      void refresh();
    }
  };

  const handleTest = async (d: devicesApi.AttendanceDevice) => {
    if (viaAgent) return testViaAgent(d);
    setTestingIds(prev => new Set(prev).add(d.id));
    try {
      const ok = await testDeviceReachable(d.ip, d.port);
      const status: DeviceStatus = ok ? 'connected' : 'disconnected';
      await devicesApi.update(d.id, {
        lastStatus: status,
        lastTestedAt: new Date().toISOString(),
        // On success drop any stale error; on failure leave existing for context.
        ...(ok ? { lastSyncError: '' } : {}),
      });
      toast[ok ? 'success' : 'error'](
        ok ? `${d.name} responded at ${d.ip}:${d.port}` : `Cannot reach ${d.ip}:${d.port}`,
      );
    } finally {
      setTestingIds(prev => {
        const next = new Set(prev);
        next.delete(d.id);
        return next;
      });
      void refresh();
    }
  };

  const handleSync = async (d: devicesApi.AttendanceDevice) => {
    if (viaAgent) return syncViaAgent(d);
    setSyncingIds(prev => new Set(prev).add(d.id));
    try {
      const result = await importFingerprint({
        ip: d.ip,
        port: d.port,
        commKey: d.commKey ?? 0,
        timeoutMs: 15000,
      });
      await devicesApi.update(d.id, {
        lastStatus: 'connected',
        lastSyncedAt: new Date().toISOString(),
        lastTestedAt: new Date().toISOString(),
        lastRecordCount: result.recordCount,
        lastSyncError: '',
      });
      toast.success(
        `Imported ${result.recordCount} record${result.recordCount === 1 ? '' : 's'} from ${d.name}`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      try {
        await devicesApi.update(d.id, {
          lastStatus: 'disconnected',
          lastTestedAt: new Date().toISOString(),
          lastSyncError: msg.slice(0, 500),
        });
      } catch { /* status update is best-effort */ }
      toast.error(`Import failed: ${msg}`);
    } finally {
      setSyncingIds(prev => {
        const next = new Set(prev);
        next.delete(d.id);
        return next;
      });
      void refresh();
    }
  };

  const handleTestAll = async () => {
    const live = devices.filter(d => d.enabled !== false);
    if (viaAgent) {
      // The agent tests each device on its own goroutine.
      await Promise.all(live.map(d => testViaAgent(d)));
      return;
    }
    for (const d of live) {
      // Sequential to avoid hammering the LAN; each call has a 3-second cap.
      // eslint-disable-next-line no-await-in-loop
      await handleTest(d);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await devicesApi.remove(deleteTarget.id);
      toast.success(`Removed "${deleteTarget.name}"`);
      setDeleteTarget(null);
      await refresh();
    } catch (e) {
      toast.error(`Delete failed: ${e instanceof Error ? e.message : e}`);
    }
  };

  const formDriver = driverOf(form.deviceType);
  const gatewayForm = !!form.id && form.managedBy === 'gateway';

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Fingerprint className="h-5 w-5 text-blue-600" />
            Attendance Devices
            <TooltipProvider delayDuration={120}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    className="inline-flex items-center text-gray-400 hover:text-gray-600 cursor-help"
                    aria-label="What are attendance devices?"
                  >
                    <Info className="h-4 w-4" />
                  </span>
                </TooltipTrigger>
                <TooltipContent side="top" className="max-w-xs text-xs leading-relaxed">
                  Fingerprint, face, card and camera devices registered to this tenant.
                  The HRMS Device Agent on an office PC reads ZKTeco (port <code>4370</code>)
                  and Hikvision terminals, receives the events cameras send, and passes
                  the scans here.
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </CardTitle>
        </div>
        <div className="flex gap-2">
          {typesApi && (
            <Button variant="outline" size="sm" onClick={() => setTypesOpen(true)}>
              <Layers className="h-3.5 w-3.5 mr-1.5" />
              Types
            </Button>
          )}
          {canUpdate('office') && (
            <Button variant="outline" size="sm" onClick={handleTestAll} disabled={devices.length === 0 || testingIds.size > 0}>
              <Zap className="h-3.5 w-3.5 mr-1.5" />
              Test all
            </Button>
          )}
          {canCreate('office') && (
            <Button size="sm" onClick={openCreate}>
              <Plus className="h-4 w-4 mr-1.5" />
              Add Device
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {agents && <DeviceAgentsPanel agents={agents} onChanged={() => void refresh()} />}
        {loading && devices.length === 0 ? (
          <div className="text-center py-10 text-sm text-gray-400">Loading devices…</div>
        ) : devices.length === 0 ? (
          <div className="text-center py-10 text-sm text-gray-400">
            No devices registered yet. Click <span className="font-medium">Add Device</span> to configure one.
          </div>
        ) : (
          <ListTable>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Location</TableHead>
                <TableHead className="text-center">Machine #</TableHead>
                <TableHead>Comm Type</TableHead>
                <TableHead>IP : Port</TableHead>
                <TableHead>Comm Key</TableHead>
                <TableHead title="API key the Device Integration worker uses to authenticate sync POSTs. Survives admin password changes.">
                  Secret Key
                </TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Last synced</TableHead>
                <TableHead>Last tested</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {devices.map(d => {
                const testing = testingIds.has(d.id);
                return (
                  <TableRow key={d.id}>
                    <TableCell className="font-medium">
                      <span className="inline-flex items-center gap-2">
                        {(() => {
                          const m = typeMeta(d.deviceType);
                          const I = m.Icon;
                          return <I className={`h-4 w-4 ${m.tone}`} />;
                        })()}
                        <span className="flex flex-col leading-tight">
                          <span>
                            {d.name}
                            {d.enabled === false && (
                              <Badge className="ml-1.5 h-4 border-0 bg-slate-100 px-1.5 text-[10px] font-normal text-slate-600">Off</Badge>
                            )}
                            {d.managedBy === 'gateway' && (
                              <Badge
                                variant="outline"
                                className="ml-1.5 h-4 px-1.5 text-[10px] font-normal text-gray-600"
                                title={`Added on ${agentName(d.agentId) ?? 'its gateway'}, which keeps its password. Change its address there.`}
                              >
                                Gateway
                              </Badge>
                            )}
                          </span>
                          {infoLine(d.info) && (
                            <span className="text-[10px] font-normal text-gray-500">{infoLine(d.info)}</span>
                          )}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell>
                      {(() => {
                        const m = typeMeta(d.deviceType);
                        const I = m.Icon;
                        return (
                          <Badge variant="outline" className={`gap-1 font-normal ${m.bg}`}>
                            <I className={`h-3 w-3 ${m.tone}`} />
                            <span className="text-xs">{m.label}</span>
                          </Badge>
                        );
                      })()}
                    </TableCell>
                    <TableCell className="text-sm text-gray-600">{d.location ?? '—'}</TableCell>
                    <TableCell className="text-center tabular-nums text-xs">{d.machineNo}</TableCell>
                    <TableCell className="text-xs">
                      <Badge variant="outline" className="font-normal">
                        {d.commType}
                        {d.baudRate && d.commType !== 'Ethernet' ? ` · ${d.baudRate}` : ''}
                      </Badge>
                    </TableCell>
                    <TableCell className="tabular-nums text-xs">
                      {(() => {
                        const addr = driverOf(d.deviceType) === 'push' ? pushAddress(d.id, d.agentId, d.config?.token) : null;
                        return (
                          <span className="inline-flex items-center gap-1">
                            {d.ip}:{d.port}
                            {addr && (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-5 w-5 p-0 text-cyan-700"
                                title={`Copy the address this camera sends to:\n${addr}`}
                                onClick={() => copyText(addr, 'Push address')}
                              >
                                <Radio className="h-3 w-3" />
                              </Button>
                            )}
                          </span>
                        );
                      })()}
                    </TableCell>
                    <TableCell className="tabular-nums text-xs">
                      {driverOf(d.deviceType) !== 'zkteco'
                        ? <span className="text-gray-400">—</span>
                        : d.managedBy === 'gateway' ? <span className="text-gray-400" title="Kept on the gateway PC">on gateway</span>
                          : d.commKey == null ? <span className="text-gray-400">not set</span> : '••••'}
                    </TableCell>
                    <TableCell className="tabular-nums text-xs">
                      {d.secretKey ? (
                        <div className="flex items-center gap-1">
                          <span className="text-gray-700 select-all">
                            {revealedSecrets.has(d.id)
                              ? d.secretKey
                              : `${d.secretKey.slice(0, 4)}••••••••${d.secretKey.slice(-4)}`}
                          </span>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-5 w-5 p-0 ml-0.5"
                            title={revealedSecrets.has(d.id) ? 'Hide' : 'Reveal'}
                            onClick={() => toggleReveal(d.id)}
                          >
                            {revealedSecrets.has(d.id)
                              ? <EyeOff className="h-3 w-3" />
                              : <Eye className="h-3 w-3" />}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-5 w-5 p-0"
                            title="Copy to clipboard"
                            onClick={() => copySecret(d.secretKey)}
                          >
                            <Copy className="h-3 w-3" />
                          </Button>
                          {canUpdate('office') && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-5 w-5 p-0 text-amber-600 hover:text-amber-700"
                              title="Regenerate (old key stops working immediately)"
                              onClick={() => setRegenerateTarget(d)}
                            >
                              <RefreshCw className="h-3 w-3" />
                            </Button>
                          )}
                        </div>
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </TableCell>
                    <TableCell>{statusBadge(d.lastStatus)}</TableCell>
                    <TableCell className="text-xs">
                      {d.lastSyncedAt ? (
                        <div
                          className="flex flex-col leading-tight"
                          title={
                            format(new Date(d.lastSyncedAt), 'PPpp')
                            + (d.lastSyncError ? `\n\nLast error: ${d.lastSyncError}` : '')
                          }
                        >
                          <span className="text-gray-900">
                            {format(new Date(d.lastSyncedAt), 'MMM dd, HH:mm')}
                          </span>
                          <span className="text-gray-500 text-[10px]">
                            {formatDistanceToNow(new Date(d.lastSyncedAt), { addSuffix: true })}
                            {d.lastRecordCount != null && ` · ${d.lastRecordCount} rec`}
                            {agentName(d.lastAgentId) && ` · via ${agentName(d.lastAgentId)}`}
                          </span>
                          {d.lastSyncError && (
                            <span className="text-red-600 text-[10px] truncate max-w-[160px]">{d.lastSyncError}</span>
                          )}
                        </div>
                      ) : d.lastSyncError ? (
                        <span className="text-red-600" title={d.lastSyncError}>failed</span>
                      ) : (
                        <span className="text-gray-400">never</span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-gray-500">
                      {d.lastTestedAt ? format(new Date(d.lastTestedAt), 'MMM dd, HH:mm') : '—'}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {canUpdate('office') && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs"
                              disabled={testing || d.enabled === false}
                              title={d.enabled === false ? 'Device is turned off' : viaAgent ? 'Test through the Device Agent' : undefined}
                              onClick={() => handleTest(d)}
                            >
                              <Zap className="h-3 w-3 mr-1" />
                              {testing ? 'Testing…' : 'Test'}
                            </Button>
                            <Button
                              size="sm"
                              className="h-7 text-xs"
                              disabled={syncingIds.has(d.id) || d.enabled === false || (!viaAgent && driverOf(d.deviceType) !== 'zkteco')}
                              title={d.enabled === false ? 'Device is turned off'
                                : viaAgent ? 'Pull now through the Device Agent'
                                : driverOf(d.deviceType) !== 'zkteco' ? 'Needs the Device Agent running on the office network' : undefined}
                              onClick={() => handleSync(d)}
                            >
                              <Download className="h-3 w-3 mr-1" />
                              {syncingIds.has(d.id) ? 'Syncing…' : 'Sync'}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 w-7 p-0"
                              onClick={() => openEdit(d)}
                              title="Edit"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                          </>
                        )}
                        {canDelete('office') && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 w-7 p-0 text-red-600 hover:text-red-700"
                            onClick={() => setDeleteTarget(d)}
                            title="Delete"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </ListTable>
        )}
      </CardContent>

      {/* Add / Edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {(() => {
                const m = typeMeta(form.deviceType);
                const I = m.Icon;
                return <I className={`h-5 w-5 ${m.tone}`} />;
              })()}
              {form.id ? 'Edit device' : 'Add device'}
            </DialogTitle>
            <DialogDescription>
              {gatewayForm
                ? <>Added on <span className="font-medium">{agentName(form.agentId) ?? 'its gateway'}</span>. Its address, type and password are changed on that PC: agent dashboard → Devices → … → Edit connection.</>
                : formDriver === 'hikvision'
                  ? 'The agent signs in with the device\'s admin account and reads its access events.'
                  : formDriver === 'push'
                    ? 'The camera sends each recognition to the agent; give it the address below.'
                    : 'Set the LAN address and port. The Comm Key is the device\'s "Communication Password" — leave blank if it has none.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 max-h-[65vh] overflow-y-auto pr-1">
            <div className="space-y-1.5">
              <Label>Display name <span className="text-red-500">*</span></Label>
              <Input
                value={form.name}
                onChange={e => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. We-Cafe"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Location</Label>
              <Input
                value={form.location}
                onChange={e => setForm({ ...form, location: e.target.value })}
                placeholder="e.g. Ground floor, 4th Office"
              />
            </div>
            {!gatewayForm && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label>Device Type</Label>
                {typesApi && (
                  <button type="button" className="text-[11px] text-blue-600 hover:underline" onClick={() => setTypesOpen(true)}>
                    Manage types
                  </button>
                )}
              </div>
              <div className="grid grid-cols-4 gap-2">
                {types.filter(t => t.active || t.code === form.deviceType).map(t => {
                  const m = modalityMeta(t.modality);
                  const I = m.Icon;
                  const active = form.deviceType === t.code;
                  return (
                    <button
                      key={t.code}
                      type="button"
                      title={t.description ?? t.name}
                      onClick={() => pickType(t.code)}
                      className={`h-16 rounded-md border flex flex-col items-center justify-center gap-1 px-1 text-xs transition ${
                        active
                          ? `border-blue-600 ${m.bg} ${m.tone} font-medium ring-1 ring-blue-200`
                          : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                      }`}
                    >
                      <I className={`h-5 w-5 ${active ? m.tone : 'text-gray-400'}`} />
                      <span className="w-full truncate text-center">{t.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            )}
            <div className="flex items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={form.enabled} onCheckedChange={v => setForm({ ...form, enabled: v })} />
                Poll this device
              </label>
              {agents && agents.length > 0 && !gatewayForm && (
                <DropdownSelect
                  value={form.agentId}
                  onChange={e => setForm({ ...form, agentId: e.target.value })}
                  className="h-9 w-56 px-3 border rounded-md text-sm bg-white"
                  aria-label="Agent"
                >
                  <option value="">Any agent</option>
                  {agents.map(a => (
                    <option key={a.id} value={a.id}>{a.name}{a.online ? '' : ' (offline)'}</option>
                  ))}
                </DropdownSelect>
              )}
            </div>
            {!gatewayForm && (<>
            {formDriver === 'zkteco' && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Comm Type</Label>
                <DropdownSelect
                  value={form.commType}
                  onChange={e => setForm({ ...form, commType: e.target.value as CommType })}
                  className="w-full h-9 px-3 border rounded-md text-sm bg-white"
                >
                  {COMM_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                </DropdownSelect>
              </div>
              <div className="space-y-1.5">
                <Label>Machine No <span className="text-red-500">*</span></Label>
                <Input
                  type="number"
                  min={1}
                  max={255}
                  value={form.machineNo}
                  onChange={e => setForm({ ...form, machineNo: e.target.value })}
                  placeholder="1"
                />
              </div>
            </div>
            )}
            <div className="grid grid-cols-[1fr_auto] gap-3">
              <div className="space-y-1.5">
                <Label>{formDriver === 'push' ? 'Camera IP address' : 'IP address'} <span className="text-red-500">*</span></Label>
                <Input
                  value={form.ip}
                  onChange={e => setForm({ ...form, ip: e.target.value })}
                  placeholder={formDriver === 'zkteco' ? '192.168.178.243' : '192.168.1.64'}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Port <span className="text-red-500">*</span></Label>
                <Input
                  value={form.port}
                  onChange={e => setForm({ ...form, port: e.target.value })}
                  className="w-24"
                  placeholder={formDriver === 'zkteco' ? '4370' : '80'}
                />
              </div>
            </div>
            {formDriver === 'hikvision' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Username</Label>
                    <Input
                      value={form.username}
                      onChange={e => setForm({ ...form, username: e.target.value })}
                      placeholder="admin"
                      autoComplete="off"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Password <span className="text-red-500">*</span></Label>
                    <Input
                      type="password"
                      value={form.password}
                      onChange={e => setForm({ ...form, password: e.target.value })}
                      onFocus={e => { if (form.password === PASSWORD_MASK) e.currentTarget.select(); }}
                      placeholder="Device admin password"
                      autoComplete="new-password"
                    />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <Switch
                    checked={form.scheme === 'https'}
                    onCheckedChange={v => setForm(f => ({
                      ...f,
                      scheme: v ? 'https' : 'http',
                      // Follow the scheme's standard port unless one was typed.
                      ...(f.port === '80' && v ? { port: '443' } : f.port === '443' && !v ? { port: '80' } : {}),
                    }))}
                  />
                  HTTPS
                </label>
              </>
            )}
            {formDriver === 'push' && (
              <div className="space-y-2 rounded-md border border-cyan-100 bg-cyan-50/60 p-3">
                <Label className="flex items-center gap-1.5 text-cyan-800">
                  <Radio className="h-3.5 w-3.5" /> Camera sends events to
                </Label>
                {(() => {
                  const addr = pushAddress(form.id, form.agentId, form.token);
                  const listening = (agents ?? []).filter(a => a.pushUrl);
                  if (addr) {
                    return (
                      <div className="flex items-center gap-1 rounded bg-white px-2 py-1.5">
                        <code className="flex-1 break-all text-[11px] text-gray-700">{addr}</code>
                        <Button size="sm" variant="ghost" className="h-6 w-6 p-0" title="Copy" onClick={() => copyText(addr, 'Push address')}>
                          <Copy className="h-3 w-3" />
                        </Button>
                      </div>
                    );
                  }
                  return (
                    <p className="text-[11px] text-cyan-900">
                      {!form.id
                        ? 'The address appears here once the device is saved and the agent has picked it up.'
                        : !form.agentId && listening.length > 1
                          ? "Pick the agent on the camera's network."
                          : 'Waiting for the agent to start receiving (it reports its address within a minute).'}
                    </p>
                  );
                })()}
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs text-gray-700">
                    <Switch
                      checked={form.checkReachable}
                      onCheckedChange={v => setForm({ ...form, checkReachable: v })}
                    />
                    Check it is on the network
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs text-cyan-800"
                    title="New secret address (the old one stops working when you save)"
                    onClick={() => setForm({ ...form, token: newPushToken() })}
                  >
                    <Dices className="h-3 w-3 mr-1" /> New address
                  </Button>
                </div>
              </div>
            )}
            {formDriver === 'zkteco' && (form.commType === 'RS-232' || form.commType === 'RS-485') && (
              <div className="space-y-1.5">
                <Label>Baud rate</Label>
                <DropdownSelect
                  value={form.baudRate}
                  onChange={e => setForm({ ...form, baudRate: e.target.value })}
                  className="w-full h-9 px-3 border rounded-md text-sm bg-white"
                >
                  {[9600, 19200, 38400, 57600, 115200].map(b => (
                    <option key={b} value={b}>{b.toLocaleString()}</option>
                  ))}
                </DropdownSelect>
              </div>
            )}
            {formDriver === 'zkteco' && (
            <div className="space-y-1.5">
              <Label>Comm Key (Communication Password)</Label>
              <Input
                type="number"
                value={form.commKey}
                onChange={e => setForm({ ...form, commKey: e.target.value })}
                placeholder="leave blank for no key"
              />
              <p className="text-[11px] text-gray-500">
                Found under <code>Menu → Comm → Comm Key</code> on the device. 0 = no key.
              </p>
            </div>
            )}
            {(() => {
              const def = typeOf(form.deviceType)?.defaultConfig ?? {};
              return (
                <div className={`grid gap-3 ${formDriver === 'zkteco' ? 'grid-cols-3' : 'grid-cols-2'}`}>
                  {formDriver === 'zkteco' && (
                  <div className="space-y-1.5">
                    <Label>Transport</Label>
                    <DropdownSelect
                      value={form.transport}
                      onChange={e => setForm({ ...form, transport: e.target.value })}
                      className="w-full h-9 px-3 border rounded-md text-sm bg-white"
                    >
                      <option value="">Type default{def.transport ? ` (${String(def.transport).toUpperCase()})` : ''}</option>
                      <option value="auto">Auto</option>
                      <option value="tcp">TCP</option>
                      <option value="udp">UDP</option>
                    </DropdownSelect>
                  </div>
                  )}
                  <div className="space-y-1.5">
                    <Label>Timeout (ms)</Label>
                    <Input
                      value={form.timeoutMs}
                      onChange={e => setForm({ ...form, timeoutMs: e.target.value })}
                      placeholder={def.timeoutMs != null ? String(def.timeoutMs) : '10000'}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Device clock zone</Label>
                    <Input
                      value={form.timezone}
                      onChange={e => setForm({ ...form, timezone: e.target.value })}
                      placeholder="Company zone"
                    />
                  </div>
                </div>
              );
            })()}
            </>)}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={submitting}>Cancel</Button>
            <Button onClick={handleSubmit} disabled={submitting}>
              {submitting ? 'Saving…' : (form.id ? 'Save changes' : 'Add device')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DeviceTypesDialog
        open={typesOpen}
        onOpenChange={setTypesOpen}
        types={types}
        drivers={(agents ?? []).flatMap(a => a.drivers ?? [])}
        onChanged={() => void refresh()}
      />

      {/* Delete confirmation */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete device?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the device entry. Already-imported attendance records are not affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-red-600 hover:bg-red-700" onClick={confirmDelete}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Secret-key rotation confirmation */}
      <AlertDialog open={!!regenerateTarget} onOpenChange={(open) => !open && setRegenerateTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Rotate secret key?</AlertDialogTitle>
            <AlertDialogDescription>
              Generates a new key for <strong>{regenerateTarget?.name}</strong>. The old key
              stops working immediately — update the worker config (or any
              other consumer) with the new value or syncs from this device
              will fail until you do.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-amber-600 hover:bg-amber-700"
              onClick={handleRegenerate}
              disabled={regenerating}
            >
              {regenerating ? 'Rotating…' : 'Rotate key'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
