import {
  assetId,
  parseAssetId,
  TransferRefusedError,
  type ChainId,
  type TransferProvider,
  type TransferStatus,
  type VenueAccounts,
  type VenueAdapter,
  type VenueCandles,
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
import { chainTransactionStatus, prepareSwap, quoteSwap, type SwapJobDeps } from './swap-jobs.ts';
import { readVenueAccount, readVenueCandles, readVenueMarkets, submitVenueAction } from './venue-account-jobs.ts';

/**
 * Transfers of managed wallets (Agents 2, ADR 0039) on the worker's side: it holds the RPC keys, so
 * it builds and simulates what the API asks, broadcasts what the signer signed, and follows the
 * transaction until it is final. It never signs.
 */

/** A sent operation, as the worker follows it. */
export interface SentOperation {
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

export interface TransferJobDeps {
  readonly providers: readonly TransferProvider[];
  readonly store: OperationStore;
  /** Schedules the next round of following an operation. */
  readonly schedule: (data: TrackTransferData, delayMs: number) => Promise<void>;
  /** Fresh balances and history for the workspace once a transfer landed. */
  readonly refresh: (tenantId: string) => Promise<void>;
}

export interface AgentsJobDeps extends TransferJobDeps {
  /** Accounts on venues (Agents 3-5), one adapter per venue and network. */
  readonly venueAccounts: readonly VenueAccounts[];
  /** Venues' markets (Agents 3-6b), one adapter per venue and network. */
  readonly venues: readonly VenueAdapter[];
  /** Venues' candles (Agents 3-10c), one adapter per venue and network. */
  readonly venueCandles: readonly VenueCandles[];
  /** Swap routes and the chains' calls (Agents 3-8). */
  readonly swaps: Omit<SwapJobDeps, 'transfers'>;
}

/** Five seconds, doubling, at most two minutes between two looks at a pending transaction. */
const FIRST_DELAY_MS = 5000;
const MAX_DELAY_MS = 120_000;
/** Past this the operation stays `sent`: about four hours of looking. */
const MAX_ROUNDS = 120;

export function trackDelay(round: number): number {
  return Math.min(MAX_DELAY_MS, FIRST_DELAY_MS * 2 ** Math.min(round, 10));
}

/**
 * Asks the providers of the chain in order: a refusal is the answer (the chain said no), an outage
 * passes to the next one; when all are down the last outage propagates (the API then says so).
 */
async function firstAnswer<T>(
  providers: readonly TransferProvider[],
  chain: string,
  run: (provider: TransferProvider) => Promise<T>,
): Promise<T | { status: 'refused'; reason: TransferRefusedError['reason']; message: string }> {
  const serving = providers.filter((p) => p.supportsChain(chain as ChainId));
  if (serving.length === 0) {
    return { status: 'refused', reason: 'unsupported', message: 'Transfers are not available on this chain' };
  }
  let outage: unknown;
  for (const provider of serving) {
    try {
      return await run(provider);
    } catch (error) {
      if (error instanceof TransferRefusedError) {
        return { status: 'refused', reason: error.reason, message: error.message.slice(0, 300) };
      }
      outage = error;
    }
  }
  throw outage;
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
  await deps.store.finish(ref, status);
  if (status !== 'dropped') await deps.refresh(request.tenantId);
  return status;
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
      case AGENTS_JOB.balancesChanged:
        return deps.refresh(balancesChangedData.parse(job.data).tenantId);
      default:
        throw new Error(`unknown agents job: ${job.name}`);
    }
  };
}
