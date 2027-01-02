import {
  decimal,
  depositSwapCoin,
  DepositSwapRefusedError,
  MAX_SWAP_KEEP_BPS,
  type AssetId,
  type DecimalString,
  type DepositSwapCoin,
  type DepositSwapMinimum,
  type DepositSwapQuote,
  type DepositSwapRefusal,
  type DepositSwapRequest,
} from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import type { z } from 'zod';

/** A quote is compared and shown for this long, then asked again: none of the services holds a price for free. */
export const QUOTE_LIFETIME_MS = 60_000;
/** The most that may be asked for as our fee, in basis points: 20%, for a service that keeps half. Some allow less. */
export const MAX_APP_FEE_BPS = 2 * MAX_SWAP_KEEP_BPS;

const BPS = 10_000n;
/** Long runs of letters and digits: addresses, hashes, tokens. They never belong in a log. */
const LONG_WORD = /[0-9a-zA-Z]{20,}/gu;
const MAX_REASON = 160;
const PLAIN_NUMBER = /^\d+(?:\.\d+)?$/u;

/** What is swapped, whoever asks. */
type Swap = Pick<DepositSwapRequest, 'sell' | 'buy' | 'amount'>;

function checkSwap(request: Swap): void {
  if (request.amount <= 0n) throw new DepositSwapRefusedError('rejected', 'Nothing to swap');
  if (request.sell === request.buy) throw new DepositSwapRefusedError('rejected', 'The two coins are the same');
}

/** What every service refuses before anyone is called: nothing to send, the same coin, an odd fee. */
export function checkRequest(request: DepositSwapRequest): void {
  checkSwap(request);
  const { appFeeBps } = request;
  if (!Number.isInteger(appFeeBps) || appFeeBps < 0 || appFeeBps > MAX_APP_FEE_BPS) {
    throw new DepositSwapRefusedError('rejected', 'Our fee must be between 0 and 20%');
  }
}

/** How long the user has to send, once the address is made. */
const SEND_WINDOW_MS = 60 * 60 * 1000;
/** Then the deposit must confirm before the service gives up and refunds: hours, where a block may take one. */
const CONFIRM_WINDOW_MS = 30 * 60 * 1000;
const SLOW_CONFIRM_WINDOW_MS = 3 * 60 * 60 * 1000;
/** Bitcoin and the networks made after it. */
const isSlow = (asset: AssetId): boolean => asset.startsWith('bip122:');

/** Until when an address opened at `now` may be shown, and the deadline to ask the service for. */
export function openingWindow(sell: AssetId, now: number): { depositBefore: number; deadline: number } {
  const depositBefore = now + SEND_WINDOW_MS;
  return {
    depositBefore,
    deadline: depositBefore + (isSlow(sell) ? SLOW_CONFIRM_WINDOW_MS : CONFIRM_WINDOW_MS),
  };
}

/** What a service calls a coin of its list; undefined when it does not have it. */
export type SwapCoinNames = (asset: AssetId) => string | undefined;
type Names<T> = Pick<ReadonlyMap<AssetId, T>, 'get'>;

/** Whether the service has both coins, and they are two. */
export const hasPair = (names: Names<unknown>, sell: AssetId, buy: AssetId): boolean =>
  sell !== buy && names.get(sell) !== undefined && names.get(buy) !== undefined;

/** The names a service gives the two coins; a pair it does not serve is refused. */
export function pairNames<T>(names: Names<T>, request: Pick<Swap, 'sell' | 'buy'>): { sell: T; buy: T } {
  const sell = names.get(request.sell);
  const buy = names.get(request.buy);
  if (sell === undefined || buy === undefined) {
    throw new DepositSwapRefusedError('unsupported', 'The service does not swap this pair');
  }
  return { sell, buy };
}

interface OnNetwork {
  readonly chain: string | number;
}

