import {
  amount,
  compareDecimals,
  decimal,
  DEPOSIT_SWAP_COINS,
  DepositSwapRefusedError,
  divideDecimals,
  formatUnits,
  multiplyDecimals,
  subtractDecimals,
  type AssetId,
  type DecimalString,
  type DepositSwapQuote,
  type DepositSwapQuoter,
  type DepositSwapRequest,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { checkRequest, knownCoin, pairNames, QUOTE_LIFETIME_MS, refuseAppFee, unitsDown } from './shared.ts';

/** The file of floating rates FixedFloat publishes for every pair (ADR 0056): no key, about 1 MB. */
export const FIXEDFLOAT_RATES = 'https://ff.io/rates/float.xml';

const { btc, eth, sol, ltc, usdtTron, usdcArbitrum, ethArbitrum, usdcEthereum, usdcSolana } = DEPOSIT_SWAP_COINS;
/** Its code for each coin, from the file of 2026-12-26. No Monero. */
const NAMES: ReadonlyMap<AssetId, string> = new Map([
  [btc.asset, 'BTC'],
  [eth.asset, 'ETH'],
  [sol.asset, 'SOL'],
  [ltc.asset, 'LTC'],
  [usdtTron.asset, 'USDTTRC'],
  [usdcArbitrum.asset, 'USDCARBITRUM'],
  [ethArbitrum.asset, 'ETHARBITRUM'],
  [usdcEthereum.asset, 'USDCETH'],
  [usdcSolana.asset, 'USDCSOL'],
]);
const CODES: ReadonlySet<string> = new Set(NAMES.values());
/** One download answers every pair of a round. */
const FILE_LIFETIME_MS = 30_000;
const RATE_DECIMALS = 30;

const TAG = /<(from|to|in|out|tofee|minamount|maxamount)>([^<]*)</gu;
/** Fees and limits are written with the coin's name after the number. */
const NUMBER = /^\d+(?:\.\d+)?/u;

interface Rate {
  /** `buy` coins for `give` coins, before the network fee. */
  readonly give: DecimalString;
  readonly get: DecimalString;
  /** Network fee taken from what is delivered. */
  readonly networkFee: DecimalString;
  readonly min: DecimalString;
  readonly max: DecimalString;
}

type Rates = ReadonlyMap<string, Rate>;

const pairKey = (sell: string, buy: string): string => `${sell}>${buy}`;

function numberOf(text: string | undefined): DecimalString | undefined {
  const match = text === undefined ? null : NUMBER.exec(text.trim());
  return match === null ? undefined : decimal(match[0]);
}

function readRate(tags: ReadonlyMap<string, string>): Rate | undefined {
  const [give, get, min, max] = ['in', 'out', 'minamount', 'maxamount'].map((name) => numberOf(tags.get(name)));
  if (give === undefined || get === undefined || min === undefined || max === undefined) return undefined;
  return { give, get, min, max, networkFee: numberOf(tags.get('tofee')) ?? decimal('0') };
}

/** The rates of the coins we know; a file with none of them is not the file we expect. */
function readRates(service: string, xml: string): Rates {
  const rates = new Map<string, Rate>();
  for (const item of xml.split('<item>').slice(1)) {
    const tags = new Map(Array.from(item.matchAll(TAG), ([, name = '', text = '']) => [name, text] as const));
    const [from = '', to = ''] = [tags.get('from'), tags.get('to')];
    if (!CODES.has(from) || !CODES.has(to)) continue;
    const rate = readRate(tags);
    if (rate === undefined) throw new ProviderError(service, 'invalid-response', 'unreadable rate');
    rates.set(pairKey(from, to), rate);
  }
  if (rates.size === 0) throw new ProviderError(service, 'invalid-response', 'no rates in the file');
  return rates;
}

export interface FixedFloatQuotesOptions {
  readonly id?: string;
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/** Floating rates of FixedFloat from its public file, only to compare: no minimum, no time. */
export class FixedFloatQuotes implements DepositSwapQuoter {
  readonly id: string;
  readonly takesAppFee = false;
  readonly #http: HttpClient;
  readonly #clock: Clock;
  #file: { readonly at: number; readonly rates: Promise<Rates> } | undefined;

  constructor(options: FixedFloatQuotesOptions) {
    this.id = options.id ?? 'fixedfloat';
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  supports(sell: AssetId, buy: AssetId): boolean {
    return sell !== buy && NAMES.has(sell) && NAMES.has(buy);
  }

  /** The file, shared by the quotes of the same round; a failed download is not kept. */
  async #rates(): Promise<Rates> {
    const now = this.#clock.now();
    if (this.#file === undefined || now - this.#file.at >= FILE_LIFETIME_MS) {
      const rates = this.#http.text({ url: FIXEDFLOAT_RATES }).then((xml) => readRates(this.#http.service, xml));
      this.#file = { at: now, rates };
    }
    const file = this.#file;
    try {
      return await file.rates;
    } catch (error) {
      if (this.#file === file) this.#file = undefined;
      throw error;
    }
  }

  async quote(request: DepositSwapRequest): Promise<DepositSwapQuote> {
    checkRequest(request);
    const names = pairNames(NAMES, request);
    refuseAppFee(request);
    const rate = (await this.#rates()).get(pairKey(names.sell, names.buy));
    if (rate === undefined) throw new DepositSwapRefusedError('no-route', 'FixedFloat: the pair is not in its rates');
    const sent = decimal(formatUnits(amount(request.amount, knownCoin(request.sell).decimals)));
    if (compareDecimals(sent, rate.min) < 0)
      throw new DepositSwapRefusedError('too-small', 'FixedFloat: below its minimum');
    if (compareDecimals(sent, rate.max) > 0)
      throw new DepositSwapRefusedError('too-large', 'FixedFloat: above its maximum');
    const gross = divideDecimals(multiplyDecimals(sent, rate.get), rate.give, RATE_DECIMALS);
    if (gross === undefined) throw new ProviderError(this.#http.service, 'invalid-response', 'rate for nothing');
    const expectedBuy = unitsDown(subtractDecimals(gross, rate.networkFee), knownCoin(request.buy).decimals);
    if (expectedBuy <= 0n) throw new DepositSwapRefusedError('too-small', 'FixedFloat: nothing would arrive');
    return {
      provider: this.id,
      sell: request.sell,
      buy: request.buy,
      sellAmount: request.amount,
      expectedBuy,
      minBuy: null,
      appFeeBps: 0,
      seconds: null,
      expiresAt: new Date(this.#clock.now() + QUOTE_LIFETIME_MS),
    };
  }
}
