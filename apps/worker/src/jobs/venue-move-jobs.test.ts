import {
  PACIFICA,
  PACIFICA_DEPOSITS,
  TransferRefusedError,
  VenueRefusedError,
  type CallDraft,
  type ChainCallProvider,
  type VenueCalls,
  type VenueMoveRequest,
} from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import { describe, expect, it } from 'vitest';
import { prepareVenueMove } from './venue-move-jobs.ts';

/** Solana's clock sysvar: nobody's wallet. */
const ACCOUNT = 'SysvarC1ock11111111111111111111111111111111';
const ASKED = {
  venue: 'venue:pacifica',
  network: 'mainnet',
  account: ACCOUNT,
  move: { kind: 'deposit', amount: '15000000' },
};

const wordsOf = (move: VenueMoveRequest): string =>
  move.kind === 'trading-key' ? `key ${move.address ?? 'none'}` : `${move.kind} ${move.amount.toString()}`;

const venue: VenueCalls = {
  venue: PACIFICA,
  network: 'mainnet',
  call: (account, move) =>
    move.kind === 'withdraw'
      ? Promise.reject(new VenueRefusedError('rejected', 'less than that is free'))
      : Promise.resolve({
          family: 'solana',
          instructions: [{ program: 'program', accounts: [], data: `${account} ${wordsOf(move)}` }],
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

describe('a call to the program of a venue (Agents 8-3, 9-4)', () => {
  it("has the chain's adapter prepare the call the venue's adapter writes", async () => {
    const asked: CallDraft[] = [];
    const answer = await prepareVenueMove({ venues: [venue], calls: [solana(() => undefined, asked)] }, ASKED);
    expect(answer).toEqual({ status: 'ready', amount: '15000000', fee: '21', maxFee: '42', transaction: 'message' });
    expect(asked).toEqual([
      {
        chain: PACIFICA_DEPOSITS.mainnet?.chain,
        from: ACCOUNT,
        call: await venue.call(ACCOUNT, { kind: 'deposit', amount: 15_000_000n }),
      },
    ]);
  });

  it('passes to the next adapter when one is down, and stops at a refusal of the chain', async () => {
    const asked: CallDraft[] = [];
    const down = solana(() => Promise.reject(new ProviderError('rpc', 'transient', 'down')), asked);
    const refusing = solana(() => Promise.reject(new TransferRefusedError('insufficient-funds', 'Not enough')), asked);
    const never = solana(() => Promise.reject(new Error('not reached')), []);
    expect(await prepareVenueMove({ venues: [venue], calls: [down, refusing, never] }, ASKED)).toEqual({
      status: 'refused',
      reason: 'insufficient-funds',
      message: 'Not enough',
    });
    expect(asked).toHaveLength(2);
    await expect(prepareVenueMove({ venues: [venue], calls: [down] }, ASKED)).rejects.toThrow('down');
  });

  it('names a trading key, or none, moving no USDC', async () => {
    const asked: CallDraft[] = [];
    const calls = [solana(() => undefined, asked)];
    for (const address of [ACCOUNT, null]) {
      const answer = await prepareVenueMove(
        { venues: [venue], calls },
        { ...ASKED, move: { kind: 'trading-key', address } },
      );
      expect(answer).toMatchObject({ status: 'ready', amount: '0' });
    }
    const texts = asked.map(({ call }) => (call.family === 'solana' ? call.instructions[0]?.data : undefined));
    expect(texts).toEqual([`${ACCOUNT} key ${ACCOUNT}`, `${ACCOUNT} key none`]);
  });

  it("answers with the venue's own reason when it does not take the move", async () => {
    const calls = [solana(() => Promise.reject(new Error('not reached')), [])];
    const asked = { ...ASKED, move: { kind: 'withdraw', amount: '1' } };
    expect(await prepareVenueMove({ venues: [venue], calls }, asked)).toEqual({
      status: 'refused',
      reason: 'rejected',
      message: 'less than that is free',
    });
  });

  it('has no calls where the venue takes none this way', async () => {
    const calls = [solana(() => undefined, [])];
    for (const other of [{ venue: 'venue:hyperliquid' }, { network: 'testnet' }]) {
      expect(await prepareVenueMove({ venues: [venue], calls }, { ...ASKED, ...other })).toMatchObject({
        status: 'refused',
        reason: 'unsupported',
      });
    }
  });
});
