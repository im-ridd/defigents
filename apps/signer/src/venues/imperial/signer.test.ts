import { ed25519 } from '@noble/curves/ed25519';
import { base58 } from '@scure/base';
import { beforeEach, describe, expect, it } from 'vitest';
import { ABANDON, LIGHT_KDF, PASSPHRASE, TENANT_A, WALLET_1 } from '../../../test/fixtures.ts';
import { createMemoryStore, type MemoryStore } from '../../../test/memory-store.ts';
import { data as solana, legacyMessage, v0Message, type TestInstruction } from '../../../test/solana-message.ts';
import {
  ActionRefusedError,
  MandateRefusedError,
  NoTradingKeyError,
  PlatformLimitError,
  TransactionRefusedError,
  WalletPausedError,
} from '../../errors.ts';
import {
  ASSOCIATED_TOKEN_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SPL_CLASSIC_PROGRAM,
  SYSTEM_PROGRAM,
} from '../../signing/solana.ts';
import { createVault, type Vault } from '../../vault/vault.ts';
import { parseUnits } from '../decimal.ts';
import type { MandateRecord } from '../policy.ts';
import type { OrderRequest, SignedVenueAction, VenueNetwork } from '../types.ts';
import type { ImperialOrder } from './actions.ts';
import { IMPERIAL, IMPERIAL_PROGRAM, imperialAccounts, USDC } from './network.ts';

const REF = { tenantId: TENANT_A, walletId: WALLET_1 };
const VENUE = { ...REF, venue: IMPERIAL, network: 'mainnet' as const };
const MANDATE = '55555555-5555-4555-8555-555555555555';
const ENTRY_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const EXIT_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3302';
/** First Solana address of the public `abandon … about` phrase. */
const OWN = 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk';
const STRANGER = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
const units = (text: string): bigint => parseUnits(text) ?? 0n;

let store: MemoryStore;
let vault: Vault;
let now: Date;

function mandate(over: Partial<MandateRecord> = {}): MandateRecord {
  return {
    id: MANDATE,
    tenantId: TENANT_A,
    walletId: WALLET_1,
    kind: 'orders',
    venue: IMPERIAL,
    network: 'mainnet',
    markets: [{ asset: 'venue:imperial/perp:SOL', venueRef: 'SOL', maxBuyPrice: '160', minSellPrice: '140' }],
    sides: ['buy', 'sell'],
    maxOrderNotional: '20',
    maxTotalNotional: '40',
    maxLeverage: 3,
    crossMargin: false,
    reduceOnly: false,
    expiresAt: new Date(now.getTime() + 3_600_000),
    revokedAt: null,
    ...over,
  };
}

type Open = Extract<ImperialOrder, { type: 'open' }>;
const exit = (over: Partial<Open['exits'][number]> = {}): Open['exits'][number] => ({
  kind: 'stop',
  id: EXIT_ID,
  side: 'sell',
  size: '0.1',
  trigger: '145',
  price: '140',
  ...over,
});
const open = (entry: Partial<Open['entry']> = {}, exits: Open['exits'] = []): Open => ({
  type: 'open',
  symbol: 'SOL',
  entry: { kind: 'market', id: ENTRY_ID, side: 'buy', size: '0.1', price: '150', leverage: 2, ...entry },
  exits,
});

const order = (action: ImperialOrder, over: Partial<OrderRequest> = {}): Promise<SignedVenueAction> =>
  vault.venues.order({ ...VENUE, mandateId: MANDATE, action, expiresAfter: null, ...over });
/** An action the types do not allow, as a caller could still send it. */
const loose = (action: Record<string, unknown>): ImperialOrder => action as unknown as ImperialOrder;

async function openVault(network: VenueNetwork = 'mainnet'): Promise<void> {
  vault = createVault({
    store,
    kdf: LIGHT_KDF,
    venues: {
      network,
      caps: { maxOrderNotional: units('30'), maxDailyNotional: units('60'), maxOpeningPerMinute: 5 },
      tradingKeyIps: [],
    },
    now: () => now,
  });
  await vault.initialize(PASSPHRASE);
  await vault.importWallet(REF, ABANDON);
}

async function enable(): Promise<string> {
  const { agentAddress } = await vault.venues.approveAgent(VENUE);
  await vault.venues.confirmAgent({ ...VENUE, address: agentAddress });
  return agentAddress;
}

const pause = (): void => {
  store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'paused');
};
const purposes = (): string[] => store.signatures.map((s) => s.purpose);

