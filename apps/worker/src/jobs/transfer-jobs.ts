import {
  assetId,
  parseAssetId,
  type ArchMoneyProvider,
  type ChainId,
  type TransferProvider,
  type TransferStatus,
  type VenueAccounts,
  type VenueAdapter,
  type VenueCandles,
  type VenueCalls,
} from '@defigents/core';
import {
  AGENTS_JOB,
  balancesChangedData,
  broadcastTransferData,
  prepareTransferData,
  trackTransferData,
  type BroadcastTransferResult,
  type PrepareTransferResult,
  type TrackTransferData,
} from '@defigents/jobs';
import type { Job } from 'bullmq';
import { runArchStep } from './arch-jobs.ts';
import { firstAnswer } from './chain-answer.ts';
import type { LiveWallets } from './live-wallets.ts';
import { prepareOwnStep, readHoldings, type OwnSwapJobDeps } from './own-swap-jobs.ts';
import { chainTransactionStatus, prepareSwap, quoteSwap, type SwapJobDeps } from './swap-jobs.ts';
import { FIRST_ARRIVAL_LOOK_MS, trackArrival, type VenueArrivalDeps, type VenueMoveStore } from './venue-arrivals.ts';
import { readVenueAccount, readVenueCandles, readVenueMarkets, submitVenueAction } from './venue-account-jobs.ts';
import { prepareVenueMove } from './venue-move-jobs.ts';

/**
 * Transfers of managed wallets (Agents 2, ADR 0039) on the worker's side: it holds the RPC keys, so
 * it builds and simulates what the API asks, broadcasts what the signer signed, and follows the
 * transaction until it is final. It never signs.
 */

/** A sent operation, as the worker follows it. */
export interface SentOperation {
  readonly kind: AgentOperationKind;
  readonly chainId: ChainId;
  readonly txHash: string;
  readonly sentAt: Date;
}

export interface OperationRef {
  readonly tenantId: string;
  readonly operationId: string;
}

export interface OperationStore {
  /** The operation while it is `sent`; undefined once final (or unknown). */
  sent(ref: OperationRef): Promise<SentOperation | undefined>;
  finish(ref: OperationRef, status: Exclude<TransferStatus, 'pending'>): Promise<void>;
}

/** A transfer, or USDC to a venue or back; most venues pay a withdrawal themselves, without one of ours to follow. */
type AgentOperationKind = 'transfer' | 'venue-deposit' | 'venue-withdraw';

export interface TransferJobDeps {
  readonly providers: readonly TransferProvider[];
  readonly store: OperationStore;
  /** Schedules the next round of following an operation. */
  readonly schedule: (data: TrackTransferData, delayMs: number) => Promise<void>;
  /** Starts looking for USDC on the other side, once its transaction is final on chain (ADR 0052). */
  readonly scheduleArrival: VenueArrivalDeps['scheduleArrival'];
  /** Fresh balances and history for the workspace once a transfer landed. */
  readonly refresh: (tenantId: string) => Promise<void>;
}

type OwnSwapReads = Omit<OwnSwapJobDeps, 'routes' | 'transfers'>;

export interface AgentsJobDeps extends TransferJobDeps {
  /** Accounts on venues (Agents 3-5), one adapter per venue and network. */
  readonly venueAccounts: readonly VenueAccounts[];
  /** Venues' markets (Agents 3-6b), one adapter per venue and network. */
  readonly venues: readonly VenueAdapter[];
  /** Venues' candles (Agents 3-10c), one adapter per venue and network. */
  readonly venueCandles: readonly VenueCandles[];
  /** Venues reached through their own program (Agents 8-3, 9-4). */
  readonly venueCalls: readonly VenueCalls[];
  /** The money of a wallet on Arch (Agents 9-6a). */
  readonly arch: ArchMoneyProvider;
  /** Swap routes and the chains' calls (Agents 3-8). */
  readonly swaps: Omit<SwapJobDeps, 'transfers'>;
  /** Swaps through addresses of ours (ADR 0063); undefined where the price of gas is not known. */
  readonly ownSwaps: OwnSwapReads | undefined;
  /** The managed wallets whose page is open (ADR 0052). */
  readonly liveWallets: Pick<LiveWallets, 'look'>;
  /** USDC on its way to a venue or back (ADR 0052). */
  readonly moves: VenueMoveStore;
  readonly readHistoryNow: VenueArrivalDeps['readHistoryNow'];
}

/** Five seconds, doubling, at most two minutes between two looks at a pending transaction. */
const FIRST_DELAY_MS = 5000;
const MAX_DELAY_MS = 120_000;
/** Past this the operation stays `sent`: about four hours of looking. */
const MAX_ROUNDS = 120;

export function trackDelay(round: number): number {
  return Math.min(MAX_DELAY_MS, FIRST_DELAY_MS * 2 ** Math.min(round, 10));
}

