/**
 * v-payroll-primary-currency — the money rules a payroll run follows.
 *
 * A payroll is made in the company's primary currency. Each employee's
 * salary (base + position + evaluation allowance) is held in its own
 * currency — USD for every salary saved before V438 — and converts into
 * the payroll's currency:
 *   • USD ↔ KHR at the payroll tax rate (Settings → Tax, khrPerUsd), the
 *     rate tax on salary and NSSF already use, so one payslip has one rate;
 *   • any other pair (won) at the company's currency rate, through USD
 *     when no single rate joins the two.
 *
 * Riel and won pay in 100s: every line rounds to the nearest 100 and net
 * pay is the sum of the rounded lines, so a payslip always adds up. Other
 * currencies keep cents, exactly as before.
 *
 * Keep in step with the mobile app (hrs-mobile-app src/utils/payrollMoney.ts).
 */

export interface PayrollRates {
  /** Riel per dollar from the payroll tax settings; 0 / null = unset. */
  khrPerUsd: number | null | undefined;
  /** The company's currency pair (1 primary = rate secondary; a rate
   *  below 1 is read the other way round, as everywhere else). */
  company?: { primary: string; secondary: string | null | undefined; rate: number | null | undefined } | null;
}

/** Bigger unit first: a dollar buys won, won buy riel. */
const UNIT_RANK: Record<string, number> = { USD: 3, KRW: 2, KHR: 1 };

/** Riel and won are paid in whole 100s. */
export function paysInHundreds(currency: string | null | undefined): boolean {
  const c = (currency ?? '').toUpperCase();
  return c === 'KHR' || c === 'KRW';
}

/** A payroll line: riel / won to the nearest 100, others to the cent. */
export function roundPayrollLine(n: number, currency: string | null | undefined): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  if (paysInHundreds(currency)) return Math.round(v / 100) * 100;
  return Math.round(v * 100) / 100;
}

/** Riel per dollar from the payroll settings, or null. */
function payrollKhrRate(r: PayrollRates): number | null {
  const k = Number(r.khrPerUsd);
  return k > 0 ? k : null;
}

/** One hop: `n` from → to with a single rate, or null. */
function hop(n: number, from: string, to: string, r: PayrollRates): number | null {
  if (from === to) return n;
  const rf = UNIT_RANK[from];
  const rt = UNIT_RANK[to];
  if (rf == null || rt == null) return null;
  let rate: number | null = null;
  if ((from === 'USD' && to === 'KHR') || (from === 'KHR' && to === 'USD')) {
    rate = payrollKhrRate(r);
  } else {
    const c = r.company;
    const pair = c && c.secondary ? [c.primary, c.secondary] : null;
    if (pair && pair.includes(from) && pair.includes(to)) {
      const v = Number(c?.rate);
      rate = v > 0 ? (v < 1 ? 1 / v : v) : null;
    }
  }
  if (rate == null) return null;
  // Bigger unit → smaller multiplies ($1 → ៛4,100); smaller → bigger divides.
  return rf > rt ? n * rate : n / rate;
}

/**
 * `n` in `from` expressed in `to`, unrounded; null when no rate reaches.
 * Same currency is the amount itself, so a dollar company paying dollar
 * salaries never needs a rate.
 */
export function payrollConvert(n: number, from: string | null | undefined, to: string | null | undefined, r: PayrollRates): number | null {
  const f = (from || 'USD').toUpperCase();
  const t = (to || 'USD').toUpperCase();
  const v = Number(n) || 0;
  if (f === t) return v;
  const direct = hop(v, f, t, r);
  if (direct != null) return direct;
  // Won ↔ riel usually meet through the dollar.
  if (f !== 'USD' && t !== 'USD') {
    const usd = hop(v, f, 'USD', r);
    return usd == null ? null : hop(usd, 'USD', t, r);
  }
  return null;
}

/** Thrown when a salary's currency cannot reach the payroll's. */
export class PayrollRateError extends Error {}

/** The message a screen shows when a salary cannot convert. */
export function missingRateMessage(from: string, to: string): string {
  const pair = [from, to].sort().join('/');
  return pair === 'KHR/USD'
    ? `Set riel per dollar in Employee Settings → Tax to pay ${from} salaries in ${to}.`
    : `Set a ${from}/${to} rate in Currency settings to pay ${from} salaries in ${to}.`;
}

const SYMBOL: Record<string, string> = { USD: '$', KHR: '៛', KRW: '₩' };

/**
 * A payroll amount in its batch's currency, the web's money style:
 * "$1,234.50", "៛ 2,400,000", "₩ 800,000" (riel and won whole); any
 * other code as itself ("EUR 9.00"). A negative reads "− $5.00".
 */
export function payrollMoney(n: number | null | undefined, currency: string | null | undefined): string {
  const cur = (currency || 'USD').toUpperCase();
  const whole = paysInHundreds(cur);
  let v = Number(n ?? 0);
  if (!Number.isFinite(v)) v = 0;
  if (Math.abs(v) < (whole ? 0.5 : 0.005)) v = 0;
  const digits = whole ? 0 : 2;
  const num = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const body = cur === 'USD' ? `$${num}` : `${SYMBOL[cur] ?? cur} ${num}`;
  return v < 0 ? `− ${body}` : body;
}

/** "$", "៛", "₩" — for a label such as "Basic salary (៛)". */
export function payrollSymbol(currency: string | null | undefined): string {
  const cur = (currency || 'USD').toUpperCase();
  return SYMBOL[cur] ?? cur;
}

/**
 * One figure per currency, never a dollar+riel sum: "$1,200.00 + ៛ 400,000".
 * Empty string when nothing is non-zero.
 */
export function payrollMoneyByCurrency(parts: Array<{ amount: number; currency?: string | null }>): string {
  const by = new Map<string, number>();
  for (const p of parts) {
    const c = (p.currency || 'USD').toUpperCase();
    by.set(c, (by.get(c) ?? 0) + (Number(p.amount) || 0));
  }
  return [...by.entries()].filter(([, v]) => v !== 0).map(([c, v]) => payrollMoney(v, c)).join(' + ');
}
