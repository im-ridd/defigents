import { randomUUID } from 'node:crypto';
import type {
  DepositSwapAddressBody,
  DepositSwapAddressResponse,
  DepositSwapCoinsResponse,
  DepositSwapCoinView,
  DepositSwapQuoteBody,
  DepositSwapQuoteResponse,
  DepositSwapsResponse,
  DepositSwapStatusView,
  DepositSwapView,
  OpenDepositSwapBody,
  RefillGasBody,
  SwapFeeResponse,
  SwapProvidersResponse,
  SwapTokenSearchBody,
  SwapTokenSearchResponse,
} from '@defigents/api-contract';
import {
  amount,
  canSwapCoins,
  canSwapThrough,
  decimal,
  divideDecimals,
  formatUnits,
  awaitsRest,
  hasDeposit,
  isDepositSwapOver,
  isLateDepositSwap,
  isSignedRoute,
  isOfferedSwapCoin,
  keptShareBps,
  MAX_SWAP_KEEP_BPS,
  multiplyDecimals,
  parseAssetId,
  pricedOnArrival,
  signedRoutesOn,
  SWAP_PROVIDERS,
  swapCostPercent,
  withOwnSwaps,
  type AssetId,
  type DecimalString,
  type DepositSwapCoin,
  type DepositSwapStage,
  type SwapCoin,
} from '@defigents/core';
import type { AuditEvent, TenantContext } from '@defigents/db';
import type { OpenDepositSwapData, OpenDepositSwapResult, QuoteDepositSwapResult } from '@defigents/jobs';
import { requireRecentReauth, type SessionContext } from '../auth/session.ts';
import type { SessionPolicy } from '../config.ts';
import { NotFoundError, SwapRefusedError } from '../errors.ts';
import { canReceive } from './addresses.ts';
import type { DepositSwapAsker } from './deposit-swap-quoter.ts';
import type { DepositSwapRepository, DepositSwapRow, NewOwnSwap } from './deposit-swap-repository.ts';
import type { OwnSwapsService } from './own-swaps.ts';

/**
 * The Swap page (ADR 0056): the coins, what each service would deliver, whether an address is right for its
 * network, and the opening of a swap. Only the platform's own account, and no fee, until a legal opinion says
 * otherwise. The user's addresses reach a service only when a swap is opened.
 */

const HUNDRED = decimal('100');

export interface DepositSwapServiceDeps {
  readonly asker: DepositSwapAsker;
  readonly logos: (assetIds: readonly string[]) => Promise<ReadonlyMap<string, { readonly logoUrl: string | null }>>;
  readonly repository: Pick<
    DepositSwapRepository,
    'add' | 'coins' | 'recent' | 'keepBps' | 'chooseKeepBps' | 'providersOff' | 'chooseProvider' | 'referral'
  >;
  /** The swaps through addresses of ours (ADR 0063). */
  readonly own: Pick<OwnSwapsService, 'gasWallet' | 'open' | 'ready' | 'refillOf' | 'takes'>;
  /** The workspaces of the platform's own account; undefined for anybody else. */
  readonly operatorWorkspaces: (userId: string) => Promise<readonly string[] | undefined>;
  /** Writes a platform event into the audit of those workspaces. */
  readonly audit: (userId: string, tenantIds: readonly string[], event: AuditEvent) => Promise<void>;
  readonly policy: SessionPolicy;
  readonly now?: () => Date;
}

function known(coins: readonly SwapCoin[], asset: string): SwapCoin {
  const coin = coins.find((c) => c.asset === asset);
  if (coin === undefined) throw new SwapRefusedError('This coin cannot be swapped here');
  return coin;
}

/** The two coins, when a service takes one and delivers the other: sent anywhere else, a coin may be lost. */
function swapped(
  coins: readonly SwapCoin[],
  { sell, buy }: { readonly sell: string; readonly buy: string },
): readonly [sell: SwapCoin, buy: SwapCoin] {
  const [from, to] = [known(coins, sell), known(coins, buy)];
  if (!canSwapCoins(from, to)) throw new SwapRefusedError('These two coins cannot be swapped right now');
  return [from, to];
}

