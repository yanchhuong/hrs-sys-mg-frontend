/**
 * v-primary-currency — converting an amount between the two currencies
 * a company works in, with the exchange rate saved on the document.
 *
 * The rate on a document is "how many of the smaller unit one of the
 * bigger unit buys": 4100 riel per dollar, 1,400 won per dollar, about
 * 3 riel per won. The currency settings word it as "1 primary =
 * N secondary", so a riel-first company may have typed 0.000244 instead
 * of 4100. Both readings mean the same thing, so a rate under 1 is
 * turned over before use; every real pair of USD / KRW / KHR has a
 * bigger-unit rate above 1, which makes the flip safe.
 *
 * The server does the same in com.hrms.currency.CurrencyConversion;
 * keep the two in step.
 */
import { formatCurrencyAmount, isWholeUnitCurrency } from './format';

/** Value of one unit, biggest first: 1 USD > 1 KRW > 1 KHR. */
const UNIT_RANK: Record<string, number> = { USD: 3, KRW: 2, KHR: 1 };

/** Whether this pair can be converted at all (both codes known). */
export function canConvert(from: string | null | undefined, to: string | null | undefined): boolean {
  if (!from || !to) return false;
  return from === to || (UNIT_RANK[from] != null && UNIT_RANK[to] != null);
}

/**
 * Convert {@code amount} from one currency to another with a document's
 * rate. Same currency returns the amount unchanged. Returns null when it
 * cannot convert: an unknown currency, or no usable rate.
 */
export function convertAmount(
  amount: number,
  from: string | null | undefined,
  to: string | null | undefined,
  rate: number | null | undefined,
): number | null {
  const a = Number(amount) || 0;
  const f = from || 'USD';
  const t = to || 'USD';
  if (f === t) return a;
  const rf = UNIT_RANK[f];
  const rt = UNIT_RANK[t];
  if (rf == null || rt == null) return null;
  let r = Number(rate) || 0;
  if (!(r > 0)) return null;
  if (r < 1) r = 1 / r;
  // Bigger unit → smaller unit multiplies (1 USD → 4100 KHR);
  // smaller → bigger divides.
  return rf > rt ? a * r : a / r;
}

/**
 * v-item-price-in-doc — a catalogue item's price on a document line, in
 * the document's currency. An item priced in another currency converts
 * at the document's rate: at 4,100, a $2.00 item on a riel invoice is
 * ៛ 8,200, not ៛ 2. Riel and won round to the nearest 100 (v-round-100),
 * the rest to cents. Without a usable rate, the item's own number is kept.
 * Pass the company (v-picker-doc-currency) so a document without a rate
 * of its own still converts — see {@link itemPriceForDoc}.
 */
export function itemPriceInDoc(
  price: number | null | undefined,
  itemCurrency: string | null | undefined,
  docCurrency: string | null | undefined,
  docRate: number | string | null | undefined,
  company?: CompanyCurrencyPair | null,
): number {
  return itemPriceForDoc(price, itemCurrency, docCurrency, docRate, company) ?? (Number(price) || 0);
}

/**
 * v-picker-doc-currency — an item's price in a document's currency, as
 * the line will get it; null when there is no rate to convert at. The
 * document's own rate counts only between the company's two currencies
 * (that is the pair its rate field holds); any other pair, or a document
 * with no rate — a riel-only company has none — converts at the company
 * rate (the saved pair, else riel per dollar), as the Items list does.
 * So a $19 item on a riel-only company's invoice is ៛77,900, not ៛19.
 */
export function itemPriceForDoc(
  price: number | null | undefined,
  itemCurrency: string | null | undefined,
  docCurrency: string | null | undefined,
  docRate: number | string | null | undefined,
  company?: CompanyCurrencyPair | null,
): number | null {
  const n = Number(price) || 0;
  const from = itemCurrency || 'USD';
  const to = docCurrency || 'USD';
  if (from === to) return n;
  const own = Number(docRate) || 0;
  const companyPair = !!company?.secondary
    && ((from === company.primary && to === company.secondary)
      || (from === company.secondary && to === company.primary));
  const rate = own > 0 && (!company || companyPair)
    ? own
    : (company ? companyRateBetween(from, to, company) : null);
  const v = convertAmount(n, from, to, rate);
  return v == null ? null : roundConvertedPrice(v, to);
}

/**
 * v-round-100 — a price converted into another currency, as it is
 * charged: riel and won to the nearest 100 (their smallest amount in use;
 * halves away from zero), anything else to the cent. Only for converted
 * amounts: a price typed in riel keeps its own number. Server twin:
 * CurrencyConversion.roundConvertedPrice.
 */
