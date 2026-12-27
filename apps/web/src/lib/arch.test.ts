import type { ArchAccountResponse, WithdrawalAddressView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  archFigures,
  archFree,
  archNetworks,
  archSummary,
  archWithdrawProblem,
  bookEntry,
  makerRisk,
  type ArchAccount,
} from './arch.ts';

const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const account: ArchAccount = {
  address: 'ab'.repeat(32),
  equity: '20.5',
  marginUsed: '0',
  withdrawable: '20000000',
  inWallet: '5000000',
  canPayFees: true,
  depositsOpen: true,
  withdrawalsOpen: true,
  maker: { capital: '43582', exposure: '832812' },
};
const response = (over: Partial<ArchAccountResponse> = {}): ArchAccountResponse => ({
  possible: true,
  account,
  networks: [
    { chain: 'eip155:42161', asset: 'a' },
    { chain: 'eip155:8453', asset: 'b' },
    { chain: SOLANA, asset: 'c' },
    { chain: 'eip155:1', asset: 'd' },
  ],
  minimum: '10000000',
  withdrawalFee: '100000',
  ...over,
});
const read = (data: ArchAccountResponse | undefined, error?: unknown) => ({ data, error });

describe('the money of a wallet on Arch', () => {
  it('counts what waits outside the trading account too', () => {
    expect(archFigures(read(response())).data).toMatchObject({ equity: '20.5', spotUsdc: '5' });
    expect(archSummary(read(response()))).toMatchObject({ value: 25.5, pnl: null });
    expect(archFree(account)).toBe(25_000_000n);
  });

  it('says why there is nothing', () => {
    expect(archSummary(read(response({ account: null })))).toMatchObject({ value: 0, text: 'Not enabled yet' });
    expect(archSummary(read(response({ possible: false, account: null }))).text).toBe('Needs a recovery phrase');
    expect(archSummary(read(undefined)).text).toBe('Reading…');
    expect(archSummary(read(undefined, new Error('down'))).value).toBeNull();
  });

  it('holds back a withdrawal too small or too large', () => {
    expect(archWithdrawProblem(9_999_999n, account, '10000000')).toBe('Withdraw at least 10 USDC.');
    expect(archWithdrawProblem(25_000_000n, account, '10000000')).toBeNull();
    expect(archWithdrawProblem(25_000_001n, account, '10000000')).toMatch(/^More than can leave Arch now: \$25/);
  });

  it('tells the risk with the numbers of today', () => {
    expect(makerRisk(account)).toMatch(/\$43,582.*\$832,812/);
  });
});

describe('its deposit addresses', () => {
  it('name the networks each works on', () => {
    expect(archNetworks(response().networks, 'eip155')).toBe('Arbitrum, Base and Ethereum');
    expect(archNetworks(response().networks, 'solana')).toBe('Solana');
  });

  it('are found in the address book whatever their case, on the same kind of network', () => {
    const entry: WithdrawalAddressView = {
      id: '00000000-0000-4000-8000-000000000001',
      family: 'eip155',
      address: '0xABCD',
      label: 'Arch',
      walletId: null,
      active: false,
      activeFrom: '2026-12-28T10:00:00.000Z',
      createdAt: '2026-12-27T10:00:00.000Z',
    };
    expect(bookEntry([entry], 'eip155', '0xabcd')).toBe(entry);
    expect(bookEntry([entry], 'solana', '0xABCD')).toBeUndefined();
  });
});
