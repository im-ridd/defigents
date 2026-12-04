'use client';

import type { ExchangeRates } from '@defigents/api-contract';
import { createContext, use, useCallback, useMemo, type JSX, type ReactNode } from 'react';
import { api } from '@/lib/api.ts';
import { formatMoney, type Currency, type MoneyStyle } from '@/lib/format.ts';
import { useChoicePreference } from '@/lib/preferences.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

type Rates = Readonly<{ rates: ExchangeRates; ratesDayAgo: ExchangeRates }>;

const RatesContext = createContext<Rates | undefined>(undefined);

/**
 * The workspace's rates for every page (the same request and cache as the home page), so any
 * value of the app follows the currency chosen on the total.
 */
export function MoneyProvider({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  const { tenant } = useSession();
  const tenantId = tenant?.id;
  const load = useCallback(
    () => (tenantId ? api.portfolio(tenantId, { includeHidden: 'false' }) : Promise.resolve(undefined)),
    [tenantId],
  );
  const { data } = useApiData(load, cacheKey('portfolio', tenantId, undefined, false));
  const rates = useMemo(() => (data ? { rates: data.rates, ratesDayAgo: data.ratesDayAgo } : undefined), [data]);
  return <RatesContext value={rates}>{children}</RatesContext>;
}

const CURRENCIES: readonly Currency[] = ['usd', 'eur', 'btc'];
const NEXT: Readonly<Record<Currency, Currency>> = { usd: 'eur', eur: 'btc', btc: 'usd' };
export const CURRENCY_NAMES: Readonly<Record<Currency, string>> = { usd: 'dollars', eur: 'euros', btc: 'bitcoin' };

/**
 * Values in the currency chosen by a click on the total (remembered on this device): dollars, or
 * euros and bitcoin at their rate. A value of the past uses the rate of its moment when known.
 * Without a rate, dollars. Display only: the figures become numbers here, never stored or summed
 * back.
 */
export interface Money {
  /** What the values are shown in (dollars while the chosen rate is missing). */
  readonly currency: Currency;
  /** What a click on the total moves to. */
  readonly next: Currency;
  cycle: () => void;
  /** A dollar value in the currency shown, at `at` (a past moment's rates) or else at today's. */
  convert: (usd: string, at?: ExchangeRates) => number;
  /** A dollar value, formatted in the currency shown. */
  format: (usd: string | null, style?: MoneyStyle) => string;
  /** An amount already in the currency shown. */
  formatAmount: (amount: number, style?: MoneyStyle) => string;
  /** The change over the last day of something worth `usd` now that changed by `changeUsd`. */
  dayChange: (usd: string, changeUsd: string) => { amount: number; pct: number } | null;
}

/** The currency chosen, with the rates of `given` when there are, else the workspace's. */
export function useMoney(given?: Rates): Money {
  const shared = use(RatesContext);
  const data = given ?? shared;
  const [chosen, setChosen] = useChoicePreference<Currency>('total-currency', CURRENCIES, 'usd');
  const now = chosen === 'usd' ? null : (data?.rates[chosen] ?? null);
  const currency: Currency = now === null ? 'usd' : chosen;
  const rateOf = (at: ExchangeRates | undefined): number => {
    if (currency === 'usd') return 1;
    return Number(at?.[currency] ?? now);
  };
  const inCurrency = (usd: number, at?: ExchangeRates): number => usd / rateOf(at);
  const convert = (usd: string, at?: ExchangeRates): number => inCurrency(Number(usd), at);
  const formatAmount = (amount: number, style?: MoneyStyle): string => formatMoney(currency, amount, style);
  return {
    currency,
    next: NEXT[chosen],
    cycle: () => {
      setChosen(NEXT[chosen]);
    },
    convert,
    format: (usd, style) => (usd === null ? '—' : formatAmount(convert(usd), style)),
    formatAmount,
    dayChange: (usd, changeUsd) => {
      const before = inCurrency(Number(usd) - Number(changeUsd), data?.ratesDayAgo);
      const amount = convert(usd) - before;
      return before === 0 ? null : { amount, pct: (amount / before) * 100 };
    },
  };
}