export async function prepareTransfer(
  providers: readonly TransferProvider[],
  data: unknown,
): Promise<PrepareTransferResult> {
  const request = prepareTransferData.parse(data);
  const parts = parseAssetId(request.asset);
  if (parts.chainId !== request.chain) throw new TypeError('the asset is not on the chain of the transfer');
  const draft = {
    chain: parts.chainId,
    asset: assetId(parts.chainId, parts.assetNamespace, parts.assetReference),
    from: request.from,
    to: request.to,
    amount: request.amount === 'max' ? ('max' as const) : BigInt(request.amount),
  };
  return firstAnswer(providers, request.chain, async (provider) => {
    const prepared = await provider.prepare(draft);
    return {
      status: 'ready' as const,
      amount: prepared.amount.toString(),
      fee: prepared.fee.toString(),
      maxFee: prepared.maxFee.toString(),
      transaction: prepared.transaction,
    };
  });
}

/** The same signed bytes may go to a second provider: a chain never includes them twice. */
export async function broadcastTransfer(
  providers: readonly TransferProvider[],
  data: unknown,
): Promise<BroadcastTransferResult> {
  const request = broadcastTransferData.parse(data);
  return firstAnswer(providers, request.chain, async (provider) => ({
    status: 'sent' as const,
    hash: await provider.broadcast(request.chain as ChainId, request.signed),
  }));
}

/** One look at a sent operation: final, it is recorded; pending, the next look is scheduled. */
export async function trackTransfer(deps: TransferJobDeps, data: unknown): Promise<TransferStatus | undefined> {
  const request = trackTransferData.parse(data);
  const ref = { tenantId: request.tenantId, operationId: request.operationId };
  const operation = await deps.store.sent(ref);
  if (!operation) return undefined;
  const status = await firstAnswer(deps.providers, operation.chainId, (provider) =>
    provider.status(operation.chainId, operation.txHash, operation.sentAt),
  );
  if (typeof status !== 'string') return undefined;
  if (status === 'pending') {
    if (request.round < MAX_ROUNDS) {
      await deps.schedule({ ...request, round: request.round + 1 }, trackDelay(request.round + 1));
    }
    return status;
  }
  if (status === 'confirmed' && operation.kind !== 'transfer') {
    await deps.scheduleArrival({ ...ref, round: 0 }, FIRST_ARRIVAL_LOOK_MS);
  }
  await deps.store.finish(ref, status);
  if (status !== 'dropped') await deps.refresh(request.tenantId);
  return status;
}

function ownSwapDeps(deps: AgentsJobDeps): OwnSwapJobDeps {
  if (deps.ownSwaps === undefined) throw new Error('no swaps through our own addresses here');
  return { ...deps.ownSwaps, routes: deps.swaps, transfers: deps.providers };
}

/** BullMQ processor of the agents queue: validates job data at the boundary. */
export function createAgentsProcessor(deps: AgentsJobDeps): (job: Job) => Promise<unknown> {
  return async (job) => {
    switch (job.name) {
      case AGENTS_JOB.prepareTransfer:
        return prepareTransfer(deps.providers, job.data);
      case AGENTS_JOB.broadcastTransfer:
        return broadcastTransfer(deps.providers, job.data);
      case AGENTS_JOB.trackTransfer:
        return trackTransfer(deps, job.data);
      case AGENTS_JOB.trackArrival:
        return trackArrival(deps, job.data);
      case AGENTS_JOB.prepareVenueMove:
        return prepareVenueMove({ venues: deps.venueCalls, calls: deps.swaps.calls }, job.data);
      case AGENTS_JOB.submitVenueAction:
        return submitVenueAction(deps.venueAccounts, job.data);
      case AGENTS_JOB.readVenueAccount:
        return readVenueAccount(deps.venueAccounts, job.data);
      case AGENTS_JOB.readVenueMarkets:
        return readVenueMarkets(deps.venues, job.data);
      case AGENTS_JOB.readVenueCandles:
        return readVenueCandles(deps.venueCandles, job.data);
      case AGENTS_JOB.quoteSwap:
        return quoteSwap({ ...deps.swaps, transfers: deps.providers }, job.data);
      case AGENTS_JOB.prepareSwap:
        return prepareSwap({ ...deps.swaps, transfers: deps.providers }, job.data);
      case AGENTS_JOB.chainTransactionStatus:
        return chainTransactionStatus({ ...deps.swaps, transfers: deps.providers }, job.data);
      case AGENTS_JOB.readHoldings:
        return readHoldings(ownSwapDeps(deps), job.data);
      case AGENTS_JOB.prepareOwnStep:
        return prepareOwnStep(ownSwapDeps(deps), job.data);
      case AGENTS_JOB.balancesChanged:
        return deps.refresh(balancesChangedData.parse(job.data).tenantId);
      case AGENTS_JOB.archStep:
        return runArchStep(deps.arch, job.data);
      case AGENTS_JOB.lookAtWallet:
        return deps.liveWallets.look(job.data);
      default:
        throw new Error(`unknown agents job: ${job.name}`);
    }
  };
}