/** Whether a route between networks has both coins, on two different ones. */
export function crosses(names: ReadonlyMap<AssetId, OnNetwork>, sell: AssetId, buy: AssetId): boolean {
  const [from, to] = [names.get(sell), names.get(buy)];
  return from !== undefined && to !== undefined && from.chain !== to.chain;
}

/** The names a route between networks gives the two coins; anything it does not do is refused. */
export function crossingNames<T extends OnNetwork>(names: ReadonlyMap<AssetId, T>, request: Swap): { sell: T; buy: T } {
  checkSwap(request);
  const pair = pairNames(names, request);
  if (crosses(names, request.sell, request.buy)) return pair;
  throw new DepositSwapRefusedError('unsupported', 'Both coins are on the same network');
}

/** The decimals of a coin, for the services that count in whole coins. */
export function knownCoin(asset: AssetId): DepositSwapCoin {
  const coin = depositSwapCoin(asset);
  if (coin === undefined) throw new DepositSwapRefusedError('unsupported', 'Unknown coin');
  return coin;
}

/** Our fee cannot be taken by a service that has no such setting: the quote would hide a loss. */
export function refuseAppFee(request: DepositSwapRequest): void {
  if (request.appFeeBps > 0) throw new DepositSwapRefusedError('unsupported', 'The service cannot take our fee');
}

/** The amount less `bps`, rounded down. */
export function lessBps(amount: bigint, bps: number): bigint {
  return (amount * (BPS - BigInt(bps))) / BPS;
}

/** A plain decimal in base units; places the coin does not have are dropped, never rounded up. */
export function unitsDown(value: DecimalString, decimals: number): bigint {
  if (value.startsWith('-')) return 0n;
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole + fraction.slice(0, decimals).padEnd(decimals, '0'));
}

/** Base units in an answer; null when there are none, or none yet. */
export function positive(units: string | null | undefined): bigint | null {
  const value = BigInt(units ?? '0');
  return value > 0n ? value : null;
}

/** A refusal with the service's own words, addresses cut out. */
export function refused(
  service: string,
  reason: DepositSwapRefusal,
  words: string,
  minimum?: DepositSwapMinimum,
): DepositSwapRefusedError {
  const safe = words.replaceAll(LONG_WORD, '…').slice(0, MAX_REASON);
  return new DepositSwapRefusedError(reason, `${service}: ${safe}`, { minimum });
}

/** The minimum in base units of the coin sent that `pattern` finds in the service's words, if any. */
export function minimumUnits(words: string, pattern: RegExp): DepositSwapMinimum | undefined {
  const units = pattern.exec(words)?.[1];
  return units === undefined ? undefined : { units: BigInt(units) };
}

/** The first rule whose pattern fits the service's words: the only way some services tell refusals apart. */
export function reasonOf(words: string, rules: readonly (readonly [RegExp, DepositSwapRefusal])[]): DepositSwapRefusal {
  return rules.find(([pattern]) => pattern.test(words))?.[1] ?? 'rejected';
}

/** What the service says the amounts are worth; undefined when it does not know both. */
export function worthOf(
  sent: string | null | undefined,
  received: string | null | undefined,
): DepositSwapQuote['worth'] {
  const [a, b] = [sent, received].map((text) => (text && PLAIN_NUMBER.test(text) ? decimal(text) : undefined));
  return a === undefined || b === undefined ? undefined : { sent: a, received: b };
}

/** The service's answer read with its schema: anything else is an invalid response, never a refusal. */
export function readAnswer<S extends z.ZodType>(service: string, schema: S, body: unknown, what: string): z.infer<S> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ProviderError(service, 'invalid-response', what);
  return parsed.data;
}

/** What the service says it would deliver: a quote for another amount, or for nothing, is not an answer. */
export function checkAmounts(service: string, request: Pick<Swap, 'amount'>, quotedSell: bigint, buy: bigint): void {
  if (quotedSell !== request.amount) throw new ProviderError(service, 'invalid-response', 'quote for another amount');
  if (buy <= 0n) throw new DepositSwapRefusedError('too-small', `${service}: nothing would arrive`);
}
