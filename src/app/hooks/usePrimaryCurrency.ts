/**
 * v-primary-currency-everywhere — which currency a page's totals lead
 * with: the company's primary (USD, KHR or KRW), its secondary when it
 * has one, and the rate between them. Read once per sign-in and shared,
 * so the second page opens with the answer already there.
 *
 * Until the answer arrives (or if it cannot be read) the page totals in
 * USD, as every page did before; `known` tells the two apart.
 */
import { useEffect, useState } from 'react';
import * as currencyApi from '../api/currencySettings';
import { formatCurrencyAmount } from '../utils/format';

export interface PrimaryCurrency {
  primary: string;
  /** Null for a one-currency company. */
  secondary: string | null;
  /** 1 primary = N secondary. */
  rate: number | null;
  /** False while the settings are on their way. */
  known: boolean;
  /** v-single-currency-tenants — riel per dollar from payroll: dollars ↔
   *  riel convert at it when the saved pair does not cover them. */
  khrPerUsd: number | null;
}

const FALLBACK: PrimaryCurrency = { primary: 'USD', secondary: null, rate: null, known: false, khrPerUsd: null };

function fromCompany(c: currencyApi.CompanyCurrencies): PrimaryCurrency {
  return {
    primary: c.primaryCurrency || 'USD',
    secondary: c.secondaryCurrency && c.secondaryCurrency !== c.primaryCurrency ? c.secondaryCurrency : null,
    rate: c.secondaryRate ?? null,
    known: true,
    khrPerUsd: c.khrPerUsd ?? null,
  };
}

export function usePrimaryCurrency(): PrimaryCurrency {
  const [state, setState] = useState<PrimaryCurrency>(FALLBACK);
  useEffect(() => {
    let live = true;
    currencyApi.company()
      .then(c => { if (live) setState(fromCompany(c)); })
      .catch(() => { if (live) setState({ ...FALLBACK, known: true }); });
    const off = currencyApi.onCompanyChange(c => { if (live) setState(fromCompany(c)); });
    return () => { live = false; off(); };
  }, []);
  return state;
}

/**
 * For money that carries no currency of its own (payment plans,
 * bookings, collections): the company's own money, so it reads in the
 * primary currency — "៛ 20,000" at a riel-first company, "$12.50" at a
 * dollar one. Nothing is converted.
 */
export function usePrimaryMoney(): (n: number | null | undefined) => string {
  const { primary } = usePrimaryCurrency();
  return (n) => formatCurrencyAmount(n, primary);
}
