/**
 * v-ask-once — the app's own asks are put to a person ONE time:
 *
 *   • 'telegram:<userId>' — "Sign in faster next time" (per account);
 *   • 'location' / 'push' — the browser's location and notification
 *     questions (per browser: a site's permission belongs to it).
 *
 * After that the app never raises it again on its own. The person
 * turns it on from Profile → Account → This browser.
 *
 * The 7-day Telegram snooze that came before this still counts: someone
 * who already said "Not now" has been asked, so the update does not ask
 * them again.
 */
export type AskKind = 'location' | 'push' | `telegram:${string}`;

const keyOf = (k: AskKind) => `hrms:asked:${k}`;
const LEGACY_TELEGRAM_KEY = 'hrms:telegramPromptSnoozedUntil';

export function wasAsked(k: AskKind): boolean {
  try {
    if (localStorage.getItem(keyOf(k)) === '1') return true;
    return k.startsWith('telegram:') && localStorage.getItem(LEGACY_TELEGRAM_KEY) != null;
  } catch {
    return false;
  }
}

export function markAsked(k: AskKind): void {
  try { localStorage.setItem(keyOf(k), '1'); } catch { /* best effort */ }
}
