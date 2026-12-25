import {
  decimal,
  multiplyDecimals,
  negateDecimal,
  PACIFICA,
  perpAssetId,
  subtractDecimals,
  VenueRefusedError,
  type ChainId,
  type DecimalString,
  type SignedAccountAction,
  type VenueAccountOverview,
  type VenueAccounts,
  type VenueCredit,
  type VenueNetwork,
  type VenuePositionView,
  type VenueValuePoint,
} from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import { z } from 'zod';
import { liquidationPriceOf, type PacificaApi, type RawPosition } from './api.ts';
import type { PacificaExchange } from './exchange.ts';

export interface PacificaVenueAccountsOptions {
  /** Adapter id, e.g. `pacifica-accounts-testnet`. */
  readonly id: string;
  readonly network: VenueNetwork;
  /** Both made for the same network. */
  readonly api: PacificaApi;
  readonly exchange: PacificaExchange;
}

const ZERO = decimal('0');

const NOTHING: VenueAccountOverview = {
  equity: ZERO,
  withdrawable: ZERO,
  marginUsed: ZERO,
  spotQuote: ZERO,
  positions: [],
  tradingKeys: null,
};

/** What the signer signs here: the operation type and its data. */
const Action = z.object({ type: z.string().min(1), data: z.record(z.string(), z.unknown()) });

/** The question that closes a trading key's approval, and the answer that lets the key trade. */
const LIMIT_CHECK = 'list_agent_ip_whitelist';
const LimitInForce = z.object({
  api_agent_key: z.string(),
  whitelisted_ips: z.array(z.string()).min(1),
  metadata: z.object({ enabled: z.literal(true) }),
});

interface PositionFacts {
  readonly marks: ReadonlyMap<string, DecimalString>;
  readonly leverages: ReadonlyMap<string, number>;
  readonly highest: ReadonlyMap<string, number>;
}

function positionView(raw: RawPosition, mark: DecimalString, leverage: number | null): VenuePositionView {
  const long = raw.side === 'bid';
  const gain = multiplyDecimals(subtractDecimals(mark, raw.entry_price), raw.amount);
  return {
    market: perpAssetId(PACIFICA, raw.symbol),
    side: long ? 'long' : 'short',
    size: raw.amount,
    entryPrice: raw.entry_price,
    value: multiplyDecimals(raw.amount, mark),
    unrealizedPnl: long ? gain : negateDecimal(gain),
    leverage,
    liquidationPrice: liquidationPriceOf(raw),
  };
}

/**
 * The account of a managed wallet on Pacifica (Agents 8-3): one balance in USDC, margin and
 * positions from the public API; account actions the signer signed (a trading key's approval, a
 * withdrawal) posted as they are.
 */
export class PacificaVenueAccounts implements VenueAccounts {
  readonly id: string;
  readonly venue: ChainId = PACIFICA;
  readonly network: VenueNetwork;
  readonly #api: PacificaApi;
  readonly #exchange: PacificaExchange;

  constructor(options: PacificaVenueAccountsOptions) {
    this.id = options.id;
    this.network = options.network;
    this.#api = options.api;
    this.#exchange = options.exchange;
  }

  async overview(account: string): Promise<VenueAccountOverview> {
    const found = await this.#api.account(account);
    if (found === null) return NOTHING;
    const positions = await this.#api.positions(account);
    return {
      equity: found.account_equity,
      withdrawable: found.available_to_withdraw,
      marginUsed: found.total_margin_used,
      spotQuote: ZERO,
      positions: positions.length === 0 ? [] : this.#views(positions, await this.#facts(account)),
      tradingKeys: null,
    };
  }

  async valueHistory(account: string): Promise<readonly VenueValuePoint[]> {
    const points = await this.#api.values(account);
    return points
      .map((p) => ({ at: new Date(p.timestamp), value: p.account_equity }))
      .sort((a, b) => a.at.getTime() - b.at.getTime());
  }

  async deposits(account: string, since: Date): Promise<readonly VenueCredit[]> {
    const events = await this.#api.balanceEvents(account);
    return events
      .filter((e) => e.event_type === 'deposit' && e.created_at >= since.getTime())
      .map((e) => ({ at: new Date(e.created_at), amount: e.amount }))
      .toSorted((a, b) => a.at.getTime() - b.at.getTime());
  }

  async submitAccountAction(signed: SignedAccountAction): Promise<void> {
    const { account, nonce, signature, expiresAfter } = signed;
    const { type, data } = Action.parse(signed.action);
    if (typeof signature !== 'string' || expiresAfter === null) {
      throw new TypeError('Pacifica takes a base58 signature with its expiry');
    }
    const answer = await this.#exchange.submit({
      account,
      type,
      data,
      timestamp: nonce,
      expiryWindow: expiresAfter - nonce,
      signature,
    });
    if (type === LIMIT_CHECK) this.#checkLimit(answer, data.api_agent_key);
  }

  /** A key without its limit would trade from anywhere: the approval fails, and the key never signs. */
  #checkLimit(answer: unknown, key: unknown): void {
    const limit = LimitInForce.safeParse(answer);
    if (!limit.success || limit.data.api_agent_key !== key) {
      throw new VenueRefusedError('rejected', 'the trading key is not limited to the address of this server');
    }
  }

  async #facts(account: string): Promise<PositionFacts> {
    const [prices, settings, markets] = await Promise.all([
      this.#api.prices(),
      this.#api.settings(account),
      this.#api.markets(),
    ]);
    return {
      marks: new Map(prices.map((p) => [p.symbol, p.mark])),
      leverages: new Map([...settings].map(([symbol, s]) => [symbol, s.leverage])),
      highest: new Map(markets.map((m) => [m.symbol, m.max_leverage])),
    };
  }

  #views(positions: readonly RawPosition[], facts: PositionFacts): VenuePositionView[] {
    return positions.map((raw) => {
      const mark = facts.marks.get(raw.symbol);
      if (mark === undefined) throw new ProviderError(this.#exchange.service, 'invalid-response', 'a price is missing');
      return positionView(raw, mark, facts.leverages.get(raw.symbol) ?? facts.highest.get(raw.symbol) ?? null);
    });
  }
}
