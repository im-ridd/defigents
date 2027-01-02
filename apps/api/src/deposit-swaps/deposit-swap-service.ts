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
  SwapFeesHeldResponse,
  SwapProvidersResponse,
  SwapTokenSearchBody,
  SwapTokenSearchResponse,
} from '@defigents/api-contract';
import {
  amount,
  canSwapCoins,
  canSwapThrough,
  decimal,
  DEPOSIT_SWAP_COINS,
  divideDecimals,
  feeToAskBps,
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
  needsExactAmount,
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
import type {
  AgreeOwnSwapResult,
  OpenDepositSwapData,
  OpenDepositSwapResult,
  QuoteDepositSwapResult,
} from '@defigents/jobs';
import { requireRecentReauth, type SessionContext } from '../auth/session.ts';
import type { SessionPolicy } from '../config.ts';
import { InvalidWalletError, NotFoundError, SwapRefusedError } from '../errors.ts';
import { canReceive, isThorchainWallet } from './addresses.ts';
import type { DepositSwapAsker } from './deposit-swap-quoter.ts';
import type { DepositSwapRepository, DepositSwapRow, NewOwnSwap } from './deposit-swap-repository.ts';
import type { SwapTicketTerms } from './own-swap-signer.ts';
import type { OwnSwapsService } from './own-swaps.ts';

/**
 * The Swap page (ADR 0056): the coins, what each service would deliver, whether an address is right for its
 * network, and the opening of a swap. For every account; what the platform keeps and through whom it swaps is chosen
 * by its own one alone. The user's addresses reach a service only when a swap is opened.
 */

const HUNDRED = decimal('100');

/**
 * Deposit addresses that a workspace may ask in a day and never use: each of ours is watched for a month, and the
 * services count the ones they make for us.
 */
export const MAX_UNUSED_SWAPS = 20;
const DAY_MS = 24 * 3_600_000;

export interface DepositSwapServiceDeps {
  readonly asker: DepositSwapAsker;
  readonly logos: (assetIds: readonly string[]) => Promise<ReadonlyMap<string, { readonly logoUrl: string | null }>>;
  readonly repository: Pick<
    DepositSwapRepository,
    | 'add'
    | 'coins'
    | 'recent'
    | 'keepBps'
    | 'chooseKeepBps'
    | 'feeWallets'
    | 'chooseFeeAccount'
    | 'providersOff'
    | 'chooseProvider'
    | 'referral'
    | 'unusedSince'
  >;
  /** The swaps through addresses of ours (ADR 0063). */
  readonly own: Pick<OwnSwapsService, 'gasWallet' | 'open' | 'ready' | 'refillOf' | 'takes'>;
  /** The workspaces an account owns. */
  readonly ownWorkspaces: (userId: string) => Promise<readonly string[]>;
  /** The same for the platform's own account; undefined for anybody else. */
  readonly operatorWorkspaces: (userId: string) => Promise<readonly string[] | undefined>;
  /** Writes a platform event into the audit of those workspaces. */
  readonly audit: (userId: string, tenantIds: readonly string[], event: AuditEvent) => Promise<void>;
  readonly policy: SessionPolicy;
  readonly now?: () => Date;
}

/** What a swap opened now pays us, and where a service sends it. */
interface ChargedFee {
  readonly keepBps: number;
  readonly feeTo: string | null;
  /** The same for THORChain, which pays on its own network alone. */
  readonly feeToOnThorchain: string | null;
}
const NO_FEE: ChargedFee = { keepBps: 0, feeTo: null, feeToOnThorchain: null };

const THORCHAIN = 'thorchain';

/** What a service is told of our fee. */
const feeAt = (
  { keepBps, feeTo, feeToOnThorchain }: ChargedFee,
  provider: string,
): Pick<OpenDepositSwapData, 'keepBps' | 'feeTo'> => ({
  keepBps,
  feeTo: provider === THORCHAIN ? feeToOnThorchain : feeTo,
});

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

type Agreed = Extract<AgreeOwnSwapResult, { status: 'agreed' }>;

/** What the signer may let go to us out of a swap of `sold`, and where the fee goes. */
function sharesOf(sold: bigint, keeps: NewOwnSwap['keeps']): Pick<SwapTicketTerms, 'feeBps' | 'feeTo' | 'repayBps'> {
  if (keeps === null) return { feeBps: 0, feeTo: null, repayBps: 0 };
  const { to, feeTo } = keeps;
  const [gas, fee] = [BigInt(keeps.gas), BigInt(keeps.fee)];
  if (feeTo === null) return { feeBps: keptShareBps(sold, gas + fee), feeTo: to, repayBps: 0 };
  return { feeBps: keptShareBps(sold, fee), feeTo, repayBps: keptShareBps(sold, gas) };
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
    exactAmount: needsExactAmount(provider),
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
    const own = await this.#deps.ownWorkspaces(session.userId);
    if (!own.includes(tenantId)) throw new NotFoundError('Workspace not found');
    return { tenantId, userId: session.userId };
  }

  /**
   * The services not to be used: those turned off, and THORChain while our fee has no account there: it would be the
   * cheapest only because it does not pay us.
   */
  async #off(): Promise<readonly string[]> {
    const [off, { keepBps, feeToOnThorchain }] = await Promise.all([
      this.#deps.repository.providersOff(),
      this.#charged(),
    ]);
    const cannotPay = keepBps > 0 && feeToOnThorchain === null;
    return cannotPay && !off.includes(THORCHAIN) ? [...off, THORCHAIN] : off;
  }

  /** The coins, with what an address of ours can take while the signer is ready, and the services not to be used. */
  async #catalogue(): Promise<{ readonly coins: readonly SwapCoin[]; readonly off: readonly string[] }> {
    const { own, repository } = this.#deps;
    const [saved, off, ready] = await Promise.all([repository.coins(), this.#off(), own.ready()]);
    return { coins: ready ? saved.map((coin) => withOwnSwaps(coin, off)) : saved, off };
  }

  async coins(): Promise<DepositSwapCoinsResponse> {
    const { coins, off } = await this.#catalogue();
    const logos = await this.#deps.logos(coins.map((c) => c.asset));
    return {
      coins: coins.map((coin) => coinView(coin, logos.get(coin.asset)?.logoUrl ?? coin.logoUrl, off)),
    };
  }

  /** Tokens besides those coins; the ones already among them are left out. */
  async findTokens(body: SwapTokenSearchBody): Promise<SwapTokenSearchResponse> {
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

  async keepToken(asset: string): Promise<DepositSwapCoinView> {
    await this.#deps.asker.keepToken(asset);
    const { coins, off } = await this.#catalogue();
    const coin = known(coins, asset);
    if (!isOfferedSwapCoin(coin)) throw new SwapRefusedError('Nobody can deliver this coin right now');
    return coinView(coin, coin.logoUrl, off);
  }

  async quote(body: DepositSwapQuoteBody): Promise<DepositSwapQuoteResponse> {
    const { asker } = this.#deps;
    const [{ coins, off }, keepBps] = await Promise.all([this.#catalogue(), this.#quotedBps(body.withFee)]);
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
      const { comesBack, ...told } = quote;
      // What comes back is not a cost: the user has it again when the swap is over.
      const units = (BigInt(quote.expectedBuy) + BigInt(comesBack?.worth ?? 0)).toString();
      const received = { coin: buy, units, price: buyPrice };
      const signed = isSignedRoute(quote.provider);
      const takes = !signed || !quote.opens || (await this.#deps.own.takes(worthOf(sent, received)));
      return {
        ...told,
        comesBack: comesBack?.amount ?? null,
        signed,
        opens: quote.opens && takes,
        cost: costOf(sent, received),
        kept: bpsToPercent(keepBps),
        pricedOnArrival: pricedOnArrival(quote.provider),
        exactAmount: needsExactAmount(quote.provider),
      };
    };
    return {
      routes: await Promise.all(result.quotes.map(routeOf)),
      missing,
      sellPriceUsd: sellPrice,
      buyPriceUsd: buyPrice,
    };
  }

  /** Without an account the services would have nowhere to send it: then nobody is charged, on any route. */
  async #charged(): Promise<ChargedFee> {
    const { repository } = this.#deps;
    const [keepBps, { evm, thorchain }] = await Promise.all([repository.keepBps(), repository.feeWallets()]);
    return evm === undefined ? NO_FEE : { keepBps, feeTo: evm, feeToOnThorchain: thorchain ?? null };
  }

  /** `withFee` is only asked to compare; a quote that does not say has what a swap opened now pays. */
  async #quotedBps(withFee: boolean | undefined): Promise<number> {
    if (withFee === undefined) return (await this.#charged()).keepBps;
    return withFee ? this.#deps.repository.keepBps() : 0;
  }

  async fee(session: SessionContext): Promise<SwapFeeResponse> {
    await this.#operatorOnly(session);
    const { repository } = this.#deps;
    const [keepBps, wallets] = await Promise.all([repository.keepBps(), repository.feeWallets()]);
    return {
      keepBps,
      maxBps: MAX_SWAP_KEEP_BPS,
      account: wallets.evm ?? null,
      solanaAccount: wallets.solana ?? null,
      thorchainAccount: wallets.thorchain ?? null,
    };
  }

  /** What the services that do not send our fee on hold for the wallet it was asked for. */
  async feesHeld(session: SessionContext): Promise<SwapFeesHeldResponse> {
    await this.#operatorOnly(session);
    const { evm } = await this.#deps.repository.feeWallets();
    return evm === undefined ? { services: [] } : this.#deps.asker.feesHeld(evm);
  }

  /**
   * Where our fee goes: one wallet for the EVM networks and the services, from which on the swaps pay it, one of
   * Solana for the swaps there, and one of THORChain for its own.
   */
  async chooseFeeAccount(session: SessionContext, typed: string): Promise<SwapFeeResponse> {
    const workspaces = await this.#operatorOnly(session);
    requireRecentReauth(session, this.#deps.policy, this.#now());
    const { repository, audit } = this.#deps;
    const coins = await repository.coins();
    const { usdcEthereum, usdcSolana } = DEPOSIT_SWAP_COINS;
    const isEvm = canReceive(usdcEthereum.asset, typed, coins);
    if (!isEvm && !isThorchainWallet(typed) && !canReceive(usdcSolana.asset, typed, coins)) {
      throw new InvalidWalletError('Use a wallet address of an EVM network (0x…), of Solana or of THORChain (thor1…)');
    }
    // NEAR Intents names the account of an EVM wallet in lower case; on the others it stays as typed.
    const address = isEvm ? typed.toLowerCase() : typed;
    if (!(await repository.chooseFeeAccount(session.userId, address))) throw new NotFoundError('Not found');
    await audit(session.userId, workspaces, { action: 'deposit_swap.fee_account', data: { address } });
    return this.fee(session);
  }

  /** Holds from the next quote on: a swap already opened pays what it was opened with. */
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

  async checkAddress(body: DepositSwapAddressBody): Promise<DepositSwapAddressResponse> {
    const coins = await this.#deps.repository.coins();
    return { valid: canReceive(known(coins, body.asset).asset, body.address, coins) };
  }

  async list(session: SessionContext, tenantId: string): Promise<DepositSwapsResponse> {
    const ctx = await this.#workspace(session, tenantId);
    const now = this.#now();
    return { swaps: (await this.#deps.repository.recent(ctx)).map((row) => viewOf(row, now)) };
  }

  async #checkUnused(ctx: TenantContext): Promise<void> {
    const since = new Date(this.#now().getTime() - DAY_MS);
    if ((await this.#deps.repository.unusedSince(ctx, since)) >= MAX_UNUSED_SWAPS) {
      throw new SwapRefusedError(
        'Too many deposit addresses were asked and never used: use one, or try again tomorrow',
      );
    }
  }

  /**
   * The address shown is the one saved: checked for its network first, and never changed after. No passkey is asked:
   * nothing of the user's moves until they send it themselves, from a wallet of theirs.
   */
  async open(session: SessionContext, tenantId: string, body: OpenDepositSwapBody): Promise<DepositSwapView> {
    const ctx = await this.#workspace(session, tenantId);
    await this.#checkUnused(ctx);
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
    const fee = feeAt(await this.#charged(), provider);
    const place = { recipient, refundTo, ...fee };
    const asked = { provider, sell: sell.asset, buy: buy.asset, amount: sellAmount, expectedBuy, ...place };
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
      sellAmount: opened.sellAmount,
      appFeeBps: feeToAskBps(provider, fee.keepBps),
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
    await this.#operatorOnly(session);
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
    // Our own coins, turned into the one that pays the gas: no fee on them.
    const place = { recipient: wallet, refundTo: wallet, ...feeAt(NO_FEE, provider) };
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
      ...sharesOf(BigInt(sellAmount), keeps),
    });
    // Until it is saved nobody has seen the address: if this fails nothing can be lost.
    const appFeeBps = keeps === null || BigInt(keeps.fee) === 0n ? 0 : asked.keepBps;
    const swap = { provider, sellAsset: sell, buyAsset: buy, sellAmount, appFeeBps, expectedBuy, minBuy, seconds };
    const place = { recipient, refundTo, depositAddress, depositBefore, reference: id, proof: '{}', referralCode };
    return repository.add(ctx, { ...swap, ...place }, { id, keeps, fromGasWallet, ...times });
  }

  /**
   * What stays out of the swap for us: the gas goes back to the wallet that put it forward, and our fee to the
   * operator's. Without one on that network, or when the fee is not worth a transaction, they go there together.
   */
  async #keeps(
    sell: string,
    { gasKept: gas, feeKept: fee, feeApart }: Pick<Agreed, 'gasKept' | 'feeKept' | 'feeApart'>,
  ): Promise<NewOwnSwap['keeps']> {
    if (BigInt(gas) + BigInt(fee) === 0n) return null;
    const { chainId } = parseAssetId(sell);
    const { own, repository } = this.#deps;
    const [to, wallets] = await Promise.all([own.gasWallet(chainId), repository.feeWallets()]);
    if (to === undefined) return null;
    const operator = chainId.startsWith('solana:') ? wallets.solana : wallets.evm;
    return { gas, fee, to, feeTo: feeApart ? (operator ?? null) : null };
  }
}