/** `off` are the services the operator turned off: for the page they do not exist. */
const coinView = (coin: SwapCoin, logoUrl: string | null, off: readonly string[]): DepositSwapCoinView => ({
  asset: coin.asset,
  chain: parseAssetId(coin.asset).chainId,
  network: coin.network,
  symbol: coin.symbol,
  decimals: coin.decimals,
  logoUrl,
  takenBy: coin.takenBy.filter((provider) => !off.includes(provider)),
  deliveredBy: coin.offeredBy.filter((provider) => !off.includes(provider)),
  verified: coin.verified,
});

/** What the user loses against the market, when both prices were read. */
function costOf(
  sent: { readonly coin: DepositSwapCoin; readonly units: string; readonly price: string | null },
  received: { readonly coin: DepositSwapCoin; readonly units: string; readonly price: string | null },
): string | null {
  const [sell, buy] = [sent, received].map(({ coin, units, price }) =>
    price === null ? undefined : { amount: amount(BigInt(units), coin.decimals), price: decimal(price) },
  );
  if (sell === undefined || buy === undefined) return null;
  return swapCostPercent(sell, buy) ?? null;
}

/** Dollars that a swap is worth, by whichever coin has a price; undefined without any. */
function worthOf(
  sold: { readonly coin: DepositSwapCoin; readonly units: string; readonly price: string | null },
  bought: { readonly coin: DepositSwapCoin; readonly units: string; readonly price: string | null },
): DecimalString | undefined {
  const { coin, units, price } = sold.price === null ? bought : sold;
  if (price === null) return undefined;
  return multiplyDecimals(decimal(formatUnits(amount(BigInt(units), coin.decimals))), decimal(price));
}

const bpsToPercent = (bps: number): string => divideDecimals(decimal(String(bps)), HUNDRED, 2) ?? '0';

type Refusal = Extract<OpenDepositSwapResult, { status: 'refused' }>['reason'];

const REFUSALS: Readonly<Record<Refusal, string>> = {
  unsupported: 'This route cannot be opened from here',
  'too-small': 'This amount is too small to swap',
  'too-large': 'This amount is too large right now',
  'no-route': 'There is no route for this swap right now',
  'fee-too-high': 'The service does not allow a fee this high',
  blocked: 'The service refused one of the addresses',
  rejected: 'The service refused this swap',
  'price-moved': 'The price moved: look at the new quote and confirm again',
};

/** Every service is asked far more often than this. */
const SILENT_MS = 15 * 60_000;

function statusOf({ swap, progress, nextStepAt }: DepositSwapRow, now: Date): DepositSwapStatusView {
  // Both are held to their lists by the database, or by the worker that writes them.
  const stage = progress.stage as DepositSwapStage;
  const { received, refunded, delivered, depositTx, payoutTx, refundTx, seenAt, readAt } = progress;
  const followed = (progress.nextLookAt ?? nextStepAt) !== null;
  return {
    stage,
    over: isDepositSwapOver(stage),
    silent:
      followed &&
      !isDepositSwapOver(stage) &&
      stage !== 'failed' &&
      now.getTime() - (readAt ?? swap.createdAt).getTime() > SILENT_MS,
    late: isLateDepositSwap(stage, seenAt, swap.seconds, now),
    trouble: progress.trouble as DepositSwapStatusView['trouble'],
    received,
    refunded,
    delivered,
    depositTx,
    payoutTx,
    refundTx,
    changedAt: progress.changedAt.toISOString(),
    readAt: readAt?.toISOString() ?? null,
  };
}

function viewOf(saved: DepositSwapRow, now: Date): DepositSwapView {
  const { swap: row, fromGasWallet } = saved;
  const { id, provider, seconds, recipient, refundTo, reference } = row;
  const status = statusOf(saved, now);
  const inTime = now.getTime() < row.depositBefore.getTime() && !hasDeposit(status.stage);
  const open = !fromGasWallet && (inTime || awaitsRest(provider, status.stage));
  return {
    id,
    provider,
    signed: isSignedRoute(provider),
    sell: row.sellAsset,
    buy: row.buyAsset,
    sellAmount: row.sellAmount,
    expectedBuy: row.expectedBuy,
    minBuy: row.minBuy,
    seconds,
    recipient,
    refundTo,
    fromGasWallet,
    pricedOnArrival: pricedOnArrival(provider),
    depositAddress: open ? row.depositAddress : null,
    depositBefore: row.depositBefore.toISOString(),
    reference,
    createdAt: row.createdAt.toISOString(),
    status,
  };
}