beforeEach(async () => {
  now = new Date(Date.UTC(2026, 11, 26, 12));
  store = createMemoryStore();
  store.addWallet(REF);
  store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'ready');
  store.mandates.set(MANDATE, mandate());
  await openVault();
});

describe('orders', () => {
  it('are judged, recorded, and answered with the sign-in of the trading key, never of the wallet', async () => {
    const agent = await enable();
    const action = open({}, [exit(), exit({ kind: 'take-profit', id: MANDATE, trigger: '170', price: '165' })]);
    const signed = await order(action);
    expect(signed.action).toEqual(action);
    expect(signed.signer).toBe(agent);
    expect(signed.nonce).toBe(now.getTime());
    expect(signed.expiresAfter).toBe(now.getTime() + 30_000);
    const text = `imperial:delegate-connect:${OWN}:${agent}:${String(signed.nonce)}`;
    const bytes = new TextEncoder().encode(text);
    expect(ed25519.verify(base58.decode(signed.signature as string), bytes, base58.decode(agent))).toBe(true);
    expect(store.signatures.at(-1)).toMatchObject({
      purpose: 'venue-order',
      mandateId: MANDATE,
      opening: 1,
      notional: units('15'),
    });
    // A nonce is good for one sign-in: the next order has another, also within the same millisecond.
    expect((await order(open())).nonce).toBeGreaterThan(signed.nonce);
  });

  it('that open risk stay in their mandate, the caps and the leverage, and wait while paused', async () => {
    await enable();
    await expect(order(open({ leverage: 4 }))).rejects.toThrow(/leverage/u);
    await expect(order(open({ price: '161' }))).rejects.toBeInstanceOf(MandateRefusedError);
    await expect(order(open({ side: 'sell', price: '139' }))).rejects.toThrow(/worse-price/u);
    await expect(order(open({ size: '0.2' }))).rejects.toThrow(/order-too-large/u);
    await expect(order(open(), { mandateId: null })).rejects.toBeInstanceOf(MandateRefusedError);
    store.mandates.set(MANDATE, mandate({ maxOrderNotional: '1000', maxTotalNotional: '1000' }));
    await expect(order(open({ size: '0.21' }))).rejects.toBeInstanceOf(PlatformLimitError);
    pause();
    await expect(order(open())).rejects.toBeInstanceOf(WalletPausedError);
    expect(purposes()).toEqual([]);
  });

  it('that close or protect need no mandate, also while paused', async () => {
    await enable();
    pause();
    const close: ImperialOrder = {
      type: 'close',
      symbol: 'SOL',
      close: { id: ENTRY_ID, side: 'sell', size: '0.1', price: '140' },
    };
    const protect: ImperialOrder = { type: 'protect', symbol: 'SOL', exit: exit() };
    const trail: ImperialOrder = {
      type: 'trail',
      symbol: 'SOL',
      trailing: { id: EXIT_ID, side: 'sell', size: '0.1', distance: '1.5', activation: '155' },
    };
    const atOnce: ImperialOrder = { ...trail, trailing: { ...trail.trailing, activation: null } };
    for (const action of [close, protect, trail, atOnce]) {
      expect((await order(action, { mandateId: null })).action).toEqual(action);
      expect(store.signatures.at(-1)).toMatchObject({ mandateId: null, opening: 0, notional: 0n });
    }
  });

  it('it does not know are refused, and nothing is signed for them', async () => {
    await enable();
    const refused = [
      loose({ ...open(), wallet: STRANGER }),
      loose({ ...open(), type: 'transfer' }),
      open({ price: '1e3' }),
      open({ leverage: 2.5 }),
      open({}, [exit({ side: 'buy' })]),
      open({}, [exit({ size: '0.05' })]),
      open({}, [exit(), exit(), exit()]),
      loose({
        type: 'trail',
        symbol: 'SOL',
        trailing: { id: EXIT_ID, side: 'sell', size: '0.1', distance: '1%', activation: null },
      }),
      loose({ type: 'update_leverage', data: { symbol: 'SOL', leverage: 2 } }),
    ];
    for (const action of refused) await expect(order(action)).rejects.toBeInstanceOf(ActionRefusedError);
    for (const ms of [0, 60_001]) {
      await expect(order(open(), { expiresAfter: now.getTime() + ms })).rejects.toBeInstanceOf(ActionRefusedError);
    }
    expect(purposes()).toEqual([]);
  });

  it('are cancelled one at a time, always', async () => {
    const action = { type: 'cancel' as const, symbol: 'SOL', id: ENTRY_ID, order: STRANGER };
    const cancel = () => vault.venues.cancel({ ...VENUE, action, expiresAfter: null });
    await expect(cancel()).rejects.toBeInstanceOf(NoTradingKeyError);
    await enable();
    pause();
    expect((await cancel()).action).toEqual(action);
    expect(purposes()).toEqual(['venue-cancel']);
  });
});

