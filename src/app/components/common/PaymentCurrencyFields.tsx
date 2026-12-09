/**
 * v-payment-rate — the currency + exchange-rate part of every Record
 * Payment form (invoice, bill, receipt, encounter, cash advance).
 *
 *   • The currency starts on the company's PRIMARY; the other company
 *     currency (and the document's own, if the company no longer uses
 *     it) can be picked instead. USD, KHR and KRW are payable.
 *   • A payment that is NOT in the primary needs its own exchange rate:
 *     a required "Rate (៛ per $1)" field, prefilled with the document's
 *     saved rate (else the company rate). It is sent as `exchangeRate`;
 *     a primary payment sends none.
 *   • The amount defaults to the outstanding converted into the chosen
 *     currency, and follows currency / rate changes until it is typed.
 *
 * The server converts a payment into its document's currency at the
 * payment's own rate when it has one, else at the document's rate —
 * the same rule {@link PaymentCurrencyState.fromDoc} applies here.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Label } from '../ui/label';
import { NumericInput } from './NumericInput';
import { usePrimaryCurrency } from '../../hooks/usePrimaryCurrency';
import { convertAmount } from '../../utils/currencyMath';
import { formatCurrencyAmount } from '../../utils/format';
import { currencySymbol } from '../../api/currencySettings';

export type PayCurrency = 'USD' | 'KHR' | 'KRW';
const PAYABLE: readonly string[] = ['USD', 'KHR', 'KRW'];
/** Value of one unit, biggest first — names the rate's direction. */
const UNIT_RANK: Record<string, number> = { USD: 3, KRW: 2, KHR: 1 };

/** A rate as "smaller units per 1 bigger unit" (4100, never 0.000244). */
function normRate(r: number | null | undefined): number | null {
  const n = Number(r) || 0;
  if (!(n > 0)) return null;
  return n < 1 ? 1 / n : n;
}

/** The currency a new payment-carrying record starts in: the company's
 *  primary when a payment can be in it (USD, KHR or KRW), else its
 *  secondary, else USD. */
export function defaultPayCurrency(company: { primary: string; secondary: string | null }): PayCurrency {
  for (const c of [company.primary, company.secondary]) {
    if (c && PAYABLE.includes(c)) return c as PayCurrency;
  }
  return 'USD';
}

/** Text for an amount in a currency's own precision ("4100", "12.50"). */
export function amountText(n: number, currency: string): string {
  if (!Number.isFinite(n) || n <= 0) return '';
  return currency === 'KHR' || currency === 'KRW' ? String(Math.round(n)) : n.toFixed(2);
}

export interface PaymentCurrencyState {
  primary: string;
  /** Currencies offered, primary first. One means no picker. */
  options: PayCurrency[];
  currency: PayCurrency;
  setCurrency: (c: PayCurrency) => void;
  /** The chosen currency is not the primary → a rate is required. */
  needsRate: boolean;
  rate: string;
  setRate: (v: string) => void;
  /** "Rate (៛ per $1)". */
  rateLabel: string;
  /** What to send as `exchangeRate`: the rate when needed, else undefined. */
  exchangeRate: number | undefined;
  /** Why Save must wait, or null. */
  rateError: string | null;
  /** An amount in the document's currency, in the chosen payment
   *  currency (null when it cannot be converted). */
  fromDoc: (n: number) => number | null;
  /** One short "≈ …" line for a typed amount: what it settles in the
   *  document's currency, or its value in the primary. */
  equivalent: (amount: number) => string | undefined;
}