export class DepositSwapService {
  readonly #deps: DepositSwapServiceDeps;
  readonly #now: () => Date;

  constructor(deps: DepositSwapServiceDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  async #operatorOnly(session: SessionContext): Promise<readonly string[]> {
    const workspaces = await this.#deps.operatorWorkspaces(session.userId);
    if (workspaces === undefined) throw new NotFoundError('Not found');
    return workspaces;
  }

  async #workspace(session: SessionContext, tenantId: string): Promise<TenantContext> {
    if (!(await this.#operatorOnly(session)).includes(tenantId)) throw new NotFoundError('Workspace not found');
    return { tenantId, userId: session.userId };
  }

  /** The coins, with what an address of ours can take while the signer is ready, and the services turned off. */
  async #catalogue(): Promise<{ readonly coins: readonly SwapCoin[]; readonly off: readonly string[] }> {
    const { own, repository } = this.#deps;
    const [saved, off, ready] = await Promise.all([repository.coins(), repository.providersOff(), own.ready()]);
    return { coins: ready ? saved.map((coin) => withOwnSwaps(coin, off)) : saved, off };
  }

  async coins(session: SessionContext): Promise<DepositSwapCoinsResponse> {
    await this.#operatorOnly(session);
    const { coins, off } = await this.#catalogue();
    const logos = await this.#deps.logos(coins.map((c) => c.asset));
    return {
      coins: coins.map((coin) => coinView(coin, logos.get(coin.asset)?.logoUrl ?? coin.logoUrl, off)),
    };
  }

  /** Tokens besides those coins; the ones already among them are left out. */
  async findTokens(session: SessionContext, body: SwapTokenSearchBody): Promise<SwapTokenSearchResponse> {
    await this.#operatorOnly(session);
    const { asker, repository } = this.#deps;
    const [coins, off, { provider, tokens }] = await Promise.all([
      repository.coins(),
      repository.providersOff(),
      asker.findTokens(body),
    ]);
    if (off.includes(provider)) return { tokens: [] };
    const listed = new Set<string>(coins.filter(isOfferedSwapCoin).map((coin) => coin.asset));
    return {
      tokens: tokens
        .filter(({ asset }) => !listed.has(asset))
        .map((token) => ({
          ...token,
          chain: parseAssetId(token.asset as AssetId).chainId,
          takenBy: [],
          deliveredBy: [provider],
        })),
    };
  }

  async keepToken(session: SessionContext, asset: string): Promise<DepositSwapCoinView> {
    await this.#operatorOnly(session);
    await this.#deps.asker.keepToken(asset);
    const { coins, off } = await this.#catalogue();
    const coin = known(coins, asset);
    if (!isOfferedSwapCoin(coin)) throw new SwapRefusedError('Nobody can deliver this coin right now');
    return coinView(coin, coin.logoUrl, off);
  }

