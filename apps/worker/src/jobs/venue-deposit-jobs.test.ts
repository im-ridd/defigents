import {
  PACIFICA,
  PACIFICA_DEPOSITS,
  TransferRefusedError,
  type CallDraft,
  type ChainCallProvider,
  type VenueDepositCalls,
} from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import { describe, expect, it } from 'vitest';
import { prepareVenueDeposit } from './venue-deposit-jobs.ts';

/** Solana's clock sysvar: nobody's wallet. */
const ACCOUNT = 'SysvarC1ock11111111111111111111111111111111';
const ASKED = { venue: 'venue:pacifica', network: 'mainnet', account: ACCOUNT, amount: '15000000' };

const deposits: VenueDepositCalls = {
  venue: PACIFICA,
  network: 'mainnet',
  depositCall: (account, amount) => ({
    family: 'solana',
    instructions: [{ program: 'program', accounts: [], data: `${account} ${amount.toString()}` }],
    lookupTables: [],
    staticAccounts: [],
  }),
};

function solana(prepare: (draft: CallDraft) => Promise<never> | undefined, asked: CallDraft[]): ChainCallProvider {
  return {
    id: 'solana-test',
    supportsChain: (chain) => chain === PACIFICA_DEPOSITS.mainnet?.chain,
    prepareCall(draft) {
      asked.push(draft);
      return prepare(draft) ?? Promise.resolve({ chain: draft.chain, fee: 21n, maxFee: 42n, transaction: 'message' });
    },
    allowance: () => Promise.resolve(0n),
  };
}

describe('a deposit through the program of a venue (Agents 8-3)', () => {
  it("has the chain's adapter prepare the call the venue's adapter writes", async () => {
    const asked: CallDraft[] = [];
    const answer = await prepareVenueDeposit({ deposits: [deposits], calls: [solana(() => undefined, asked)] }, ASKED);
    expect(answer).toEqual({ status: 'ready', amount: '15000000', fee: '21', maxFee: '42', transaction: 'message' });
    expect(asked).toEqual([
      {
        chain: PACIFICA_DEPOSITS.mainnet?.chain,
        from: ACCOUNT,
        call: deposits.depositCall(ACCOUNT, 15_000_000n),
      },
    ]);
  });

  it('passes to the next adapter when one is down, and stops at a refusal of the chain', async () => {
    const asked: CallDraft[] = [];
    const down = solana(() => Promise.reject(new ProviderError('rpc', 'transient', 'down')), asked);
    const refusing = solana(() => Promise.reject(new TransferRefusedError('insufficient-funds', 'Not enough')), asked);
    const never = solana(() => Promise.reject(new Error('not reached')), []);
    expect(await prepareVenueDeposit({ deposits: [deposits], calls: [down, refusing, never] }, ASKED)).toEqual({
      status: 'refused',
      reason: 'insufficient-funds',
      message: 'Not enough',
    });
    expect(asked).toHaveLength(2);
    await expect(prepareVenueDeposit({ deposits: [deposits], calls: [down] }, ASKED)).rejects.toThrow('down');
  });

  it('has no deposits where the venue takes none this way', async () => {
    const calls = [solana(() => undefined, [])];
    for (const other of [{ venue: 'venue:hyperliquid' }, { network: 'testnet' }]) {
      expect(await prepareVenueDeposit({ deposits: [deposits], calls }, { ...ASKED, ...other })).toMatchObject({
        status: 'refused',
        reason: 'unsupported',
      });
    }
  });
});
