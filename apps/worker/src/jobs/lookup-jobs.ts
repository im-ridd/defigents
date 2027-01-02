import {
  CURVE_WINDOWS,
  traderAddress,
  type AccountDirectory,
  type ChannelPreviewProvider,
  type NameResolver,
  type PerpAccountReader,
  type SwapFeeHolder,
} from '@defigents/core';
import {
  accountsExistData,
  LOOKUP_JOB,
  resolveNameData,
  traderAccountData,
  type AccountsExistResult,
  type ResolveNameResult,
  type TraderAccountResult,
} from '@defigents/jobs';
import type { Job } from 'bullmq';
import { previewChannel } from './channel-preview.ts';
import { agreeOwnSwap, openDepositSwap, quoteDepositSwap, type DepositSwapServices } from './deposit-swap-quotes.ts';
import { findSwapTokens, keepSwapToken, type SwapTokenSearch } from './swap-coins.ts';
import { swapFeesHeld } from './swap-fees-held.ts';

/** Capabilities that answer a user who is waiting: adding a wallet (ADR 0016), a trader's page, the Swap page. */
export interface LookupServices {
  /** In order of preference: for one name, the first resolver that answers decides. */
  readonly names: readonly NameResolver[];
  readonly directories: readonly AccountDirectory[];
  /** Hyperliquid accounts of traders not followed (their pages, ADR 0032). */
  readonly perpAccounts?: PerpAccountReader | undefined;
  /** The services of the Swap page (ADR 0056). */
  readonly depositSwaps?: DepositSwapServices | undefined;
  /** The tokens that page finds besides its coins. */
  readonly swapTokens?: SwapTokenSearch | undefined;
  /** The ones of them that hold our fee until we withdraw it. */
  readonly swapFeeHolders?: readonly SwapFeeHolder[] | undefined;
  /** The public channels the operator may add to the news (ADR 0066). */
  readonly channels?: ChannelPreviewProvider | undefined;
}

function given<T>(service: T | undefined, name: string): T {
  if (service === undefined) throw new Error(`no ${name}`);
  return service;
}

/**
 * The address a name points to. A resolver that fails hands over to the next one for the same
 * service; when all of them fail, the error propagates (the API then says it could not check).
 */
export async function resolveName(services: LookupServices, name: string): Promise<ResolveNameResult> {
  const resolvers = services.names.filter((resolver) => resolver.supportsName(name));
  if (resolvers.length === 0) return { status: 'unsupported' };
  let failure: unknown;
  for (const resolver of resolvers) {
    try {
      const address = await resolver.resolve(name);
      return address === undefined
        ? { status: 'not-found' }
        : { status: 'resolved', namespace: resolver.namespace, address };
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

/** Whether a Steem/Hive account exists on each chain; `null` where no node answered. */
export async function accountsExist(services: LookupServices, name: string): Promise<AccountsExistResult> {
  const entries = await Promise.all(
    services.directories.map(async (directory) => {
      const exists = await directory.exists(name).catch(() => null);
      return [directory.namespace, exists] as const;
    }),
  );
  return { exists: Object.fromEntries(entries) };
}

/** A trader's Hyperliquid account now: positions and curves, as the followed ones are stored. */
export async function traderAccount(services: LookupServices, address: string): Promise<TraderAccountResult> {
  const reader = services.perpAccounts;
  if (!reader) throw new Error('no perp account reader');
  const trader = traderAddress(address);
  const [account, curves] = await Promise.all([reader.account(trader), reader.curves(trader)]);
  return {
    accountValue: account.accountValue,
    positions: account.positions.map((p) => ({
      asset: p.asset,
      side: p.side,
      size: p.size,
      entryPrice: p.entryPrice ?? null,
      value: p.value,
      unrealizedPnl: p.unrealizedPnl,
      leverage: p.leverage === undefined ? null : String(p.leverage),
      liquidationPrice: p.liquidationPrice ?? null,
    })),
    curves: Object.fromEntries(
      CURVE_WINDOWS.map((w) => [
        w,
        curves[w].map((c): [number, string, string] => [c.time.getTime(), c.accountValue, c.pnl]),
      ]),
    ),
  };
}

/** BullMQ processor of the lookup queue: validates job data at the boundary. */
export function createLookupProcessor(services: LookupServices): (job: Job) => Promise<unknown> {
  return async (job) => {
    switch (job.name) {
      case LOOKUP_JOB.resolveName:
        return resolveName(services, resolveNameData.parse(job.data).name);
      case LOOKUP_JOB.accountsExist:
        return accountsExist(services, accountsExistData.parse(job.data).name);
      case LOOKUP_JOB.traderAccount:
        return traderAccount(services, traderAccountData.parse(job.data).address);
      case LOOKUP_JOB.quoteDepositSwap:
        return quoteDepositSwap(given(services.depositSwaps, 'deposit swap services'), job.data);
      case LOOKUP_JOB.openDepositSwap:
        return openDepositSwap(given(services.depositSwaps, 'deposit swap services'), job.data);
      case LOOKUP_JOB.agreeOwnSwap:
        return agreeOwnSwap(given(services.depositSwaps, 'deposit swap services'), job.data);
      case LOOKUP_JOB.findSwapTokens:
        return findSwapTokens(given(services.swapTokens, 'swap token search'), job.data);
      case LOOKUP_JOB.keepSwapToken:
        return keepSwapToken(given(services.swapTokens, 'swap token search'), job.data);
      case LOOKUP_JOB.swapFeesHeld:
        return swapFeesHeld(given(services.swapFeeHolders, 'swap fee holders'), job.data);
      case LOOKUP_JOB.previewChannel:
        return previewChannel(given(services.channels, 'channel previews'), job.data);
      default:
        throw new Error(`unknown lookup job: ${job.name}`);
    }
  };
}