export function usePaymentCurrency(opts: {
  /** The document's currency (the outstanding is in it). */
  docCurrency: string | null | undefined;
  /** The document's saved exchange rate, if any. */
  docRate?: number | null;
}): PaymentCurrencyState {
  const ccy = usePrimaryCurrency();
  const docCurrency = (opts.docCurrency || 'USD').toUpperCase();
  const docRate = normRate(opts.docRate);
  const companyRate = normRate(ccy.rate);

  const options = useMemo(() => {
    const out: PayCurrency[] = [];
    for (const c of [ccy.primary, ccy.secondary, docCurrency]) {
      if (c && PAYABLE.includes(c) && !out.includes(c as PayCurrency)) out.push(c as PayCurrency);
    }
    if (out.length === 0) out.push('USD');
    return out;
  }, [ccy.primary, ccy.secondary, docCurrency]);

  const [currency, setCurrencyState] = useState<PayCurrency>(options[0]);
  const chosenByUser = useRef(false);
  // Until the user picks, follow the primary (it can arrive after mount).
  useEffect(() => {
    if (!chosenByUser.current || !options.includes(currency)) setCurrencyState(options[0]);
  }, [options, currency]);
  const setCurrency = (c: PayCurrency) => { chosenByUser.current = true; setCurrencyState(c); };

  const needsRate = currency !== ccy.primary;
  const prefill = docRate ?? companyRate;
  const [rate, setRateState] = useState(prefill ? String(prefill) : '');
  const rateTyped = useRef(false);
  useEffect(() => {
    if (!rateTyped.current) setRateState(prefill ? String(prefill) : '');
  }, [prefill]);
  const setRate = (v: string) => { rateTyped.current = true; setRateState(v); };
  const rateNumber = normRate(Number(rate));

  // Direction of the rate: smaller units per 1 bigger unit.
  const [big, small] = (UNIT_RANK[currency] ?? 0) >= (UNIT_RANK[ccy.primary] ?? 0)
    ? [currency, ccy.primary] : [ccy.primary, currency];
  const rateLabel = `Rate (${currencySymbol(small)} per ${currencySymbol(big)}1)`;

  /** The rate the server will use to turn this payment into the
   *  document's currency: the payment's own when it has one. */
  const settleRate = needsRate ? rateNumber : (docRate ?? companyRate);

  const fromDoc = (n: number) => convertAmount(n, docCurrency, currency, settleRate);
  const equivalent = (amount: number): string | undefined => {
    if (!(amount > 0)) return undefined;
    if (currency !== docCurrency) {
      const v = convertAmount(amount, currency, docCurrency, settleRate);
      return v == null ? undefined : `≈ ${formatCurrencyAmount(v, docCurrency)}`;
    }
    if (needsRate && rateNumber) {
      const v = convertAmount(amount, currency, ccy.primary, rateNumber);
      return v == null ? undefined : `≈ ${formatCurrencyAmount(v, ccy.primary)}`;
    }
    return undefined;
  };

  return {
    primary: ccy.primary,
    options,
    currency,
    setCurrency,
    needsRate,
    rate,
    setRate,
    rateLabel,
    exchangeRate: needsRate && rateNumber ? rateNumber : undefined,
    rateError: needsRate && !rateNumber ? `Enter the exchange rate for a ${currency} payment.` : null,
    fromDoc,
    equivalent,
  };
}

/**
 * The amount field's value, defaulted to `outstanding` (in the
 * document's currency) converted into the chosen payment currency; it
 * follows currency / rate changes until the user types an amount.
 */
export function useDefaultedPaymentAmount(outstanding: number, pay: PaymentCurrencyState): [string, (v: string) => void] {
  const typed = useRef(false);
  const computed = amountText(pay.fromDoc(outstanding) ?? 0, pay.currency);
  const [amount, setAmountState] = useState(computed);
  useEffect(() => {
    if (!typed.current) setAmountState(computed);
  }, [computed]);
  const setAmount = (v: string) => { typed.current = true; setAmountState(v); };
  return [amount, setAmount];
}

/** Currency buttons (hidden when there is only one choice). */
export function PaymentCurrencyButtons({ pay, className }: { pay: PaymentCurrencyState; className?: string }) {
  if (pay.options.length < 2) return null;
  return (
    <div className={`space-y-1.5 ${className ?? ''}`}>
      <Label className="text-xs">Currency</Label>
      <div className={`grid gap-1 ${pay.options.length === 2 ? 'grid-cols-2' : 'grid-cols-3'}`}>
        {pay.options.map(c => (
          <button
            key={c}
            type="button"
            onClick={() => pay.setCurrency(c)}
            className={`px-2 py-2 rounded-md border text-xs font-medium transition-colors ${
              pay.currency === c
                ? 'bg-blue-50 border-blue-300 text-blue-700'
                : 'border-gray-200 hover:bg-gray-50 text-gray-600'
            }`}
          >{c}</button>
        ))}
      </div>
    </div>
  );
}

/** The required rate field, shown only for a non-primary payment. */
export function PaymentRateField({ pay }: { pay: PaymentCurrencyState }) {
  if (!pay.needsRate) return null;
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{pay.rateLabel} *</Label>
      <NumericInput
        decimals={4}
        maxInt={9}
        value={pay.rate}
        onChange={pay.setRate}
        className={pay.rateError ? 'border-red-300' : undefined}
      />
      {pay.rateError && <p className="text-[11px] text-red-600">{pay.rateError}</p>}
    </div>
  );
}

/** "@ 4,100" — a recorded payment's own rate, for history rows. */
export function paymentRateText(rate: number | null | undefined): string | null {
  const r = normRate(rate);
  return r ? `@ ${r.toLocaleString('en-US', { maximumFractionDigits: 4 })}` : null;
}
