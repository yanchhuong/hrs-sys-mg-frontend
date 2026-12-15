/**
 * v-item-telegram-single-chat — a company writes to support (the Super
 * Admin reads it under Support Requests).
 */
import { apiJson } from './client';

/** What a request is about; the API refuses any other topic. */
export type SupportTopic = 'item_telegram_chats' | 'general';

export interface SentSupportRequest {
  id: string;
  topic: SupportTopic;
  status: 'open' | 'done';
  createdAt: string;
}

export async function sendSupportRequest(topic: SupportTopic, message: string): Promise<SentSupportRequest> {
  return apiJson<SentSupportRequest>('/api/v1/support-requests', {
    method: 'POST',
    json: { topic, message },
  });
}