export function roundConvertedPrice(v: number, currency: string | null | undefined): number {
  const n = Number(v) || 0;
  const r = isWholeUnitCurrency(currency || 'USD')
    ? Math.sign(n) * Math.round(Math.abs(n) / 100) * 100
    : Math.sign(n) * Math.round(Math.abs(n) * 100) / 100;
  return r === 0 ? 0 : r;
}

/** Below this an amount is zero for display and "is it paid?" checks:
 *  half a riel / won, half a cent for everything else. */
export function moneyEpsilon(currency: string | null | undefined): number {
  return currency === 'KHR' || currency === 'KRW' ? 0.5 : 0.005;
}

/**
 * The company's other currency, seen from a document's currency: the
 * secondary when the document is in the primary, the primary when it is
 * in the secondary. Null for a one-currency company or a document in a
 * currency the company no longer uses.
 */
export function otherCompanyCurrency(
  docCurrency: string | null | undefined,
  settings: { primaryCurrency: string; secondaryCurrency: string | null } | null | undefined,
): string | null {
  if (!settings || !settings.secondaryCurrency || !docCurrency) return null;
  if (docCurrency === settings.primaryCurrency) return settings.secondaryCurrency;
  if (docCurrency === settings.secondaryCurrency) return settings.primaryCurrency;
  return null;
}

/** The company's currencies, as usePrimaryCurrency returns them. */
export interface CompanyCurrencyPair {
  primary: string;
  secondary: string | null;
  /** 1 primary = N secondary. */
  rate: number | null;
  /** v-single-currency-tenants — riel per dollar from payroll
   *  (payroll_tax_settings.khr_per_usd): dollars ↔ riel convert at it when
   *  the saved pair does not cover them, as the server's reports do. */
  khrPerUsd?: number | null;
}

/** Dollars and riel, either way round. */
function isUsdKhr(a: string, b: string): boolean {
  return (a === 'USD' && b === 'KHR') || (a === 'KHR' && b === 'USD');
}

/**
 * v-single-currency-tenants — the company's rate between two currencies:
 * the saved rate for its own pair, else the payroll rate for dollars ↔
 * riel, else none (a won-only company's dollars stay apart).
 */
export function companyRateBetween(from: string, to: string, company: CompanyCurrencyPair): number | null {
  const pair = [company.primary, company.secondary];
  if (company.rate != null && Number(company.rate) > 0 && pair.includes(from) && pair.includes(to)) {
    return Number(company.rate);
  }
  if (isUsdKhr(from, to) && company.khrPerUsd != null && Number(company.khrPerUsd) > 0) {
    return Number(company.khrPerUsd);
  }
  return null;
}

/**
 * v-primary-currency-everywhere — one amount in the company's primary
 * currency: at the row's own rate when it carries one (a document's
 * saved rate), else at the company rate. Null when it cannot be
 * converted (a currency the company does not use, or no rate).
 */
export function toPrimary(
  amount: number | null | undefined,
  currency: string | null | undefined,
  company: CompanyCurrencyPair,
  rowRate?: number | null,
): number | null {
  const n = Number(amount) || 0;
  const cur = currency || 'USD';
  if (cur === company.primary) return n;
  const rate = rowRate != null && Number(rowRate) > 0
    ? Number(rowRate)
    : companyRateBetween(cur, company.primary, company);
  return convertAmount(n, cur, company.primary, rate);
}

/**
 * v-item-currency-any — an amount in the company's other currency, at
 * the company rate: a riel item priced onto a dollar consignment. Null
 * when the two are not the company's pair or there is no rate. Not
 * rounded.
 */
export function convertAtCompanyRate(
  amount: number | null | undefined,
  from: string | null | undefined,
  to: string | null | undefined,
  company: CompanyCurrencyPair,
): number | null {
  const n = Number(amount) || 0;
  const f = from || 'USD';
  const t = to || 'USD';
  if (f === t) return n;
  return convertAmount(n, f, t, companyRateBetween(f, t, company));
}

/**
 * v-item-currency-switch — a typed item amount (price, cost, a modifier's
 * ±price) when the item's currency chip flips: converted at the company
 * rate, the one the items list shows the item at, so $19 at 4,100 becomes
 * 77900 and back to 19. Riel / won round to the nearest 100 (their
 * smallest note / coin in use; halves away from zero), others to the
 * cent. Blank, unreadable or unconvertible (no rate) text comes back
 * unchanged.
 * Mobile twin: hrs-mobile-app src/lib/currencyMath.ts.
 */
export function switchItemAmountText(
  text: string,
  from: string,
  to: string,
  company: CompanyCurrencyPair,
): string {
  const raw = String(text ?? '').replace(/,/g, '').trim();
  if (!raw || from === to) return text;
  const n = Number(raw);
  if (!Number.isFinite(n)) return text;
  const v = convertAtCompanyRate(n, from, to, company);
  if (v == null) return text;
  return String(roundConvertedPrice(v, to));
}

