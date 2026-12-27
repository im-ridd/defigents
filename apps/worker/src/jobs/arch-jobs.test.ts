import { decimal, VenueRefusedError, type ArchMoneyProvider } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { runArchStep } from './arch-jobs.ts';

const KEY = 'ab'.repeat(32);
const TRANSACTION = {
  version: 0,
  signatures: ['cd'.repeat(64)],
  message: {
    header: { num_required_signatures: 1, num_readonly_signed_accounts: 0, num_readonly_unsigned_accounts: 1 },
    account_keys: [KEY],
    recent_blockhash: KEY,
    instructions: [{ program_id_index: 0, accounts: [0], data: '01' }],
  },
};

const unexpected = () => Promise.reject(new Error('not expected'));
const provider = (over: Partial<ArchMoneyProvider>): ArchMoneyProvider => ({
  id: 'arch',
  money: unexpected,
  maker: unexpected,
  bridge: unexpected,
  challenge: unexpected,
  depositAddresses: unexpected,
  claimGas: unexpected,
  signingFacts: unexpected,
  send: unexpected,
  withdrawal: unexpected,
  tradingKeys: unexpected,
  ...over,
});

describe('runArchStep', () => {
  it('reads the money, the market maker and the bridge together', async () => {
    const arch = provider({
      money: () => Promise.resolve({ withdrawable: 5n, inWallet: 6n, gas: 7n, holdsAusd: true, sequence: 8n }),
      maker: () => Promise.resolve({ capital: decimal('1'), exposure: decimal('2') }),
      bridge: () => Promise.resolve({ deposits: true, withdrawals: false }),
    });
    await expect(runArchStep(arch, { step: 'read', account: KEY })).resolves.toEqual({
      step: 'read',
      withdrawable: '5',
      inWallet: '6',
      gas: '7',
      holdsAusd: true,
      sequence: '8',
      maker: { capital: '1', exposure: '2' },
      bridge: { deposits: true, withdrawals: false },
    });
  });

  it('tells the trading keys with the number of their last change', async () => {
    const keys = [{ address: KEY, validUntil: new Date() }];
    const arch = provider({ tradingKeys: () => Promise.resolve({ nonce: 3, keys }) });
    await expect(runArchStep(arch, { step: 'trading-keys', account: KEY })).resolves.toEqual({
      step: 'trading-keys',
      nonce: 3,
      live: [KEY],
    });
  });

  it('sends what the signer signed, as it is', async () => {
    const sent: unknown[] = [];
    const arch = provider({
      send: (...what) => {
        sent.push(what);
        return Promise.resolve('done');
      },
    });
    const step = { step: 'send', transaction: TRANSACTION, via: 'exchange' };
    await expect(runArchStep(arch, step)).resolves.toEqual({ step: 'send', outcome: 'done' });
    expect(sent).toEqual([[TRANSACTION, 'exchange']]);
  });

  it('answers a refusal, and fails with an outage or a request it does not know', async () => {
    const refusing = provider({ claimGas: () => Promise.reject(new VenueRefusedError('rejected', 'no')) });
    const claim = { step: 'claim-gas', account: KEY };
    await expect(runArchStep(refusing, claim)).resolves.toEqual({ step: 'refused', message: 'no' });
    await expect(runArchStep(provider({}), claim)).rejects.toThrow('not expected');
    await expect(runArchStep(provider({}), { step: 'read', account: '0x1' })).rejects.toThrow();
  });
});