  async quote(session: SessionContext, body: DepositSwapQuoteBody): Promise<DepositSwapQuoteResponse> {
    await this.#operatorOnly(session);
    const { asker, repository } = this.#deps;
    const [{ coins, off }, keepBps] = await Promise.all([this.#catalogue(), body.withFee ? repository.keepBps() : 0]);
    const [sell, buy] = swapped(coins, body);
    // Typed by hand: one that cannot receive is nobody's, and the quote goes without.
    const isGood = body.recipient !== undefined && canReceive(buy.asset, body.recipient, coins);
    const recipient = isGood ? body.recipient : undefined;
    const result = await asker.quote({
      sell: sell.asset,
      buy: buy.asset,
      amount: body.amount,
      keepBps,
      off: [...off],
      recipient,
    });
    const { sellPrice, buyPrice, missing } = result;
    const routeOf = async (
      quote: QuoteDepositSwapResult['quotes'][number],
    ): Promise<DepositSwapQuoteResponse['routes'][number]> => {
      const sent = { coin: sell, units: body.amount, price: sellPrice };
      const received = { coin: buy, units: quote.expectedBuy, price: buyPrice };
      const signed = isSignedRoute(quote.provider);
      const takes = !signed || !quote.opens || (await this.#deps.own.takes(worthOf(sent, received)));
      return {
        ...quote,
        signed,
        opens: quote.opens && takes,
        cost: costOf(sent, received),
        kept: bpsToPercent(keepBps),
        pricedOnArrival: pricedOnArrival(quote.provider),
      };
    };
    return {
      routes: await Promise.all(result.quotes.map(routeOf)),
      missing,
      sellPriceUsd: sellPrice,
      buyPriceUsd: buyPrice,
    };
  }

  async fee(session: SessionContext): Promise<SwapFeeResponse> {
    await this.#operatorOnly(session);
    return { keepBps: await this.#deps.repository.keepBps(), maxBps: MAX_SWAP_KEEP_BPS };
  }

  /** Changes what the quotes with our fee show. A swap still opens without any (ADR 0056, section 7). */
  async chooseFee(session: SessionContext, keepBps: number): Promise<SwapFeeResponse> {
    const workspaces = await this.#operatorOnly(session);
    requireRecentReauth(session, this.#deps.policy, this.#now());
    const { repository, audit } = this.#deps;
    if (!(await repository.chooseKeepBps(session.userId, keepBps))) throw new NotFoundError('Not found');
    await audit(session.userId, workspaces, { action: 'deposit_swap.fee_chosen', data: { keepBps } });
    return this.fee(session);
  }

  /** Every service and route the platform can choose from, and which ones it may use now (ADR 0063). */
  async providers(session: SessionContext): Promise<SwapProvidersResponse> {
    await this.#operatorOnly(session);
    const off = await this.#deps.repository.providersOff();
    return {
      providers: SWAP_PROVIDERS.map((id) => ({ id, signed: isSignedRoute(id), enabled: !off.includes(id) })),
    };
  }

  /**
   * Holds from the next quote on; the swaps already open go on. Turning one off only takes risk away, so it asks
   * for no passkey.
   */
  async chooseProvider(session: SessionContext, provider: string, enabled: boolean): Promise<SwapProvidersResponse> {
    const workspaces = await this.#operatorOnly(session);
    if (!SWAP_PROVIDERS.includes(provider)) throw new NotFoundError('Provider not found');
    if (enabled) requireRecentReauth(session, this.#deps.policy, this.#now());
    const { repository, audit } = this.#deps;
    if (!(await repository.chooseProvider(session.userId, provider, enabled))) throw new NotFoundError('Not found');
    const action = enabled ? 'deposit_swap.provider_on' : 'deposit_swap.provider_off';
    await audit(session.userId, workspaces, { action, target: provider });
    return this.providers(session);
  }

  async checkAddress(session: SessionContext, body: DepositSwapAddressBody): Promise<DepositSwapAddressResponse> {
    await this.#operatorOnly(session);
    const coins = await this.#deps.repository.coins();
    return { valid: canReceive(known(coins, body.asset).asset, body.address, coins) };
  }

  async list(session: SessionContext, tenantId: string): Promise<DepositSwapsResponse> {
    const ctx = await this.#workspace(session, tenantId);
    const now = this.#now();
    return { swaps: (await this.#deps.repository.recent(ctx)).map((row) => viewOf(row, now)) };
  }

  /** The address shown is the one saved: checked for its network first, and never changed after. */
  async open(session: SessionContext, tenantId: string, body: OpenDepositSwapBody): Promise<DepositSwapView> {
    const ctx = await this.#workspace(session, tenantId);
    requireRecentReauth(session, this.#deps.policy, this.#now());
    const { coins, off } = await this.#catalogue();
    const [sell, buy] = swapped(coins, body);
    const { provider, amount: sellAmount, expectedBuy, recipient, refundTo } = body;
    if (!canReceive(buy.asset, recipient, coins)) throw new SwapRefusedError(`Not a valid ${buy.network} address`);
    if (!canReceive(sell.asset, refundTo, coins))
      throw new SwapRefusedError(`Not a valid ${sell.network} refund address`);
    if (off.includes(provider)) {
      throw new SwapRefusedError('This route was just turned off: look at the new quote');
    }
    if (!canSwapThrough(provider, sell, buy)) {
      throw new SwapRefusedError('This route does not swap these two coins now: look at the new quote');
    }
    const asked = { provider, sell: sell.asset, buy: buy.asset, amount: sellAmount, expectedBuy, recipient, refundTo };
    const referralCode = await this.#deps.repository.referral(session.userId, body.referral);
    if (isSignedRoute(provider)) {
      return viewOf(await this.#openOwn(ctx, asked, { fromGasWallet: false, referralCode }), this.#now());
    }
    const opened = await this.#deps.asker.open(asked);
    if (opened.status === 'refused') throw new SwapRefusedError(REFUSALS[opened.reason]);
    if (!canReceive(sell.asset, opened.depositAddress, coins)) {
      throw new SwapRefusedError('The service gave an address that does not fit the network: nothing was opened');
    }
    const row = await this.#deps.repository.add(ctx, {
      provider,
      sellAsset: sell.asset,
      buyAsset: buy.asset,
      sellAmount,
      expectedBuy: opened.expectedBuy,
      minBuy: opened.minBuy,
      seconds: opened.seconds,
      recipient,
      refundTo,
      depositAddress: opened.depositAddress,
      depositBefore: new Date(opened.depositBefore),
      reference: opened.reference,
      proof: opened.proof,
      referralCode,
    });
    return viewOf(row, this.#now());
  }

  /**
   * Turns a token of the gas wallet into the coin that pays the gas (plan S-3e-2b): a swap of ours whose deposit the
   * engine sends from that wallet, and that gives everything back to it.
   */
  async refillGas(session: SessionContext, tenantId: string, body: RefillGasBody): Promise<DepositSwapView> {
    const ctx = await this.#workspace(session, tenantId);
    requireRecentReauth(session, this.#deps.policy, this.#now());
    const { coins, off } = await this.#catalogue();
    const { provider, amount: sellAmount, expectedBuy } = body;
    const sell = known(coins, body.sell);
    const { buy, wallet } = await this.#deps.own.refillOf(sell.asset, BigInt(sellAmount));
    const ours = signedRoutesOn(parseAssetId(buy).chainId).includes(provider) && !off.includes(provider);
    if (!ours || !canSwapThrough(provider, sell, known(coins, buy))) {
      throw new SwapRefusedError('This route cannot do it now: look at the new quote');
    }
    const place = { recipient: wallet, refundTo: wallet };
    const asked = { provider, sell: sell.asset, buy, amount: sellAmount, expectedBuy, ...place };
    return viewOf(await this.#openOwn(ctx, asked, { fromGasWallet: true, referralCode: null }), this.#now());
  }

  /** The same through an address of ours: the price is agreed first, then the signer writes the terms down. */
  async #openOwn(
    ctx: TenantContext,
    asked: OpenDepositSwapData,
    { fromGasWallet, referralCode }: { readonly fromGasWallet: boolean; readonly referralCode: string | null },
  ): Promise<DepositSwapRow> {
    const { asker, own, repository } = this.#deps;
    const agreed = await asker.agreeOwn(asked);
    if (agreed.status === 'refused') throw new SwapRefusedError(REFUSALS[agreed.reason]);
    const { provider, sell, buy, amount: sellAmount, recipient, refundTo } = asked;
    const { expectedBuy, minBuy, seconds } = agreed;
    const id = randomUUID();
    const keeps = await this.#keeps(sell, agreed);
    const { depositAddress, depositBefore, ...times } = await own.open({
      id,
      tenantId: ctx.tenantId,
      chain: parseAssetId(sell).chainId,
      sellAsset: sell,
      buyAsset: buy,
      sellAmount,
      minBuy,
      recipient,
      refundTo,
      feeBps: keeps === null ? 0 : keptShareBps(BigInt(sellAmount), BigInt(keeps.gas) + BigInt(keeps.fee)),
      feeTo: keeps?.to ?? null,
    });
    // Until it is saved nobody has seen the address: if this fails nothing can be lost.
    const swap = { provider, sellAsset: sell, buyAsset: buy, sellAmount, expectedBuy, minBuy, seconds };
    const place = { recipient, refundTo, depositAddress, depositBefore, reference: id, proof: '{}', referralCode };
    return repository.add(ctx, { ...swap, ...place }, { id, keeps, fromGasWallet, ...times });
  }

  /** What stays out of the swap for us: it goes to the wallet that put the gas forward. */
  async #keeps(
    sell: string,
    { gasKept: gas, feeKept: fee }: { readonly gasKept: string; readonly feeKept: string },
  ): Promise<NewOwnSwap['keeps']> {
    if (BigInt(gas) + BigInt(fee) === 0n) return null;
    const to = await this.#deps.own.gasWallet(parseAssetId(sell).chainId);
    return to === undefined ? null : { gas, fee, to };
  }
}
