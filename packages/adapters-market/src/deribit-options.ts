import { optionsGauges, type MarketMetric, type MarketMetricsProvider, type OptionQuote } from '@defigents/core';
import type { HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { figure, readJson, rowsOf } from './shared.ts';
import type { DeribitOptions } from './deribit.ts';

export const DERIBIT_BOOK_URL = 'https://www.deribit.com/api/v2/public/get_book_summary_by_currency';
const CURRENCIES = ['BTC', 'ETH'] as const;
/** Deribit's options expire at 08:00 UTC. */
const EXPIRY_HOUR_UTC = 8;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
/** `BTC-9DEC26-41000-P`: coin, expiry day, month and year, strike (`d` for a decimal point), kind. */
const INSTRUMENT = /^[A-Z]+-(\d{1,2})([A-Z]{3})(\d{2})-(\d+(?:d\d+)?)-([CP])$/;

const Answer = z.object({ result: z.array(z.unknown()) });
const Summary = z.object({
  instrument_name: z.string(),
  mark_iv: z.number().positive(),
  underlying_price: z.number().positive(),
  open_interest: z.number().nonnegative(),
  creation_timestamp: z.number().int().positive(),
});
type Summary = z.infer<typeof Summary>;

/**
 * Deribit's options on BTC and ETH (SM-2h), the market of crypto options: the put/call ratio of the
 * open contracts and the 25-delta skew of the month. One public call per coin; the time is the
 * answer's.
 */
export class DeribitOptionsBook implements MarketMetricsProvider {
  readonly id = 'deribit-options';
  readonly #http: HttpClient;

  constructor(options: DeribitOptions) {
    this.#http = options.http;
  }

  async metrics(): Promise<readonly MarketMetric[]> {
    const out: MarketMetric[] = [];
    for (const currency of CURRENCIES) {
      const url = `${DERIBIT_BOOK_URL}?currency=${currency}&kind=option`;
      const answer = await readJson(this.#http, url, Answer, 'options');
      const rows = rowsOf(answer.result, Summary, this.#http.service, 'options');
      const at = Math.max(...rows.map((r) => r.creation_timestamp));
      const gauges = optionsGauges(
        rows.flatMap((r) => quoteOf(r) ?? []),
        at,
      );
      if (gauges.putCallRatio !== null)
        out.push(figure('deribit', 'put-call-ratio', currency, gauges.putCallRatio, at));
      if (gauges.skew25d !== null) out.push(figure('deribit', 'skew-25d', currency, gauges.skew25d, at));
    }
    return out;
  }
}

function quoteOf(row: Summary): OptionQuote | undefined {
  const match = INSTRUMENT.exec(row.instrument_name);
  if (!match) return undefined;
  const [, day, month, year, strike, kind] = match;
  const monthIndex = MONTHS.indexOf(month ?? '');
  if (monthIndex < 0) return undefined;
  return {
    expiryMs: Date.UTC(2000 + Number(year), monthIndex, Number(day), EXPIRY_HOUR_UTC),
    strike: Number((strike ?? '').replace('d', '.')),
    kind: kind === 'C' ? 'call' : 'put',
    markIv: row.mark_iv,
    underlying: row.underlying_price,
    openInterest: row.open_interest,
  };
}
