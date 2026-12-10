import { apiJson, apiVoid } from './client';

/**
 * Per-tenant attendance terminal registry.
 *
 * Backed by the {@code attendance_devices} table. The HRMS Device Agent
 * (Windows service, device-intergrate-sys) reads its work list from
 * {@code GET /api/v1/integration/agent/config}, built from these rows plus
 * the device types below, and reports status back, so the
 * Connected/Disconnected pills update without an admin clicking Test.
 */
export interface AttendanceDevice {
  id: string;
  name: string;
  location?: string | null;
  machineNo: number;
  commType: 'Ethernet' | 'RS-232' | 'RS-485' | 'USB' | string;
  /** Device-type code (GET /device-types). Drives the icon and the agent driver. */
  deviceType?: string;
  ip: string;
  port: number;
  commKey?: number | null;
  baudRate?: number | null;
  /** Per-device API key the worker uses to authenticate sync POSTs.
   *  Returned in plaintext so the admin can copy it to the worker config.
   *  Rotate via {@link regenerateSecret}. */
  secretKey?: string;
  /** Driver settings that win over the type's defaultConfig, e.g. {"transport":"udp"}. */
  config?: Record<string, unknown>;
  /** Disabled devices are left out of every agent's work list. */
  enabled?: boolean;
  /** Agent that must poll this device; null = any agent. */
  agentId?: string | null;
  /** Agent that last reported on this device. */
  lastAgentId?: string | null;
  /**
   * 'gateway': added on a gateway PC, which keeps its password and comm key;
   * the web app may rename, move or switch it off, not re-point it.
   */
  managedBy?: 'web' | 'gateway' | string;
  /** What the agent read from the device: serialNumber, firmware, users, records… */
  info?: Record<string, unknown> | null;
  lastStatus: 'connected' | 'disconnected' | 'unknown' | string;
  lastTestedAt?: string | null;
  lastSyncedAt?: string | null;
  lastRecordCount?: number | null;
  lastSyncError?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DeviceRequest {
  name?: string;
  location?: string | null;
  machineNo?: number;
  commType?: string;
  deviceType?: string;
  ip?: string;
  port?: number;
  commKey?: number | null;
  baudRate?: number | null;
  config?: Record<string, unknown>;
  enabled?: boolean;
  /** "" = any agent. */
  agentId?: string;
  // Status fields: used by the worker (and by the fallback Test/Sync paths
  // in the UI) to report outcomes back. Empty string clears lastSyncError.
  lastStatus?: string;
  lastTestedAt?: string;
  lastSyncedAt?: string;
  lastRecordCount?: number;
  lastSyncError?: string;
}

export async function list(): Promise<AttendanceDevice[]> {
  return apiJson<AttendanceDevice[]>('/api/v1/attendance/devices');
}

export async function create(req: DeviceRequest): Promise<AttendanceDevice> {
  return apiJson<AttendanceDevice>('/api/v1/attendance/devices', {
    method: 'POST',
    json: req,
  });
}

export async function update(id: string, req: DeviceRequest): Promise<AttendanceDevice> {
  return apiJson<AttendanceDevice>(`/api/v1/attendance/devices/${id}`, {
    method: 'PUT',
    json: req,
  });
}

export async function remove(id: string): Promise<void> {
  return apiVoid(`/api/v1/attendance/devices/${id}`, { method: 'DELETE' });
}

/** Replace the device's secret key with a freshly-generated 32-char hex. */
export async function regenerateSecret(id: string): Promise<AttendanceDevice> {
  return apiJson<AttendanceDevice>(`/api/v1/attendance/devices/${id}/regenerate-secret`, {
    method: 'POST',
  });
}

// ------------------------------------------------------------ device types

export type DeviceModality = 'fingerprint' | 'face' | 'card' | 'hybrid' | 'camera' | 'other';

/**
 * A kind of terminal. Built-ins (tenant-less, read-only) cover the four
 * modalities; a tenant adds its own, e.g. "ZK over UDP" with
 * {"transport":"udp"} as the default config.
 */
export interface DeviceType {
  id: string;
  code: string;
  name: string;
  modality: DeviceModality | string;
  /** Agent driver that talks to it, e.g. "zkteco". */
  driver: string;
  defaultConfig: Record<string, unknown>;
  description?: string | null;
  active: boolean;
  builtIn: boolean;
  deviceCount: number;
}

export interface DeviceTypeRequest {
  code?: string;
  name?: string;
  modality?: string;
  driver?: string;
  defaultConfig?: Record<string, unknown>;
  description?: string | null;
  active?: boolean;
}

export async function listTypes(): Promise<DeviceType[]> {
  return apiJson<DeviceType[]>('/api/v1/attendance/device-types');
}

export async function createType(req: DeviceTypeRequest): Promise<DeviceType> {
  return apiJson<DeviceType>('/api/v1/attendance/device-types', { method: 'POST', json: req });
}

export async function updateType(id: string, req: DeviceTypeRequest): Promise<DeviceType> {
  return apiJson<DeviceType>(`/api/v1/attendance/device-types/${id}`, { method: 'PUT', json: req });
}

export async function removeType(id: string): Promise<void> {
  return apiVoid(`/api/v1/attendance/device-types/${id}`, { method: 'DELETE' });
}

// ------------------------------------------------------------ agents

/** One installed HRMS Device Agent (a Windows PC on the office LAN). */
export interface DeviceAgent {
  id: string;
  /** null: a gateway no PC has been set up with yet. */
  installId: string | null;
  name: string;
  hostname?: string | null;
  version?: string | null;
  os?: string | null;
  drivers: string[];
  localUrl?: string | null;
  /** Where cameras on the agent's network push events: <pushUrl>/<deviceId>/<token>. */
  pushUrl?: string | null;
  lastIp?: string | null;
  startedAt?: string | null;
  lastSeenAt?: string | null;
  online: boolean;
  lastSyncAt?: string | null;
  lastSyncError?: string | null;
  lastSync?: Record<string, unknown> | null;
  enabled: boolean;
  settings: Record<string, unknown>;
  assignedDevices: number;
  createdAt: string;
  /** Made here with its own key: devices are added on the gateway PC. */
  gateway?: boolean;
  keyLastFour?: string | null;
  keyCreatedAt?: string | null;
}

/** A gateway and its key. The key is shown this once: the server keeps only a hash. */
export interface GatewayKey {
  agent: DeviceAgent;
  key: string;
}

export interface DeviceAgentUpdate {
  name?: string;
  enabled?: boolean;
  /** pollSeconds, chunkSize, heartbeatSeconds, refreshDays, refreshHours,
   *  retentionDays, concurrency, fromDate, toDate. */
  settings?: Record<string, unknown>;
}

export type AgentCommandType = 'sync_now' | 'test_device' | 'resync' | 'reload_config';
export type AgentCommandStatus = 'pending' | 'delivered' | 'done' | 'failed' | 'expired';

export interface AgentCommand {
  id: string;
  type: AgentCommandType;
  status: AgentCommandStatus;
  agentId?: string | null;
  deviceId?: string | null;
  payload?: Record<string, unknown> | null;
  message?: string | null;
  result?: Record<string, unknown> | null;
  createdAt: string;
  deliveredAt?: string | null;
  completedAt?: string | null;
}

export async function listAgents(): Promise<DeviceAgent[]> {
  return apiJson<DeviceAgent[]>('/api/v1/attendance/agents');
}

export async function updateAgent(id: string, req: DeviceAgentUpdate): Promise<DeviceAgent> {
  return apiJson<DeviceAgent>(`/api/v1/attendance/agents/${id}`, { method: 'PUT', json: req });
}

/** Make a gateway: a PC set up with its key adds and reads its own devices. */
export async function createGateway(name: string): Promise<GatewayKey> {
  return apiJson<GatewayKey>('/api/v1/attendance/agents/gateways', { method: 'POST', json: { name } });
}

/** A new key for a gateway; the old one stops working at once. */
export async function newGatewayKey(id: string): Promise<GatewayKey> {
  return apiJson<GatewayKey>(`/api/v1/attendance/agents/${id}/key`, { method: 'POST' });
}

export async function removeAgent(id: string): Promise<void> {
  return apiVoid(`/api/v1/attendance/agents/${id}`, { method: 'DELETE' });
}

/**
 * Queue a command for an agent. The server picks the agent (the device's
 * assigned one, else the last one that reported it, else the only one
 * online) and answers 409 when none is online.
 */
export async function sendCommand(req: {
  type: AgentCommandType;
  deviceId?: string;
  agentId?: string;
  payload?: Record<string, unknown>;
}): Promise<AgentCommand> {
  return apiJson<AgentCommand>('/api/v1/attendance/agents/commands', { method: 'POST', json: req });
}

export async function getCommand(id: string): Promise<AgentCommand> {
  return apiJson<AgentCommand>(`/api/v1/attendance/agents/commands/${id}`);
}

/**
 * Send a command and wait for the agent to finish it. Heartbeats arrive
 * every ~10 s, so the first poll comes after 2 s and then every 2 s.
 * Resolves with the final command (done / failed / expired) or the last
 * state seen when {@code timeoutMs} runs out.
 */
export async function runCommand(
  req: Parameters<typeof sendCommand>[0],
  timeoutMs = 120_000,
  signal?: AbortSignal,
): Promise<AgentCommand> {
  let cmd = await sendCommand(req);
  const deadline = Date.now() + timeoutMs;
  while (cmd.status === 'pending' || cmd.status === 'delivered') {
    if (Date.now() > deadline || signal?.aborted) return cmd;
    await new Promise(r => setTimeout(r, 2000));
    cmd = await getCommand(cmd.id);
  }
  return cmd;
}
