/**
 * v-compact-riel — short card totals for riel and won.
 *
 * A dollar is about 4,050 riel, so a month's takings in riel run to eight
 * digits: "៛ 40,500,000" crowds a summary card. For KHR and KRW — whole-unit
 * currencies — a card total reads "៛ 40.5M", "៛ 1.5K" instead. Dollars and
 * any other currency keep their exact form ("$1,234.50"): they stay short.
 *
 * Display only. Inputs, documents, receipts and anywhere an exact figure
 * matters keep the full number (utils/currencyMath formatCurrencyAmount).
 *
 * Style matches currencyMath: symbol, space, number; a negative reads
 * "− ៛ 1.5K" (U+2212). Decimals use a point, like every other number in
 * the app ("1.5K", never "1,5K", which would read as fifteen hundred).
 */

const WHOLE_UNIT_SYMBOL: Record<string, string> = { KHR: '៛', KRW: '₩' };

/** K below a million, M below a billion, then B. One decimal at most. */
const UNITS: readonly [number, string][] = [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']];

const MINUS = '−';

/** Whether a total in this currency is shortened on cards. */
export function isCompactCurrency(currency: string | null | undefined): boolean {
  return WHOLE_UNIT_SYMBOL[(currency ?? '').toUpperCase()] != null;
}

function grouped(n: number, digits: number): string {
  return n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** |n| shortened: 950 → "950", 1,500 → "1.5K", 40,500,000 → "40.5M". */
function shorten(abs: number): string {
  const whole = Math.round(abs);
  if (whole < 1000) return String(whole);
  for (let i = 0; i < UNITS.length; i++) {
    const [size, suffix] = UNITS[i];
    if (whole < size) continue;
    const v = Math.round((whole / size) * 10) / 10;
    // 999,950 rounds to "1,000.0K": say "1M" instead.
    if (v >= 1000 && i > 0) {
      const [bigger, biggerSuffix] = UNITS[i - 1];
      const w = Math.round((whole / bigger) * 10) / 10;
      return `${Number.isInteger(w) ? String(w) : w.toFixed(1)}${biggerSuffix}`;
    }
    return `${Number.isInteger(v) ? grouped(v, 0) : grouped(v, 1)}${suffix}`;
  }
  return String(whole);
}

/**
 * The number alone, for a KPI tile whose symbol sits in its label:
 * "40.5M" for riel / won, "1,234.50" for dollars. Signed with "−".
 */
export function compactAmountNumber(n: number | null | undefined, currency: string | null | undefined): string {
  let v = Number(n ?? 0);
  if (!Number.isFinite(v)) v = 0;
  if (isCompactCurrency(currency)) {
    const body = shorten(Math.abs(v));
    return v <= -0.5 ? `${MINUS}${body}` : body;
  }
  const body = grouped(Math.abs(v), 2);
  return v <= -0.005 ? `${MINUS}${body}` : body;
}

/**
 * A card total with its currency: "៛ 40.5M", "₩ 1.2K", and for every other
 * currency the exact amount: "$1,234.50", "EUR 9.00". Negative: "− ៛ 1.5K".
 */
export function compactCurrencyAmount(n: number | null | undefined, currency: string | null | undefined): string {
  const cur = (currency || 'USD').toUpperCase();
  let v = Number(n ?? 0);
  if (!Number.isFinite(v)) v = 0;
  const sym = WHOLE_UNIT_SYMBOL[cur];
  if (sym) {
    const body = `${sym} ${shorten(Math.abs(v))}`;
    return v <= -0.5 ? `${MINUS} ${body}` : body;
  }
  if (Math.abs(v) < 0.005) v = 0;
  const num = grouped(Math.abs(v), 2);
  const body = cur === 'USD' ? `$${num}` : `${cur} ${num}`;
  return v < 0 ? `${MINUS} ${body}` : body;
}
