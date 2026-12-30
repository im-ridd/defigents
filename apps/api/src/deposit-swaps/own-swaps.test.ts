import { decimal, DEPOSIT_SWAP_COINS, OWN_SWAP_CHAINS, swapCoinCatalogue } from '@defigents/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionContext } from '../auth/session.ts';
import {
  InvalidWalletError,
  NotFoundError,
  PlatformLimitError,
  ReauthRequiredError,
  SignerRefusedError,
  SwapRefusedError,
} from '../errors.ts';
import { noDepositSwapSigner, type DepositSwapSigner, type OwnDepositsStatus } from './own-swap-signer.ts';
import { OwnSwapsService } from './own-swaps.ts';

const EVM = '0x52908400098527886E0F7030069857D2E4169EE7';
const SOLANA = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1';
const START = new Date('2026-12-30T10:00:00Z');
const LIMITS = { perSwap: '500', perDay: '2000', gasPerDay: '20', swappedToday: '1700', gasToday: '0.4' };
const READY: OwnDepositsStatus = {
  phrase: 'confirmed',
  paused: false,
  gasWallet: { evm: EVM, solana: SOLANA },
  limits: LIMITS,
};
const TERMS = {
  id: '33333333-3333-4333-8333-333333333333',
  tenantId: '11111111-1111-4111-8111-111111111111',
  chain: 'eip155:1',
  sellAsset: 'eip155:1/slip44:60',
  buyAsset: 'eip155:1/erc20:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
  sellAmount: '1',
  minBuy: '1',
  recipient: EVM,
  refundTo: EVM,
  feeBps: 0,
  feeTo: null,
};

let now: Date;
let audited: string[];
let wallets: { evm: string | null; solana: string | null };
const signer = (change: Partial<DepositSwapSigner>): DepositSwapSigner => ({ ...noDepositSwapSigner, ...change });
const says = (change: Partial<OwnDepositsStatus>) =>
  signer({ depositsStatus: () => Promise.resolve({ ...READY, ...change }) });
const session = (reauthAt: Date | null = START): SessionContext => ({
  sessionId: 's',
  userId: 'operator',
  method: 'passkey',
  expiresAt: new Date(START.getTime() + 3_600_000),
  reauthAt,
});
const serviceWith = (to: DepositSwapSigner): OwnSwapsService =>
  new OwnSwapsService({
    signer: to,
    gas: { balance: (chain) => Promise.resolve(chain.startsWith('solana:') ? null : '7') },
    operatorWorkspaces: (userId) => Promise.resolve(userId === 'operator' ? ['w'] : undefined),
    audit: (_user, _workspaces, event) => {
      audited.push(event.action);
      return Promise.resolve();
    },
    repository: {
      coins: () => Promise.resolve(swapCoinCatalogue([])),
      feeWallets: () => Promise.resolve(wallets),
      chooseFeeWallet: (userId, family, address) => {
        wallets = { ...wallets, [family]: address };
        return Promise.resolve(userId === 'operator');
      },
      kept: () =>
        Promise.resolve([
          { asset: DEPOSIT_SWAP_COINS.usdcArbitrum.asset, swaps: 2, gas: '310000', fee: '0' },
          { asset: 'eip155:1/erc20:0x0000000000000000000000000000000000000001', swaps: 1, gas: '5', fee: '0' },
        ]),
    },
    policy: { idleSeconds: 3600, maxSeconds: 86_400, reauthSeconds: 300 },
    now: () => now,
  });

beforeEach(() => {
  now = START;
  audited = [];
  wallets = { evm: null, solana: null };
});

