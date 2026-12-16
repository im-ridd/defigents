import type {
  PlaceSwapBody,
  PlaceSwapOrderBody,
  SwapOrderResponse,
  SwapOrdersResponse,
  SwapQuoteBody,
  SwapQuoteResponse,
  SwapTokensResponse,
} from '@defigents/api-contract';
import {
  buyAtPrice,
  coinDecimals,
  compareDecimals,
  decimal,
  SWAP_CHAINS,
  swapValueUsd,
  triggerRoomBps,
  type DecimalString,
  type TriggerPricesProblem,
} from '@defigents/core';
import type { TenantContext } from '@defigents/db';
import type { QuoteSwapData, QuoteSwapResult } from '@defigents/jobs';
import type { SessionContext } from '../auth/session.ts';
import {
  NotFoundError,
  PlatformLimitError,
  SwapNotCancellableError,
  SwapRefusedError,
  WalletPausedError,
  WalletStateError,
} from '../errors.ts';
import type { AgentsAccess } from './agents-access.ts';
import type { AgentsRepository } from './agents-repository.ts';
import type { SwapQuoter } from './swap-quoter.ts';
import { swapOrderView, type SwapsRepository } from './swaps-repository.ts';
import type { EngineWaker } from './trading.ts';

export interface SwapServiceDeps {
  readonly repository: SwapsRepository;
  readonly agents: Pick<AgentsRepository, 'wallet' | 'activation'>;
  readonly access: AgentsAccess;
  readonly quoter: SwapQuoter;
  readonly waker: EngineWaker;
  readonly now?: () => Date;
}

/** The platform's cap on a manual swap (the signer's default, shared with perps, ADR 0042). */
const MAX_SWAP_USD = decimal('500');
/** A one-time mandate lives long enough for the engine to approve and swap, not longer. */
const MANDATE_TTL_MS = 15 * 60_000;
/** A price older than this says too little about what a swap is worth (as the signer counts). */
const PRICE_MAX_AGE_MS = 24 * 3_600_000;
/** Swaps waiting per wallet: the engine does one per chain at a time. */
const MAX_LIVE_SWAPS = 5;
/** Synthetic orders waiting for their price per wallet (3-9). */
const MAX_ARMED_ORDERS = 20;
const DAY_MS = 86_400_000;

const PRICE_PROBLEMS: Record<TriggerPricesProblem, string> = {
  'not-positive': 'Prices must be more than zero',
  'worst-on-wrong-side': 'The worst price must be at or below the trigger to sell, at or above it to buy',
  'too-far': 'The worst price may be at most 10% away from the trigger',
};
const BPS = 10_000n;

type Refused = Extract<QuoteSwapResult, { status: 'refused' }>;

const REFUSALS: Record<Refused['reason'], string> = {
  unsupported: 'Swaps are not available on this network',
  'no-route': 'No route serves this pair right now',
  'insufficient-funds': 'Not enough funds for this swap and its network fee',
  rejected: 'The network would reject this swap',
  'price-moved': 'The price moved: ask for a new quote',
};

type SwapAsk = Pick<QuoteSwapData, 'chain' | 'sell' | 'buy' | 'amount' | 'slippageBps'>;

/**
 * Swaps of managed wallets (Agents 3-8b, ADR 0042). A quote asks the routes through the worker;
 * placing a swap asks for a fresh passkey and writes it with its one-time mandate (the least it
 * gives is the user's worst price): the signer signs that swap and nothing else. The engine carries
 * it out; a cancel is a request it acts on while nothing is on its way.
 */
export class SwapService {
  readonly #deps: SwapServiceDeps;
  readonly #now: () => Date;

