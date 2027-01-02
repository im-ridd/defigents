import { decimal, DEPOSIT_SWAP_COINS, OWN_SWAP_CHAINS, ownSwapCoin, swapCoinCatalogue } from '@defigents/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OwnSwapLedgerLine } from '@defigents/db';
import type { SessionContext } from '../auth/session.ts';
import {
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
const CAPS = { perSwap: '500', perDay: '2000', gasPerDay: '20', fundPerDay: '50' };
const LIMITS = { ...CAPS, swappedToday: '1700', gasToday: '0.4', fundedToday: '0' };
const USDC = DEPOSIT_SWAP_COINS.usdcArbitrum.asset;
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
  repayBps: 0,
};

let now: Date;
let audited: string[];
let ledger: OwnSwapLedgerLine[];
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
    gas: {
      balance: (chain) => Promise.resolve(chain.startsWith('solana:') ? null : '7'),
      token: (_chain, address, asset) => Promise.resolve(address === EVM && asset === USDC ? '300000' : null),
    },
    operatorWorkspaces: (userId) => Promise.resolve(userId === 'operator' ? ['w'] : undefined),
    audit: (_user, _workspaces, event) => {
      audited.push(event.action);
      return Promise.resolve();
    },
    repository: {
      coins: () => Promise.resolve(swapCoinCatalogue([])),
      kept: () =>
        Promise.resolve([
          { asset: USDC, swaps: 2, gas: '310000', fee: '0', sent: '9' },
          {
            asset: 'eip155:1/erc20:0x0000000000000000000000000000000000000001',
            swaps: 1,
            gas: '5',
            fee: '0',
            sent: '0',
          },
        ]),
      ledger: () => Promise.resolve(ledger),
    },
    policy: { idleSeconds: 3600, maxSeconds: 86_400, reauthSeconds: 300 },
    now: () => now,
  });

beforeEach(() => {
  now = START;
  audited = [];
  ledger = [];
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

  it('gives back the gas to the wallet that put it forward, once the signer tells which one', async () => {
    const own = serviceWith(says({}));
    expect(await Promise.all(OWN_SWAP_CHAINS.map((chain) => own.gasWallet(chain)))).toEqual([EVM, EVM, SOLANA]);
    expect(await serviceWith(says({ gasWallet: null })).gasWallet(OWN_SWAP_CHAINS[0]!)).toBeUndefined();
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

describe('the tokens of the gas wallet', () => {
  const own = (change: Partial<OwnDepositsStatus> = {}) => serviceWith(says(change));

  it('turn into the coin that pays the gas there, as far as the wallet holds them', async () => {
    const eth = ownSwapCoin(OWN_SWAP_CHAINS[1]!);
    expect(await own().refillOf(USDC, 300_000n)).toEqual({ buy: eth, wallet: EVM });
    await expect(own().refillOf(USDC, 300_001n)).rejects.toThrow(/holds less/u);
    await expect(own().refillOf(eth!, 1n)).rejects.toThrow(/cannot be turned/u);
    await expect(own().refillOf(DEPOSIT_SWAP_COINS.btc.asset, 1n)).rejects.toThrow(/cannot be turned/u);
  });

  it('stay where they are while the signer is locked or the wallet cannot be read', async () => {
    await expect(own({ gasWallet: null }).refillOf(USDC, 1n)).rejects.toThrow(/locked/u);
    await expect(own().refillOf(DEPOSIT_SWAP_COINS.usdcSolana.asset, 1n)).rejects.toThrow(/could not be read/u);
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
    expect(panel).toMatchObject({ state: 'unreachable' });
    expect(panel.kept).toEqual([
      {
        asset: USDC,
        network: 'Arbitrum',
        symbol: 'USDC',
        decimals: 6,
        swaps: 2,
        gas: '310000',
        fee: '0',
        sent: '9',
        // Nobody says where the gas wallet is.
        held: null,
      },
    ]);
    expect((await serviceWith(says({})).panel(session())).kept).toMatchObject([{ asset: USDC, held: '300000' }]);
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

describe('what our swaps cost', () => {
  const sent = { provider: null, status: 'confirmed', hash: '0x1', sentAt: '2026-12-30T10:00:05Z' } as const;
  const ended = { ...sent, endedAt: '2026-12-30T10:00:09Z' };
  const line: OwnSwapLedgerLine = {
    swapId: 'one',
    createdAt: START,
    seenAt: START,
    stage: 'delivered',
    sellAsset: USDC,
    buyAsset: DEPOSIT_SWAP_COINS.ethArbitrum.asset,
    sellAmount: '30000000',
    fromGasWallet: false,
    gasKept: '5',
    feeKept: '0',
    feeApart: false,
    transactions: [
      { ...ended, purpose: 'gas', paidUsd: decimal('0.001'), amountUsd: decimal('0.02') },
      { ...ended, purpose: 'swap', provider: 'kyberswap', paidUsd: decimal('0.012'), amountUsd: null },
      { ...ended, purpose: 'fee', paidUsd: decimal('0.002'), amountUsd: decimal('0.03') },
    ],
    hitches: [],
  };

  it('is told swap by swap and in all, with coins that may no longer be known', async () => {
    const gone = 'eip155:42161/erc20:0x0000000000000000000000000000000000000001' as typeof USDC;
    ledger = [line, { ...line, swapId: 'two', buyAsset: gone, seenAt: null, transactions: [] }];
    const { totals, swaps } = await serviceWith(noDepositSwapSigner).costs(session());
    const spent = {
      networkUsd: '0.015',
      unusedUsd: '0.006',
      backUsd: '0.03',
      walletUsd: '0.009',
      feeUsd: '0',
      complete: true,
    };
    expect(totals).toEqual(spent);
    expect(swaps).toMatchObject([
      { id: 'one', chain: 'eip155:42161', sell: { symbol: 'USDC', network: 'Arbitrum', decimals: 6 }, spent },
      { id: 'two', buy: null, seenAt: null, spent: { networkUsd: '0' } },
    ]);
  });

  it('is for the operator only', async () => {
    const other = { ...session(), userId: 'somebody' };
    await expect(serviceWith(says({})).costs(other)).rejects.toBeInstanceOf(NotFoundError);
  });
});