/** A total in the primary, plus what could not be converted, by currency. */
export interface PrimaryTotal {
  total: number;
  apart: Record<string, number>;
}

/** Money rows added up in the primary (see toPrimary). A row that cannot
 *  be converted is kept apart instead of being added at face value. */
export function rowsInPrimary(
  rows: Iterable<{ amount: number | null | undefined; currency: string | null | undefined; rate?: number | null }>,
  company: CompanyCurrencyPair,
): PrimaryTotal {
  let total = 0;
  const apart: Record<string, number> = {};
  for (const r of rows) {
    const n = Number(r.amount) || 0;
    if (n === 0) continue;
    const c = toPrimary(n, r.currency, company, r.rate);
    if (c == null) {
      const cur = r.currency || 'USD';
      apart[cur] = (apart[cur] ?? 0) + n;
    } else {
      total += c;
    }
  }
  return { total, apart };
}

/**
 * v-primary-currency-everywhere — per-currency sums added up in the
 * company's primary currency at the company rate. A currency the rate
 * cannot reach (one the company does not use, or no rate saved) is kept
 * apart in `apart` instead of being added at face value.
 */
export function totalInPrimary(
  sums: Readonly<Record<string, number | null | undefined>>,
  company: CompanyCurrencyPair,
): PrimaryTotal {
  return rowsInPrimary(Object.entries(sums).map(([currency, amount]) => ({ amount, currency })), company);
}

/**
 * A summary tile's money: the total in the primary currency, and a
 * second line with the same total in the company's other currency
 * ("≈ $78.48") plus anything that could not be converted
 * ("+ ₩ 5,000"). The second line is undefined when there is nothing
 * to add.
 */
export function formatPrimaryTotal(
  t: PrimaryTotal,
  company: CompanyCurrencyPair,
  /** Formats each amount — a card passes compactCurrencyAmount
   *  (utils/compactMoney) so riel reads "៛ 40.5M". */
  fmt: (n: number, currency: string) => string = formatCurrencyAmount,
): { value: string; sub?: string } {
  // Nothing converted (no rate saved), only money kept apart: lead with
  // that money itself — "$205.00", not "៛ 0" over "+ $205.00".
  const apart = Object.entries(t.apart).filter(([cur, n]) => Math.abs(n) >= moneyEpsilon(cur));
  if (Math.abs(t.total) < moneyEpsilon(company.primary) && apart.length > 0) {
    return { value: apart.map(([cur, n]) => fmt(n, cur)).join(' + ') };
  }
  const parts: string[] = [];
  if (company.secondary && Math.abs(t.total) >= moneyEpsilon(company.primary)) {
    const other = convertAmount(t.total, company.primary, company.secondary, company.rate);
    if (other != null) parts.push(`≈ ${fmt(other, company.secondary)}`);
  }
  for (const [cur, n] of Object.entries(t.apart)) parts.push(`+ ${fmt(n, cur)}`);
  return { value: fmt(t.total, company.primary), sub: parts.length ? parts.join(' · ') : undefined };
}

/**
 * Comparator for per-currency rows (table footers, breakdowns): the
 * company's primary first, then its secondary, then the rest A-Z.
 */
export function primaryFirst(company: { primary: string; secondary: string | null }): (a: string, b: string) => number {
  const rank = (c: string) => (c === company.primary ? 0 : c === company.secondary ? 1 : 2);
  return (a, b) => rank(a) - rank(b) || a.localeCompare(b);
}

/** formatPrimaryTotal over per-currency sums. */
export function primaryTotalText(
  sums: Readonly<Record<string, number | null | undefined>>,
  company: CompanyCurrencyPair,
  fmt?: (n: number, currency: string) => string,
): { value: string; sub?: string } {
  return formatPrimaryTotal(totalInPrimary(sums, company), company, fmt);
}

/**
 * "$100.00 · ៛ 20,000" — the dollar and riel payments behind a figure
 * shown in the primary, for a small grey line under it. Undefined when
 * all of the money arrived in the primary (nothing to explain).
 */
export function paymentRailsText(
  usd: number | null | undefined,
  khr: number | null | undefined,
  primary: string,
): string | undefined {
  const u = Number(usd) || 0;
  const k = Number(khr) || 0;
  if (!((u !== 0 && primary !== 'USD') || (k !== 0 && primary !== 'KHR'))) return undefined;
  const parts: string[] = [];
  if (u !== 0) parts.push(formatCurrencyAmount(Math.abs(u), 'USD'));
  if (k !== 0) parts.push(formatCurrencyAmount(Math.abs(k), 'KHR'));
  return parts.join(' · ');
}
