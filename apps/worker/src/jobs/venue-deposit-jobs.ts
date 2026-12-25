import { venueDepositRoute, type ChainCallProvider, type VenueDepositCalls } from '@defigents/core';
import { prepareVenueDepositData, type PrepareTransferResult } from '@defigents/jobs';
import { firstAnswer } from './chain-answer.ts';

/**
 * Deposits to a venue that takes them through its own program (Agents 8-3): the venue's adapter
 * writes the call, the chain's makes the transaction and simulates it. It never signs.
 */

export interface VenueDepositDeps {
  readonly deposits: readonly VenueDepositCalls[];
  readonly calls: readonly ChainCallProvider[];
}

export async function prepareVenueDeposit(deps: VenueDepositDeps, data: unknown): Promise<PrepareTransferResult> {
  const { venue, network, account, amount } = prepareVenueDepositData.parse(data);
  const source = deps.deposits.find((d) => d.venue === venue && d.network === network);
  const route = source && venueDepositRoute(source.venue, source.network);
  if (!route) return { status: 'refused', reason: 'unsupported', message: 'Deposits to this venue are not available' };
  const call = source.depositCall(account, BigInt(amount));
  return firstAnswer(deps.calls, route.chain, async (provider) => {
    const prepared = await provider.prepareCall({ chain: route.chain, from: account, call });
    return {
      status: 'ready' as const,
      amount,
      fee: prepared.fee.toString(),
      maxFee: prepared.maxFee.toString(),
      transaction: prepared.transaction,
    };
  });
}
