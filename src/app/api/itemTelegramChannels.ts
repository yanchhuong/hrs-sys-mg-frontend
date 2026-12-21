import { apiJson, apiVoid } from './client';

/**
 * v-item-telegram-post — Telegram channels and groups the company posts
 * items to (Items → Settings → Telegram), and posting an item there.
 *
 * Linking is the team group's flow: "Add" makes a PENDING row with a short
 * code; the HR bot is added to the channel (as an admin) or group, and
 * `/link <code>` posted there links it. Separate from the team groups:
 * these never receive team activity.
 */
export interface ItemTelegramChannel {
  id: string;
  linked: boolean;
  /** 'channel' | 'group' | 'supergroup'; null while pending. */
  chatType: 'channel' | 'group' | 'supergroup' | null;
  title: string | null;
  linkedAt: string | null;
  lastPostedAt: string | null;
  linkCode: string | null;
  linkCodeExpiresAt: string | null;
}

export interface ItemTelegramChannels {
  /** Whether a bot is on to add: the company's own HR bot, else the shared one. */
  botAvailable: boolean;
  botUsername: string | null;
  /** The bot can tell this user apart in Telegram (Telegram sign-in or the
   *  HR bot linked), so adding it to a channel links the channel in one
   *  tap. Without it the channel's `/link` code is posted by hand. */
  oneTapChannel: boolean;
  /** Connected channels plus pending ones with a live code, oldest first. */
  channels: ItemTelegramChannel[];
  /** v-item-telegram-single-chat — how many chats the company may connect
   *  (channels and groups together); at that many, Add asks support
   *  instead. Null: no limit (an API from before the limit). */
  maxChats: number | null;
}

/** Connected chats only (pending rows are still waiting for their code). */
export function linkedCount(data: ItemTelegramChannels | null | undefined): number {
  return data?.channels.filter((c) => c.linked).length ?? 0;
}

/** True once the company has connected every chat it may. */
export function atChatLimit(data: ItemTelegramChannels | null | undefined): boolean {
  return data?.maxChats != null && linkedCount(data) >= data.maxChats;
}

export interface ItemTelegramPostResult {
  sent: number;
  /** How many photos went with the post. */
  photos: number;
  failed: { channelId: string; title: string | null; error: string }[];
  /** The item's Post count, this one included (a Post counts once it
   *  reached at least one chat). */
  timesPosted: number;
  /** v-item-telegram-post-daily — when the item may post again (the
   *  next midnight, Phnom Penh); null when it may now. */
  nextPostAt: string | null;
}

/** How many times an item was posted, when last, and — when it was
 *  posted today — when it may post again (null: it may now). */
export interface ItemTelegramPostCount {
  times: number;
  lastPostedAt: string | null;
  nextPostAt: string | null;
}

/** v-item-telegram-post-daily — an item posts once a day: true while
 *  today's post locks it (until nextPostAt). */
export function isPostLocked(pc: ItemTelegramPostCount | undefined, now = Date.now()): boolean {
  return !!pc?.nextPostAt && Date.parse(pc.nextPostAt) > now;
}

const BASE = '/api/v1/stock-items/telegram-channels';

export async function listChannels(): Promise<ItemTelegramChannels> {
  const r = await apiJson<Partial<ItemTelegramChannels> | null>(BASE);
  return {
    botAvailable: !!r?.botAvailable,
    botUsername: r?.botUsername ?? null,
    oneTapChannel: !!r?.oneTapChannel,
    channels: r?.channels ?? [],
    maxChats: typeof r?.maxChats === 'number' ? r.maxChats : null,
  };
}

/** A PENDING channel with a `/link` code (valid 24 h); a code still
 *  waiting is handed back instead of a second one. */
export async function addChannel(): Promise<ItemTelegramChannel> {
  return apiJson(BASE, { method: 'POST' });
}

/** A fresh `/link` code for a pending channel. */
export async function newLinkCode(id: string): Promise<ItemTelegramChannel> {
  return apiJson(`${BASE}/${encodeURIComponent(id)}/link-code`, { method: 'POST' });
}

/** Disconnects a channel, or cancels a pending one. */
export async function removeChannel(id: string): Promise<void> {
  return apiVoid(`${BASE}/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/** Posts the item (photos, name, price, description) to the given
 *  connected channels; all of them when `channelIds` is empty. */
export async function postItem(itemId: string, channelIds: string[]): Promise<ItemTelegramPostResult> {
  return apiJson(`/api/v1/stock-items/${encodeURIComponent(itemId)}/telegram-post`, {
    method: 'POST',
    json: { channelIds },
  });
}

/** v-item-telegram-post-count — Post counts by item id; items never
 *  posted are left out. */
export async function listPostCounts(): Promise<Record<string, ItemTelegramPostCount>> {
  const rows = await apiJson<{ itemId: string; times: number; lastPostedAt: string | null; nextPostAt?: string | null }[]>(
    '/api/v1/stock-items/telegram-post-counts');
  const out: Record<string, ItemTelegramPostCount> = {};
  for (const r of rows ?? []) {
    out[r.itemId] = { times: Number(r.times) || 0, lastPostedAt: r.lastPostedAt ?? null, nextPostAt: r.nextPostAt ?? null };
  }
  return out;
}

/** "Channel" / "Group" for a connected chat. */
/**
 * v-item-telegram-no-ask — "Don't show this again" on the Post dialog.
 * Holds the one chat this browser posts to without asking. Kept per chat:
 * connect a different one (or a second) and the dialog asks again.
 */
const NO_ASK_KEY = 'itemTelegram.postWithoutAsking';

/** True when Post goes straight to `chatId` without the dialog. */
export function postsWithoutAsking(chatId: string): boolean {
  try { return localStorage.getItem(NO_ASK_KEY) === chatId; } catch { return false; }
}

/** Whether any chat skips the dialog here (before the list has loaded). */
export function hasNoAskChoice(): boolean {
  try { return !!localStorage.getItem(NO_ASK_KEY); } catch { return false; }
}

/** Post to `chatId` without asking from now on; null asks again. */
export function setPostWithoutAsking(chatId: string | null): void {
  try {
    if (chatId) localStorage.setItem(NO_ASK_KEY, chatId); else localStorage.removeItem(NO_ASK_KEY);
  } catch { /* private mode: the dialog keeps asking */ }
}

export function chatKindLabel(t: ItemTelegramChannel['chatType']): string {
  return t === 'channel' ? 'Channel' : t ? 'Group' : 'Telegram';
}

/** What people paste for a bot — "@MyShopBot", "t.me/MyShopBot",
 *  "https://t.me/MyShopBot" — reduced to "MyShopBot". */
export function normalizeBotUsername(v: string): string {
  return v.trim()
    .replace(/^(https?:\/\/)?(t\.me|telegram\.me)\//i, '')
    .replace(/^@/, '')
    .replace(/[/?#].*$/, '')
    .trim();
}

/** Telegram bot usernames: 5–32 letters, digits or _, ending in "bot". */
export function looksLikeBotUsername(v: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_]{1,28}bot$/i.test(v);
}

/** A BotFather token: "<bot id>:<secret>". */
export function looksLikeBotToken(v: string): boolean {
  return /^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(v.trim());
}