describe('transactions', () => {
  const own = imperialAccounts(OWN);
  const budget: TestInstruction[] = [
    { program: COMPUTE_BUDGET_PROGRAM, accounts: [], data: solana.computeLimit(60_000) },
    { program: COMPUTE_BUDGET_PROGRAM, accounts: [], data: solana.computePrice(1000n) },
  ];
  const u64 = (value: bigint): number[] => {
    const bytes = Buffer.alloc(8);
    bytes.writeBigUInt64LE(value);
    return [...bytes];
  };
  const opening: TestInstruction = {
    program: IMPERIAL_PROGRAM,
    accounts: [own.user, OWN, OWN, SYSTEM_PROGRAM],
    data: Uint8Array.from([2, ...u64(BigInt(own.userBump))]),
  };
  const creation: TestInstruction = {
    program: ASSOCIATED_TOKEN_PROGRAM,
    accounts: [OWN, own.profileUsdc, own.profile, USDC, SYSTEM_PROGRAM, SPL_CLASSIC_PROGRAM],
    data: Uint8Array.of(1),
  };
  const transfer = (amount: bigint, over: Partial<TestInstruction> = {}): TestInstruction => ({
    program: SPL_CLASSIC_PROGRAM,
    accounts: [own.walletUsdc, own.profileUsdc, OWN],
    data: Uint8Array.from([3, ...u64(amount)]),
    ...over,
  });
  const withdrawal = (amount: bigint, over: Partial<TestInstruction> = {}, profile = 0n): TestInstruction => ({
    program: IMPERIAL_PROGRAM,
    accounts: [own.profile, own.user, OWN, own.profileUsdc, own.walletUsdc, USDC, SPL_CLASSIC_PROGRAM],
    data: Uint8Array.from([0x0d, ...u64(profile), ...u64(amount)]),
    ...over,
  });
  const keyChange = (address: string | null): TestInstruction => ({
    program: IMPERIAL_PROGRAM,
    accounts: [own.user, OWN],
    data: Uint8Array.from([0x22, ...(address === null ? new Uint8Array(32) : base58.decode(address))]),
  });
  const base64 = (message: Uint8Array): string => Buffer.from(message).toString('base64');
  const deposit = (message: Uint8Array) => vault.venues.deposit({ ...VENUE, transaction: base64(message) });
  const call = (kind: 'withdraw' | 'trading-key', message: Uint8Array) =>
    vault.venues.call({ ...VENUE, kind, transaction: base64(message) });
  const stranger = (instruction: TestInstruction, at: number): TestInstruction => ({
    ...instruction,
    accounts: instruction.accounts.map((a, i) => (i === at ? STRANGER : a)),
  });

  it('know the addresses of a wallet on Imperial', () => {
    // A public account and its first sub-account, as Imperial lists them.
    expect(imperialAccounts('EbiuyC5KjmHnomVa3TNkAD6af5UpJpUwYv5SxhV1uvhB').profile).toBe(
      '8o3ogzpMEeSLqWghFE3acp1sWMJnQouNuKCmwJkjPiGq',
    );
  });

  it("deposit into the wallet's own account, which the first one opens; never while paused", async () => {
    const message = v0Message(OWN, [...budget, opening, creation, transfer(15_000_000n)]);
    const signed = await deposit(message);
    expect(signed.amount).toBe('15000000');
    const bytes = Uint8Array.from(Buffer.from(signed.signed, 'base64'));
    expect(ed25519.verify(bytes.subarray(1, 65), message, base58.decode(OWN))).toBe(true);
    expect((await deposit(legacyMessage(OWN, [transfer(1_000_000n)]))).amount).toBe('1000000');
    expect(purposes()).toEqual(['venue-deposit', 'venue-deposit']);
    pause();
    await expect(deposit(message)).rejects.toBeInstanceOf(WalletPausedError);
  });

  it('refuse every other deposit', async () => {
    const good = transfer(15_000_000n);
    const refused = [
      legacyMessage(OWN, [transfer(999_999n)]),
      legacyMessage(OWN, [stranger(good, 1)]),
      legacyMessage(OWN, [stranger(good, 2)]),
      legacyMessage(OWN, [good, good]),
      legacyMessage(OWN, [good, opening]),
      legacyMessage(OWN, [creation, creation, good]),
      legacyMessage(OWN, [stranger(creation, 2), good]),
      legacyMessage(OWN, [stranger(opening, 1), good]),
      legacyMessage(OWN, [{ ...opening, data: Uint8Array.from([2, ...u64(1n)]) }, good]),
      legacyMessage(OWN, [{ ...good, data: Uint8Array.from([4, ...u64(15_000_000n)]) }]),
      legacyMessage(OWN, [keyChange(STRANGER), good]),
      legacyMessage(OWN, [withdrawal(1n), good]),
      legacyMessage(OWN, [
        good,
        { program: SYSTEM_PROGRAM, accounts: [OWN, STRANGER], data: solana.systemTransfer(1n) },
      ]),
      legacyMessage(STRANGER, [good]),
      legacyMessage(OWN, [creation]),
      v0Message(OWN, [good], [own.profileUsdc]),
    ];
    for (const message of refused) await expect(deposit(message)).rejects.toBeInstanceOf(TransactionRefusedError);
    expect(purposes()).toEqual([]);
  });

  it('withdraw to the wallet itself, also while paused', async () => {
    pause();
    const signed = await call('withdraw', legacyMessage(OWN, [...budget, withdrawal(7_500_000n)]));
    expect(signed.amount).toBe('7500000');
    expect(purposes()).toEqual(['venue-withdraw']);
    const refused = [
      legacyMessage(OWN, [withdrawal(0n)]),
      legacyMessage(OWN, [withdrawal(1n, {}, 1n)]),
      legacyMessage(OWN, [stranger(withdrawal(1n), 4)]),
      legacyMessage(OWN, [stranger(withdrawal(1n), 2)]),
      legacyMessage(OWN, [withdrawal(1n), withdrawal(1n)]),
      legacyMessage(OWN, [transfer(15_000_000n)]),
      legacyMessage(OWN, [keyChange(null)]),
      legacyMessage(OWN, budget),
    ];
    for (const message of refused) {
      await expect(call('withdraw', message)).rejects.toBeInstanceOf(TransactionRefusedError);
    }
    expect(purposes()).toEqual(['venue-withdraw']);
  });

  it('register only the trading key made here, which signs nothing until it is confirmed', async () => {
    const first = await vault.venues.approveAgent(VENUE);
    expect(first).toMatchObject({ pending: true, actions: [] });
    const { agentAddress } = await vault.venues.approveAgent(VENUE);
    await expect(order(open())).rejects.toBeInstanceOf(NoTradingKeyError);
    for (const address of [first.agentAddress, STRANGER, OWN]) {
      await expect(call('trading-key', legacyMessage(OWN, [keyChange(address)]))).rejects.toBeInstanceOf(
        TransactionRefusedError,
      );
    }
    const message = legacyMessage(OWN, [keyChange(agentAddress)]);
    expect((await call('trading-key', message)).amount).toBe('0');
    expect(purposes()).toEqual(['venue-agent']);
    await vault.venues.confirmAgent({ ...VENUE, address: agentAddress });
    expect((await order(open())).signer).toBe(agentAddress);
    pause();
    await expect(call('trading-key', message)).rejects.toBeInstanceOf(WalletPausedError);
    await expect(call('trading-key', legacyMessage(OWN, [keyChange(null)]))).resolves.toMatchObject({ amount: '0' });
  });

  it('are signed for this venue alone, on the mainnet', async () => {
    const transaction = base64(legacyMessage(OWN, [withdrawal(1n)]));
    await expect(
      vault.venues.call({ ...VENUE, venue: 'venue:pacifica', kind: 'withdraw', transaction }),
    ).rejects.toBeInstanceOf(ActionRefusedError);
    await expect(vault.venues.withdraw({ ...VENUE, amount: '5' })).rejects.toBeInstanceOf(ActionRefusedError);
    store = createMemoryStore();
    store.addWallet(REF);
    store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'ready');
    await openVault('testnet');
    const testnet = { ...VENUE, network: 'testnet' as const };
    await expect(vault.venues.approveAgent(testnet)).rejects.toBeInstanceOf(ActionRefusedError);
    await expect(vault.venues.call({ ...testnet, kind: 'withdraw', transaction })).rejects.toBeInstanceOf(
      ActionRefusedError,
    );
  });
});
