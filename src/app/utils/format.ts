/**
 * Common number formatters used across the app.
 *
 * Two flavours by convention:
 *   formatNumber  → "#,###"     for counts, days, hours, indices — no decimals.
 *   formatMoney   → "#,###.00"  for currency amounts — always 2 decimals.
 *
 * Both use the en-US grouping (comma thousands) regardless of the user's
 * locale so payroll / report output is consistent across browsers and
 * Excel exports. Null / undefined / NaN safely render as "0" / "0.00".
 */

/** "1234.5" → "1,234"  ·  null / NaN → "0" */
export function formatNumber(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(Number(n))) return '0';
  return Number(n).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
}

/** "1234.5" → "1,234.50"  ·  null / NaN → "0.00" */
export function formatMoney(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(Number(n))) return '0.00';
  return Number(n).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** "1234.5" → "$1,234.50". Pure convenience for the common case. */
export function formatUSD(n: number | null | undefined): string {
  return `$${formatMoney(n)}`;
}

/**
 * Currency-aware amount formatter. KHR follows the Cambodian convention
 * (whole-riel display, "#,###" — riel doesn't ship in sub-units) while
 * USD and anything else keeps the standard 2-decimal format
 * ("#,###.00"). Returns the bare number — callers add the symbol /
 * currency-code prefix themselves so they keep control over negative
 * sign placement and column alignment.
 */
export function formatMoneyForCurrency(n: number | null | undefined, currency: string): string {
  // v-primary-currency — KRW has no minor unit either (₩1,300, never
  // ₩1,300.00), the same as riel.
  const whole = isWholeUnitCurrency(currency);
  if (n == null || !Number.isFinite(Number(n))) return whole ? '0' : '0.00';
  return Number(n).toLocaleString('en-US', {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  });
}

/** Riel and won are counted in whole units — no decimals on screen. */
export function isWholeUnitCurrency(currency: string | null | undefined): boolean {
  return currency === 'KHR' || currency === 'KRW';
}

/**
 * v-primary-currency — an amount with its currency in front:
 * "$1,234.50", "៛ 20,000", "₩ 1,300", "EUR 9.00". A negative reads
 * "− $55.00" (sign before the symbol), and a value that rounds to zero
 * loses its sign, so float dust never shows as "− $0.00".
 */
export function formatCurrencyAmount(n: number | null | undefined, currency: string | null | undefined): string {
  const cur = currency || 'USD';
  let v = Number(n ?? 0);
  if (!Number.isFinite(v)) v = 0;
  if (Math.abs(v) < (isWholeUnitCurrency(cur) ? 0.5 : 0.005)) v = 0;
  const num = formatMoneyForCurrency(Math.abs(v), cur);
  const body = cur === 'USD' ? `$${num}`
    : cur === 'KHR' ? `៛ ${num}`
    : cur === 'KRW' ? `₩ ${num}`
    : `${cur} ${num}`;
  return v < 0 ? `− ${body}` : body;
}

/**
 * When a notification arrived: "Sep 24, 02:46 PM".
 *
 * The bells used a bare `toLocaleString()`, which renders
 * "9/24/2026, 2:46:33 PM" — a numeric date and seconds nobody reads.
 * This matches the mobile notification list and announcement-detail, so
 * the same event reads the same wherever it is shown.
 *
 * The year appears only when it is not the current one: showing it
 * always is noise, and omitting it always is misleading on an old row.
 */
export function formatNotificationTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return '';
  return when.toLocaleString('en-US', {
    month: 'short',
    day: '2-digit',
    ...(when.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
    hour: '2-digit',
    minute: '2-digit',
  });
}