  constructor(deps: SwapServiceDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  /** The chains a route serves and the tokens offered there, with their logos and prices. */
  async tokens(session: SessionContext, tenantId: string): Promise<SwapTokensResponse> {
    await this.#deps.access.member(session, tenantId);
    const ids = SWAP_CHAINS.flatMap((c) => c.tokens.map((t) => t.asset));
    const known = await this.#deps.repository.prices(ids, this.#priceSince());
    const names = await this.#deps.repository.chainNames(SWAP_CHAINS.map((c) => c.chain));
    return {
      chains: SWAP_CHAINS.map(({ chain, tokens }) => ({
        chain,
        name: names.get(chain) ?? chain,
        tokens: tokens.map((t) => ({
          asset: t.asset,
          symbol: t.symbol,
          decimals: t.decimals,
          logoUrl: known.get(t.asset)?.logoUrl ?? null,
          priceUsd: known.get(t.asset)?.usd ?? null,
        })),
      })),
    };
  }

  async quote(
    session: SessionContext,
    tenantId: string,
    walletId: string,
    body: SwapQuoteBody,
  ): Promise<SwapQuoteResponse> {
    const ctx = await this.#deps.access.manager(session, tenantId, false);
    const ask = askOf(body);
    const address = await this.#address(ctx, walletId, ask.chain);
    const result = await this.#deps.quoter.quote({ ...ask, wallet: address });
    if (result.status === 'refused') throw new SwapRefusedError(REFUSALS[result.reason]);
    const value = await this.#value(ask, BigInt(result.minBuy));
    return {
      provider: result.provider,
      expectedBuy: result.expectedBuy,
      minBuy: result.minBuy,
      networkFeeInBuy: result.networkFeeInBuy,
      approval: result.approval,
      valueUsd: value ?? null,
      maxSwapUsd: MAX_SWAP_USD,
    };
  }

  async place(
    session: SessionContext,
    tenantId: string,
    walletId: string,
    body: PlaceSwapBody,
  ): Promise<SwapOrderResponse> {
    const ctx = await this.#deps.access.manager(session, tenantId, true);
    const ask = askOf(body);
    await this.#address(ctx, walletId, ask.chain, { unpaused: true });
    const minBuy = BigInt(body.minBuy);
    const quotedBuy = BigInt(body.quotedBuy);
    // One basis point of room: the routes round the least they give down.
    if (minBuy * BPS < quotedBuy * (BPS - BigInt(ask.slippageBps) - 1n)) {
      throw new SwapRefusedError('The least it gives is lower than the slippage you chose allows');
    }
    const value = await this.#withinCaps(ctx, walletId, ask, minBuy, 'live');
    const row = await this.#deps.repository.place(ctx, {
      walletId,
      chain: ask.chain,
      sell: ask.sell,
      buy: ask.buy,
      amount: BigInt(ask.amount),
      minBuy,
      quotedBuy,
      slippageBps: ask.slippageBps,
      expiresAt: new Date(this.#now().getTime() + MANDATE_TTL_MS),
      audit: (swapId, mandateId) => ({
        action: 'agents.trading.swap',
        target: walletId,
        data: {
          swapId,
          mandateId,
          chain: ask.chain,
          sell: ask.sell,
          buy: ask.buy,
          amount: ask.amount,
          minBuy: body.minBuy,
          valueUsd: value,
        },
      }),
    });
    await this.#wake(ctx, walletId);
    return { swap: swapOrderView(row) };
  }