describe('whether a swap of ours can be opened', () => {
  it('is ready only with a confirmed phrase, unlocked and going', async () => {
    const states = [{}, { paused: true }, { gasWallet: null }, { phrase: 'unconfirmed' as const }];
    expect(await Promise.all(states.map((state) => serviceWith(says(state)).ready()))).toEqual([
      true,
      false,
      false,
      false,
    ]);
    expect(await serviceWith(noDepositSwapSigner).ready()).toBe(false);
  });

  it('takes one within the limit of a swap and of the day', async () => {
    const own = serviceWith(says({}));
    expect(await own.takes(decimal('300'))).toBe(true);
    expect(await own.takes(decimal('300.01'))).toBe(false);
    const rested = serviceWith(says({ limits: { ...LIMITS, swappedToday: '0' } }));
    expect(await rested.takes(decimal('500'))).toBe(true);
    expect(await rested.takes(decimal('500.01'))).toBe(false);
  });

  it('takes none that nobody can value', async () => {
    expect(await serviceWith(says({})).takes(undefined)).toBe(false);
  });

  it.each([
    ['without a phrase', { phrase: 'none' as const, gasWallet: null }],
    ['before the phrase is confirmed', { phrase: 'unconfirmed' as const, gasWallet: null }],
    ['while the signer is locked', { gasWallet: null }],
    ['on pause', { paused: true }],
  ])('takes none %s', async (_when, change) => {
    expect(await serviceWith(says(change)).takes(decimal('1'))).toBe(false);
  });

  it('takes none when the signer does not answer, and asks it again only after a while', async () => {
    const depositsStatus = vi.fn(() => Promise.resolve(READY)).mockRejectedValueOnce(new Error('down'));
    const own = serviceWith(signer({ depositsStatus }));
    expect(await own.takes(decimal('1'))).toBe(false);
    expect(await own.takes(decimal('1'))).toBe(false);
    expect(depositsStatus).toHaveBeenCalledTimes(1);
    now = new Date(START.getTime() + 10_000);
    expect(await own.takes(decimal('1'))).toBe(true);
  });
});

describe('a new address', () => {
  it('is shown for half an hour, good for one, and watched for a month', async () => {
    const openTicket = vi.fn(() => Promise.resolve(EVM));
    const opened = await serviceWith(signer({ openTicket })).open(TERMS);
    const after = (minutes: number) => new Date(START.getTime() + minutes * 60_000);
    expect(opened).toEqual({
      depositAddress: EVM,
      depositBefore: after(30),
      expiresAt: after(60),
      watchUntil: after(30 * 24 * 60),
    });
    expect(openTicket).toHaveBeenCalledWith({ ...TERMS, expiresAt: after(60) });
  });

  it.each([
    [new PlatformLimitError('over the limit'), /over its limit/u],
    [new SignerRefusedError('The signer refused this swap'), /address of your own wallet/u],
  ])('says in plain words why the signer refused', async (error, words) => {
    const opening = serviceWith(signer({ openTicket: () => Promise.reject(error) })).open(TERMS);
    await expect(opening).rejects.toBeInstanceOf(SwapRefusedError);
    await expect(opening).rejects.toThrow(words);
  });
});

