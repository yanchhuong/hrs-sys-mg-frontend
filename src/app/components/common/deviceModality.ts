import { Fingerprint, ScanFace, CreditCard, Layers, Cpu, Camera, Hand, KeyRound, type LucideIcon } from 'lucide-react';
import type { DeviceType } from '../../api/attendanceDevices';

/**
 * Icon + tint per capture modality. Device types are data now
 * (GET /api/v1/attendance/device-types); the modality is the one fixed
 * axis the UI draws from.
 */
export const MODALITIES: { value: string; label: string; Icon: LucideIcon; tone: string; bg: string }[] = [
  { value: 'fingerprint', label: 'Fingerprint', Icon: Fingerprint, tone: 'text-blue-600',    bg: 'bg-blue-50' },
  { value: 'face',        label: 'Face',        Icon: ScanFace,    tone: 'text-violet-600',  bg: 'bg-violet-50' },
  { value: 'card',        label: 'Card / RFID', Icon: CreditCard,  tone: 'text-amber-600',   bg: 'bg-amber-50' },
  { value: 'hybrid',      label: 'Multi-method', Icon: Layers,     tone: 'text-emerald-600', bg: 'bg-emerald-50' },
  { value: 'camera',      label: 'Camera',      Icon: Camera,      tone: 'text-cyan-700',    bg: 'bg-cyan-50' },
  { value: 'other',       label: 'Other',       Icon: Cpu,         tone: 'text-slate-600',   bg: 'bg-slate-50' },
];

export function modalityMeta(m: string | null | undefined) {
  return MODALITIES.find(x => x.value === m) ?? MODALITIES[MODALITIES.length - 1];
}

/**
 * Drivers the HRMS Device Agent ships with:
 *  - zkteco: ZKTeco fingerprint / face / card terminals (port 4370)
 *  - hikvision: Hikvision face terminals and access cameras (ISAPI, needs the admin password)
 *  - push: cameras and systems that send each scan to the agent
 */
export const KNOWN_DRIVERS = ['zkteco', 'hikvision', 'push'] as const;

export const DRIVER_LABELS: Record<string, string> = {
  zkteco: 'ZKTeco',
  hikvision: 'Hikvision',
  push: 'Sends events',
};

const ZK_DEFAULTS = { transport: 'auto', port: 4370, timeoutMs: 10000 };

/**
 * The four ZKTeco built-ins, used when the server predates V443 and has
 * no /device-types endpoint, so the picker still works. (Such a server
 * only knows ZKTeco devices.)
 */
export const FALLBACK_TYPES: DeviceType[] = (
  [['fingerprint', 'Fingerprint'], ['face', 'Face'], ['card', 'Card / RFID'], ['hybrid', 'Multi-method']] as const
).map(([value, name]) => ({
  id: `builtin-${value}`,
  code: value,
  name,
  modality: value,
  driver: 'zkteco',
  defaultConfig: ZK_DEFAULTS,
  description: null,
  active: true,
  builtIn: true,
  deviceCount: 0,
}));

// ---------------------------------------------------------------- remarks

/** How a scan identified the person, as the device sync writes it in the Remark. */
export const REMARK_METHODS: Record<string, { label: string; Icon: LucideIcon }> = {
  fingerprint: { label: 'Fingerprint', Icon: Fingerprint },
  face: { label: 'Face', Icon: ScanFace },
  card: { label: 'Card', Icon: CreditCard },
  palm: { label: 'Palm', Icon: Hand },
  password: { label: 'PIN', Icon: KeyRound },
  camera: { label: 'Camera', Icon: Camera },
};

export interface DeviceRemark {
  /** fingerprint | face | card | palm | password | camera */
  method: string;
  label: string;
  Icon: LucideIcon;
  /** Device name ('' when the sync didn't know it). */
  device: string;
}

/**
 * Reads a Remark the device sync wrote: "face:Front Door", "fingerprint",
 * "card:Gate B". Anything else (a remark HR typed) gives null.
 */
export function parseDeviceRemark(note: string | null | undefined): DeviceRemark | null {
  if (!note) return null;
  const colon = note.indexOf(':');
  const method = colon < 0 ? note : note.slice(0, colon);
  const meta = Object.prototype.hasOwnProperty.call(REMARK_METHODS, method) ? REMARK_METHODS[method] : undefined;
  if (!meta) return null;
  return { method, label: meta.label, Icon: meta.Icon, device: colon < 0 ? '' : note.slice(colon + 1) };
}

/** Random push token for a camera's address (URL-safe, 32 characters). */
export function newPushToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