  /**
   * A synthetic order (3-9): written armed with its one-time mandate, whose least-bought comes from
   * the worst price; the engine swaps once the trigger is reached. Asks for a fresh passkey.
   */
  async placeOrder(
    session: SessionContext,
    tenantId: string,
    walletId: string,
    body: PlaceSwapOrderBody,
  ): Promise<SwapOrderResponse> {
    const ctx = await this.#deps.access.manager(session, tenantId, true);
    await this.#address(ctx, walletId, body.chain, { unpaused: true });
    const room = triggerRoomBps(body.kind, decimal(body.triggerPrice), decimal(body.worstPrice));
    if ('problem' in room) throw new SwapRefusedError(PRICE_PROBLEMS[room.problem]);
    const prices = await this.#deps.repository.prices([body.sell, body.buy], this.#priceSince());
    const sellDecimals = prices.get(body.sell)?.decimals ?? coinDecimals(body.sell);
    const buyDecimals = prices.get(body.buy)?.decimals ?? coinDecimals(body.buy);
    if (sellDecimals === undefined || buyDecimals === undefined) {
      throw new SwapRefusedError('One of these tokens is not known yet: swap it once before placing an order');
    }
    const sell = { units: BigInt(body.amount), decimals: sellDecimals };
    const minBuy = buyAtPrice(body.kind, sell, buyDecimals, decimal(body.worstPrice), 'up');
    const atTrigger = buyAtPrice(body.kind, sell, buyDecimals, decimal(body.triggerPrice), 'down');
    if (minBuy <= 0n) throw new SwapRefusedError('The amount is too small for this price');
    const ask: SwapAsk = {
      chain: body.chain,
      sell: body.sell,
      buy: body.buy,
      amount: body.amount,
      slippageBps: room.bps,
    };
    const value = await this.#withinCaps(ctx, walletId, ask, minBuy, 'armed');
    const row = await this.#deps.repository.place(ctx, {
      walletId,
      chain: body.chain,
      sell: body.sell,
      buy: body.buy,
      amount: sell.units,
      minBuy,
      quotedBuy: atTrigger > minBuy ? atTrigger : minBuy,
      slippageBps: room.bps,
      expiresAt: new Date(this.#now().getTime() + body.days * DAY_MS),
      order: { kind: body.kind, triggerPrice: decimal(body.triggerPrice), worstPrice: decimal(body.worstPrice) },
      audit: (swapId, mandateId) => ({
        action: 'agents.trading.swap-order',
        target: walletId,
        data: {
          swapId,
          mandateId,
          chain: body.chain,
          sell: body.sell,
          buy: body.buy,
          amount: body.amount,
          kind: body.kind,
          triggerPrice: body.triggerPrice,
          worstPrice: body.worstPrice,
          days: body.days,
          valueUsd: value,
        },
      }),
    });
    await this.#wake(ctx, walletId);
    return { swap: swapOrderView(row) };
  }

  async list(session: SessionContext, tenantId: string, walletId: string): Promise<SwapOrdersResponse> {
    await this.#deps.access.member(session, tenantId);
    const ctx = { tenantId, userId: session.userId };
    await this.#wallet(ctx, walletId);
    const rows = await this.#deps.repository.list(ctx, walletId);
    return { swaps: rows.map(swapOrderView) };
  }

  /** Reduces risk: no passkey, allowed while paused. */
  async cancel(
    session: SessionContext,
    tenantId: string,
    walletId: string,
    swapId: string,
  ): Promise<SwapOrderResponse> {
    const ctx = await this.#deps.access.manager(session, tenantId, false);
    await this.#wallet(ctx, walletId);
    const row = await this.#deps.repository.requestCancel(ctx, walletId, swapId, {
      action: 'agents.trading.swap-cancel',
      target: walletId,
      data: { swapId },
    });
    if (row) {
      await this.#wake(ctx, walletId);
      return { swap: swapOrderView(row) };
    }
    if (!(await this.#deps.repository.swap(ctx, walletId, swapId))) throw new NotFoundError('Swap not found');
    throw new SwapNotCancellableError();
  }

  /** The swap's value in USD, refused above the cap, without a price, or with too many waiting. */
  async #withinCaps(
    ctx: TenantContext,
    walletId: string,
    ask: SwapAsk,
    minBuy: bigint,
    queue: 'live' | 'armed',
  ): Promise<DecimalString> {
    const value = await this.#value(ask, minBuy);
    if (value === undefined) {
      throw new SwapRefusedError('This swap cannot be valued in USD: one of its assets needs a price');
    }
    if (compareDecimals(value, MAX_SWAP_USD) > 0) {
      throw new PlatformLimitError(`A swap may be worth at most ${MAX_SWAP_USD} USD for now`);
    }
    if (queue === 'live' && (await this.#deps.repository.live(ctx, walletId)) >= MAX_LIVE_SWAPS) {
      throw new PlatformLimitError('Too many swaps of this wallet are under way: wait for them to finish');
    }
    if (queue === 'armed' && (await this.#deps.repository.armed(ctx, walletId)) >= MAX_ARMED_ORDERS) {
      throw new PlatformLimitError(`A wallet may have at most ${String(MAX_ARMED_ORDERS)} orders waiting`);
    }
    return value;
  }

  /** What the swap is worth in USD: the larger of what it sells and the least it buys. */
  async #value(ask: SwapAsk, minBuy: bigint): Promise<DecimalString | undefined> {
    const prices = await this.#deps.repository.prices([ask.sell, ask.buy], this.#priceSince());
    const side = (asset: string, units: bigint) => ({
      asset,
      amount: units,
      decimals: prices.get(asset)?.decimals,
      usd: prices.get(asset)?.usd,
    });
    return swapValueUsd(side(ask.sell, BigInt(ask.amount)), side(ask.buy, minBuy));
  }

  #priceSince(): Date {
    return new Date(this.#now().getTime() - PRICE_MAX_AGE_MS);
  }

  async #wake(ctx: TenantContext, walletId: string): Promise<void> {
    // The engine finds the swap on its own within seconds: a lost wake-up only delays it.
    await this.#deps.waker.wake({ tenantId: ctx.tenantId, walletId }).catch(() => undefined);
  }

  async #wallet(ctx: TenantContext, walletId: string) {
    const row = await this.#deps.agents.wallet(ctx, walletId);
    if (!row) throw new NotFoundError('Wallet not found');
    if (row.state !== 'active') throw new WalletStateError('This wallet is not active yet');
    return row;
  }

  /** The wallet's address on the chain of the swap. */
  async #address(
    ctx: TenantContext,
    walletId: string,
    chain: string,
    options: { unpaused?: boolean } = {},
  ): Promise<string> {
    const row = await this.#wallet(ctx, walletId);
    const address = chain.startsWith('solana:') ? row.solanaAddress : row.evmAddress?.toLowerCase();
    if (!address) throw new WalletStateError('This wallet has no address on this network');
    if (options.unpaused) {
      const activation = await this.#deps.agents.activation(ctx);
      if (row.pausedAt || activation?.pausedAt) throw new WalletPausedError('This wallet is paused: resume it to swap');
    }
    return address;
  }
}

function askOf(body: SwapQuoteBody | PlaceSwapBody): SwapAsk {
  return {
    chain: body.chain,
    sell: body.sell,
    buy: body.buy,
    amount: body.amount,
    slippageBps: body.slippageBps,
  };
}