describe('the panel of the operator', () => {
  it('says what was kept of every coin we still know, even while the signer is away', async () => {
    const down = signer({ depositsStatus: () => Promise.reject(new Error('down')) });
    const panel = await serviceWith(down).panel(session());
    expect(panel).toMatchObject({ state: 'unreachable', wallets: { evm: null, solana: null } });
    expect(panel.kept).toEqual([
      {
        asset: DEPOSIT_SWAP_COINS.usdcArbitrum.asset,
        network: 'Arbitrum',
        symbol: 'USDC',
        decimals: 6,
        swaps: 2,
        gas: '310000',
        fee: '0',
      },
    ]);
  });

  it('takes an address of the operator only with a passkey, and only a good one', async () => {
    const own = serviceWith(says({}));
    const evm = { family: 'evm' as const, address: EVM };
    await expect(own.chooseWallet(session(null), evm)).rejects.toBeInstanceOf(ReauthRequiredError);
    await expect(own.chooseWallet({ ...session(), userId: 'other' }, evm)).rejects.toBeInstanceOf(NotFoundError);
    const wrong = [
      { family: 'evm' as const, address: SOLANA },
      { family: 'solana' as const, address: EVM },
      // One capital letter changed: a slip while copying.
      { family: 'evm' as const, address: EVM.replace('F', 'f') },
      // The contract of a coin: what is sent there is lost.
      { family: 'evm' as const, address: DEPOSIT_SWAP_COINS.usdcArbitrum.asset.split(':').at(-1) ?? '' },
    ];
    for (const body of wrong)
      await expect(own.chooseWallet(session(), body)).rejects.toBeInstanceOf(InvalidWalletError);
    expect(audited).toEqual([]);
    expect((await own.chooseWallet(session(), evm)).wallets).toEqual({ evm: EVM, solana: null });
    const both = await own.chooseWallet(session(), { family: 'solana', address: SOLANA });
    expect(both.wallets).toEqual({ evm: EVM, solana: SOLANA });
    expect(audited).toEqual(['deposit_swap.fee_wallet', 'deposit_swap.fee_wallet']);
  });

  it('shows the gas of every network, and what could not be read', async () => {
    const panel = await serviceWith(says({})).panel(session());
    expect(panel).toMatchObject({ state: 'ready', limits: LIMITS });
    expect(panel.gas.map((g) => [g.network, g.symbol, g.address, g.balance])).toEqual([
      ['Ethereum', 'ETH', EVM, '7'],
      ['Arbitrum', 'ETH', EVM, '7'],
      ['Solana', 'SOL', SOLANA, null],
    ]);
    expect(panel.gas).toHaveLength(OWN_SWAP_CHAINS.length);
  });

  it.each([
    ['none', { phrase: 'none' as const, gasWallet: null }],
    ['unconfirmed', { phrase: 'unconfirmed' as const, gasWallet: null }],
    ['locked', { gasWallet: null }],
    ['paused', { paused: true }],
  ])('tells when it is %s', async (state, change) => {
    expect((await serviceWith(says(change)).panel(session())).state).toBe(state);
  });

  it('tells when the signer does not answer', async () => {
    const panel = await serviceWith(noDepositSwapSigner).panel(session());
    expect(panel).toMatchObject({ state: 'unreachable', gas: [], limits: null });
  });

  it('is not there for anybody else', async () => {
    const own = serviceWith(says({}));
    const other = { ...session(), userId: 'other' };
    await expect(own.panel(other)).rejects.toBeInstanceOf(NotFoundError);
    await expect(own.createPhrase(other)).rejects.toBeInstanceOf(NotFoundError);
    await expect(own.confirmPhrase(other, { answers: [] })).rejects.toBeInstanceOf(NotFoundError);
    await expect(own.setPaused(other, true)).rejects.toBeInstanceOf(NotFoundError);
    expect(audited).toEqual([]);
  });

  it('stops without a passkey, and asks for one to go on again', async () => {
    const resumeDeposits = vi.fn(() => Promise.resolve());
    const own = serviceWith({ ...says({}), pauseDeposits: () => Promise.resolve(), resumeDeposits });
    await own.setPaused(session(null), true);
    await expect(own.setPaused(session(null), false)).rejects.toBeInstanceOf(ReauthRequiredError);
    expect(resumeDeposits).not.toHaveBeenCalled();
    await own.setPaused(session(), false);
    expect(audited).toEqual(['deposit_swap.own_paused', 'deposit_swap.own_resumed']);
  });

  it('gives the phrase only after a passkey, and never writes it down', async () => {
    const created = { phrase: 'one two three', confirmPositions: [2] };
    const own = serviceWith({ ...says({}), createDepositPhrase: () => Promise.resolve(created) });
    await expect(own.createPhrase(session(null))).rejects.toBeInstanceOf(ReauthRequiredError);
    expect(await own.createPhrase(session())).toEqual(created);
    expect(audited).toEqual(['deposit_swap.phrase_created']);
  });

  it('confirms the phrase only with the right words', async () => {
    const confirmDepositPhrase = vi.fn(() => Promise.resolve(true)).mockResolvedValueOnce(false);
    const own = serviceWith({ ...says({}), confirmDepositPhrase });
    const answers = [{ position: 2, word: 'two' }];
    await expect(own.confirmPhrase(session(), { answers })).rejects.toThrow(/One of the words is wrong/u);
    expect(audited).toEqual([]);
    expect((await own.confirmPhrase(session(), { answers })).state).toBe('ready');
    expect(audited).toEqual(['deposit_swap.phrase_confirmed']);
  });
});
