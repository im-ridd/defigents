import {
  venueDepositRoute,
  VenueRefusedError,
  type ChainCallProvider,
  type SwapCall,
  type VenueCalls,
  type VenueMoveRequest,
} from '@defigents/core';
import { prepareVenueMoveData, type PrepareTransferResult, type PrepareVenueMoveData } from '@defigents/jobs';
import { firstAnswer } from './chain-answer.ts';

/**
 * What a wallet does with the program of a venue (Agents 8-3, 9-4): USDC in or out, and the key that
 * may trade for it. The venue's adapter writes the call, the chain's makes the transaction and
 * simulates it. It never signs.
 */

export interface VenueMoveDeps {
  readonly venues: readonly VenueCalls[];
  readonly calls: readonly ChainCallProvider[];
}

function requestOf(move: PrepareVenueMoveData['move']): VenueMoveRequest {
  return move.kind === 'trading-key' ? move : { kind: move.kind, amount: BigInt(move.amount) };
}

/** Undefined when the venue does not take the move: its reason is the answer. */
async function callOf(
  venue: VenueCalls,
  account: string,
  move: VenueMoveRequest,
): Promise<SwapCall | Extract<PrepareTransferResult, { status: 'refused' }>> {
  try {
    return await venue.call(account, move);
  } catch (error) {
    if (!(error instanceof VenueRefusedError)) throw error;
    return { status: 'refused', reason: 'rejected', message: error.message.slice(0, 300) };
  }
}

export async function prepareVenueMove(deps: VenueMoveDeps, data: unknown): Promise<PrepareTransferResult> {
  const { venue, network, account, move } = prepareVenueMoveData.parse(data);
  const source = deps.venues.find((d) => d.venue === venue && d.network === network);
  const route = source && venueDepositRoute(source.venue, source.network);
  if (!route) return { status: 'refused', reason: 'unsupported', message: 'This is not available on this venue' };
  const call = await callOf(source, account, requestOf(move));
  if ('status' in call) return call;
  return firstAnswer(deps.calls, route.chain, async (provider) => {
    const prepared = await provider.prepareCall({ chain: route.chain, from: account, call });
    return {
      status: 'ready' as const,
      amount: move.kind === 'trading-key' ? '0' : move.amount,
      fee: prepared.fee.toString(),
      maxFee: prepared.maxFee.toString(),
      transaction: prepared.transaction,
    };
  });
}
