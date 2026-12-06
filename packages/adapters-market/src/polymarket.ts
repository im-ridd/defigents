import type { DecimalString, MarketMetric, MarketMetricsProvider } from '@defigents/core';
import { systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalText, figure, readJson } from './shared.ts';

/** Open events about the Fed's rates, the soonest first. */
export const POLYMARKET_FED_URL =
  'https://gamma-api.polymarket.com/events?tag_slug=fed-rates&closed=false&order=endDate&ascending=true&limit=20';
/** The event of the next decision: "Fed Decision in December?". */
const DECISION = /^fed decision in /i;

/** Polymarket sends lists as JSON text (`"[\"Yes\", \"No\"]"`), sometimes as arrays. */
const listOf = <T extends z.ZodType>(item: T): z.ZodType<z.output<T>[]> =>
  z.union([z.array(item), z.string().transform((text, ctx) => parseList(text, item, ctx))]);

function parseList<T extends z.ZodType>(text: string, item: T, ctx: z.RefinementCtx): z.output<T>[] {
  try {
    const parsed = z.array(item).safeParse(JSON.parse(text));
    if (parsed.success) return parsed.data;
  } catch {
    // Not JSON: reported below.
  }
  ctx.addIssue({ code: 'custom', message: 'not a list' });
  return z.NEVER;
}

const Market = z.object({
  groupItemTitle: z.string().min(1),
  endDate: z.string().min(10),
  closed: z.boolean(),
  outcomes: listOf(z.string()),
  outcomePrices: listOf(DecimalText),
});
const Event = z.object({ title: z.string(), closed: z.boolean(), markets: z.array(z.unknown()) });
const Answer = z.array(Event);

/** The probability of "Yes" of an open market, with its outcome; nothing for anything else. */
function yesOf(raw: unknown): { subject: string; value: DecimalString } | undefined {
  const market = Market.safeParse(raw);
  if (!market.success || market.data.closed) return undefined;
  const { groupItemTitle, endDate, outcomes, outcomePrices } = market.data;
  const value = outcomePrices[outcomes.indexOf('Yes')];
  return value === undefined ? undefined : { subject: `${endDate.slice(0, 10)}|${groupItemTitle}`, value };
}

export interface PolymarketOptions {
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * What Polymarket's bettors expect of the next Fed decision (ADR 0034): the probability of each
 * outcome (cut, no change, hike), now. Subject `meeting date|outcome`. Public data without a key.
 */
export class PolymarketFed implements MarketMetricsProvider {
  readonly id = 'polymarket-fed';
  readonly #http: HttpClient;
  readonly #clock: Clock;

  constructor(options: PolymarketOptions) {
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  async metrics(): Promise<readonly MarketMetric[]> {
    const events = await readJson(this.#http, POLYMARKET_FED_URL, Answer, 'events');
    const next = events.find((e) => !e.closed && DECISION.test(e.title));
    if (next === undefined) return [];
    const at = this.#clock.now();
    return next.markets.flatMap((raw) => {
      const yes = yesOf(raw);
      return yes === undefined ? [] : [figure('polymarket', 'fed-decision', yes.subject, yes.value, at)];
    });
  }
}
