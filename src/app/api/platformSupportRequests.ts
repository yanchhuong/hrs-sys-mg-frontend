/**
 * v-item-telegram-single-chat — Super Admin → Support Requests: every
 * company's messages to support (first use: asking to connect more
 * Telegram chats for items).
 */
import { apiJson, apiVoid } from './client';

export type SupportRequestStatus = 'open' | 'done';

export interface PlatformSupportRequest {
  id: string;
  tenantId: string;
  companyName: string | null;
  companySlug: string | null;
  /** The company's contact details — support follows up by hand. */
  companyPhone: string | null;
  companyEmail: string | null;
  requesterName: string | null;
  requesterEmail: string | null;
  /** The sender's contact number, when their profile has one. */
  requesterPhone: string | null;
  topic: string;
  /** How the topic reads, e.g. "More Telegram chats for items". */
  topicLabel: string;
  message: string;
  status: SupportRequestStatus;
  createdAt: string;
  resolvedAt: string | null;
  resolvedByName: string | null;
}

const BASE = '/api/v1/platform/support-requests';

/** Newest first, up to 200. */
export async function listSupportRequests(status: SupportRequestStatus | 'all'): Promise<PlatformSupportRequest[]> {
  return apiJson<PlatformSupportRequest[]>(`${BASE}?status=${encodeURIComponent(status)}`);
}

/** How many are open — the badge on the Super Admin menu. */
export async function openSupportRequestCount(): Promise<number> {
  const r = await apiJson<{ open?: number } | null>(`${BASE}/summary`);
  return r?.open ?? 0;
}

export async function resolveSupportRequest(id: string): Promise<void> {
  return apiVoid(`${BASE}/${id}/resolve`, { method: 'POST' });
}

export async function reopenSupportRequest(id: string): Promise<void> {
  return apiVoid(`${BASE}/${id}/reopen`, { method: 'POST' });
}
