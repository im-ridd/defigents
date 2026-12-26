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
  SignerLockedError,
  TransactionRefusedError,
  WalletPausedError,
} from '../../errors.ts';
import { COMPUTE_BUDGET_PROGRAM, SYSTEM_PROGRAM } from '../../signing/solana.ts';
import { createVault, type Vault } from '../../vault/vault.ts';
import { parseUnits } from '../decimal.ts';
import type { MandateRecord } from '../policy.ts';
import type { OrderRequest, SignedVenueAction, VenueNetwork } from '../types.ts';
import type { PacificaCancel, PacificaOrder } from './actions.ts';
import { depositAccounts } from './deposit.ts';
import { PACIFICA, PACIFICA_DEPOSIT } from './network.ts';
import { pacificaText } from './signing.ts';

const REF = { tenantId: TENANT_A, walletId: WALLET_1 };
const VENUE = { ...REF, venue: PACIFICA, network: 'mainnet' as const };
const MANDATE = '55555555-5555-4555-8555-555555555555';
const CLIENT_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const EXIT_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3302';
/** First Solana address of the public `abandon … about` phrase. */
const OWN = 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk';
/** Addresses reserved for documentation (RFC 5737). */
const SERVER = '203.0.113.7';
const OTHER_SERVER = '203.0.113.8';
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
    venue: PACIFICA,
    network: 'mainnet',
    markets: [{ asset: 'venue:pacifica/perp:SOL', venueRef: 'SOL', maxBuyPrice: '160', minSellPrice: '140' }],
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

type CreateOrder = Extract<PacificaOrder, { type: 'create_order' }>;
const limit = (over: Partial<CreateOrder['data']> = {}): CreateOrder => ({
  type: 'create_order',
  data: {
    symbol: 'SOL',
    side: 'bid',
    price: '150',
    amount: '0.1',
    tif: 'IOC',
    reduce_only: false,
    client_order_id: CLIENT_ID,
    ...over,
  },
});

const order = (action: PacificaOrder, over: Partial<OrderRequest> = {}): Promise<SignedVenueAction> =>
  vault.venues.order({ ...VENUE, mandateId: MANDATE, action, expiresAfter: null, ...over });
/** An action the types do not allow, as a caller could still send it. */
const loose = (type: string, data: Record<string, unknown>): PacificaOrder =>
  ({ type, data }) as unknown as PacificaOrder;
const cancel = (action: PacificaCancel, expiresAfter: number | null = null): Promise<SignedVenueAction> =>
  vault.venues.cancel({ ...VENUE, action, expiresAfter });

/** Whether `address` signed exactly the action as answered. */
function signedBy(signed: SignedVenueAction, address: string): boolean {
  const { type, data } = signed.action as { type: string; data: Record<string, string> };
  const windowMs = (signed.expiresAfter ?? 0) - signed.nonce;
  const text = pacificaText({ type, data, timestamp: signed.nonce, windowMs });
  return ed25519.verify(
    base58.decode(signed.signature as string),
    new TextEncoder().encode(text),
    base58.decode(address),
  );
}

async function openVault(network: VenueNetwork, tradingKeyIps: readonly string[]): Promise<void> {
  vault = createVault({
    store,
    kdf: LIGHT_KDF,
    venues: {
      network,
      caps: { maxOrderNotional: units('30'), maxDailyNotional: units('60'), maxOpeningPerMinute: 5 },
      tradingKeyIps,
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

beforeEach(async () => {
  now = new Date(Date.UTC(2026, 11, 25, 12));
  store = createMemoryStore();
  store.addWallet(REF);
  store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'ready');
  store.mandates.set(MANDATE, mandate());
  await openVault('mainnet', [SERVER, OTHER_SERVER]);
});

describe('the trading key', () => {
  it('is linked, limited to the addresses of the server and checked, in this order, by the wallet itself', async () => {
    const { agentAddress, pending, actions } = await vault.venues.approveAgent(VENUE);
    expect(pending).toBe(true);
    expect(actions.map((a) => a.action)).toEqual([
      { type: 'bind_agent_wallet', data: { agent_wallet: agentAddress } },
      { type: 'add_agent_whitelisted_ip', data: { agent_wallet: agentAddress, ip_address: SERVER } },
      { type: 'add_agent_whitelisted_ip', data: { agent_wallet: agentAddress, ip_address: OTHER_SERVER } },
      { type: 'set_agent_ip_whitelist_enabled', data: { agent_wallet: agentAddress, enabled: true } },
      { type: 'list_agent_ip_whitelist', data: { api_agent_key: agentAddress } },
    ]);
    expect(actions.every((a) => a.signer === OWN && signedBy(a, OWN))).toBe(true);
    const nonces = actions.map((a) => a.nonce);
    expect(nonces).toEqual([...new Set(nonces)].sort((a, b) => a - b));
    expect(store.signatures.map((s) => s.purpose)).toEqual(actions.map(() => 'venue-agent'));
  });

  it('signs nothing until the exchange confirmed the limit', async () => {
    const { agentAddress } = await vault.venues.approveAgent(VENUE);
    await expect(order(limit())).rejects.toBeInstanceOf(NoTradingKeyError);
    await expect(cancel({ type: 'cancel_order', data: { symbol: 'SOL', order_id: 7 } })).rejects.toBeInstanceOf(
      NoTradingKeyError,
    );
    expect(await vault.venues.tradingAddress(VENUE)).toEqual({ address: null });
    await expect(vault.venues.confirmAgent({ ...VENUE, address: OWN })).rejects.toBeInstanceOf(ActionRefusedError);
    await vault.venues.confirmAgent({ ...VENUE, address: agentAddress });
    // Said twice (an answer got lost): the same key stays active.
    await vault.venues.confirmAgent({ ...VENUE, address: agentAddress });
    expect(await vault.venues.tradingAddress(VENUE)).toEqual({ address: agentAddress });
    const signed = await order(limit());
    expect(signed.signer).toBe(agentAddress);
    expect(signedBy(signed, agentAddress)).toBe(true);
  });

  it('revokes the earlier keys before linking a new one, and never signs with them again', async () => {
    const first = await enable();
    const { agentAddress: second, actions } = await vault.venues.approveAgent(VENUE);
    expect(actions.slice(0, 2).map((a) => a.action)).toEqual([
      { type: 'revoke_agent_wallet', data: { agent_wallet: first } },
      { type: 'bind_agent_wallet', data: { agent_wallet: second } },
    ]);
    await expect(order(limit())).rejects.toBeInstanceOf(NoTradingKeyError);
    await expect(vault.venues.confirmAgent({ ...VENUE, address: first })).rejects.toBeInstanceOf(ActionRefusedError);
    await vault.venues.confirmAgent({ ...VENUE, address: second });
    expect((await order(limit())).signer).toBe(second);
  });

  it('is not made without an address to limit it to, nor for a paused wallet', async () => {
    pause();
    await expect(vault.venues.approveAgent(VENUE)).rejects.toBeInstanceOf(WalletPausedError);
    expect(store.venueKeys).toEqual([]);
    store = createMemoryStore();
    store.addWallet(REF);
    store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'ready');
    await openVault('mainnet', []);
    await expect(vault.venues.approveAgent(VENUE)).rejects.toThrow(/address its trading keys may work from/u);
    expect(store.venueKeys).toEqual([]);
  });

  it('is forgotten on lock and opened again after it', async () => {
    const agent = await enable();
    vault.lock();
    await expect(order(limit())).rejects.toBeInstanceOf(SignerLockedError);
    await vault.unlock(PASSPHRASE);
    expect((await order(limit())).signer).toBe(agent);
  });
});

describe('orders', () => {
  beforeEach(enable);

  it('writes the order again and records what the mandate used', async () => {
    const signed = await order(
      limit({ price: '0150.0', amount: '0.10', stop_loss: { stop_price: '140.0', client_order_id: EXIT_ID } }),
      { expiresAfter: now.getTime() + 10_000 },
    );
    expect(signed.action).toEqual({
      type: 'create_order',
      data: {
        symbol: 'SOL',
        side: 'bid',
        price: '150',
        amount: '0.1',
        tif: 'IOC',
        reduce_only: false,
        client_order_id: CLIENT_ID,
        stop_loss: { stop_price: '140', client_order_id: EXIT_ID },
      },
    });
    expect((signed.expiresAfter ?? 0) - signed.nonce).toBe(10_000);
    expect(store.signatures.at(-1)).toMatchObject({
      purpose: 'venue-order',
      mandateId: MANDATE,
      opening: 1,
      notional: units('15'),
    });
  });

  describe("of the exchange's own trailing stop (ADR 0058)", () => {
    const STRATEGY = '3f2504e0-4f89-41d3-9a0c-0305e82c3303';
    const params = {
      symbol: 'SOL',
      side: 'ask',
      direction: 'exit',
      size_mode: 'defined',
      amount: '0.10',
      trail_bps: 100,
      trigger_price_type: 'mark',
      child_order_type: 'market',
      reduce_only: true,
      slippage_percent: '5',
    };
    const trailing = (over: Record<string, unknown> = {}, type = 'trailing_stop') =>
      order(loose('create_order_strategy', { strategy_type: type, params: { ...params, ...over } }), {
        mandateId: null,
      });

    it('are signed without a mandate, also while paused, as are their cancels', async () => {
      pause();
      const tied = { purpose: 'position_exit', position_id: STRATEGY, activation_price: '155.0' };
      const signed = await trailing(tied);
      expect(signed.action).toEqual({
        type: 'create_order_strategy',
        data: {
          strategy_type: 'trailing_stop',
          params: { ...params, amount: '0.1', ...tied, activation_price: '155' },
        },
      });
      expect(store.signatures.at(-1)).toMatchObject({ purpose: 'venue-order', opening: 0, notional: 0n });
      const action = { type: 'cancel_order_strategy' as const, data: { strategy_id: STRATEGY } };
      expect((await cancel(action)).action).toEqual(action);
    });

    it('are refused when they could open a position, and so is any other strategy', async () => {
      for (const over of [
        { reduce_only: false },
        { direction: 'entry' },
        { trail_value: '2' },
        { trail_bps: undefined },
        { purpose: 'position_exit' },
        { client_order_id: CLIENT_ID },
      ]) {
        await expect(trailing(over)).rejects.toBeInstanceOf(ActionRefusedError);
      }
      await expect(trailing({}, 'twap')).rejects.toBeInstanceOf(ActionRefusedError);
    });
  });

  it('refuses what falls outside the mandate or over the caps', async () => {
    await expect(order(limit({ symbol: 'BTC' }))).rejects.toThrow(/market/u);
    await expect(order(limit({ price: '161', amount: '0.01' }))).rejects.toThrow(/worse-price/u);
    await expect(order(limit({ side: 'ask', price: '139' }))).rejects.toThrow(/worse-price/u);
    await expect(order(limit({ amount: '0.14' }))).rejects.toThrow(/order-too-large/u);
    await expect(order(limit(), { mandateId: null })).rejects.toBeInstanceOf(MandateRefusedError);
    store.mandates.set(MANDATE, mandate({ venue: 'venue:hyperliquid' }));
    await expect(order(limit())).rejects.toThrow(/wrong-venue/u);
    store.mandates.set(MANDATE, mandate({ maxOrderNotional: '500', maxTotalNotional: '5000' }));
    await expect(order(limit({ amount: '0.21' }))).rejects.toBeInstanceOf(PlatformLimitError);
  });

  it('signs what only reduces without a mandate, also while paused', async () => {
    pause();
    await expect(order(limit())).rejects.toBeInstanceOf(WalletPausedError);
    await order(limit({ side: 'ask', price: '1', amount: '5', reduce_only: true }), { mandateId: null });
    const exits: PacificaOrder = {
      type: 'set_position_tpsl',
      data: {
        symbol: 'SOL',
        side: 'ask',
        take_profit: { stop_price: '160', limit_price: '159.5', client_order_id: CLIENT_ID, amount: '0.05' },
        stop_loss: { stop_price: '140', client_order_id: EXIT_ID, trigger_price_type: 'mark_price' },
      },
    };
    expect((await order(exits, { mandateId: null })).action).toEqual(exits);
    const stop: PacificaOrder = {
      type: 'create_stop_order',
      data: {
        symbol: 'SOL',
        side: 'ask',
        reduce_only: true,
        stop_order: { stop_price: '140', client_order_id: EXIT_ID, amount: '0.1' },
      },
    };
    expect((await order(stop, { mandateId: null })).action).toEqual(stop);
    expect(store.signatures.at(-1)).toMatchObject({ mandateId: null, opening: 0, notional: 0n });
  });

  it('changes leverage and margin mode only inside a mandate, isolated unless allowed', async () => {
    const leverage = (value: number): PacificaOrder => ({
      type: 'update_leverage',
      data: { symbol: 'SOL', leverage: value },
    });
    const isolated = (is_isolated: boolean): PacificaOrder => ({
      type: 'update_margin_mode',
      data: { symbol: 'SOL', is_isolated },
    });
    expect((await order(leverage(3))).action).toEqual(leverage(3));
    expect((await order(isolated(true))).action).toEqual(isolated(true));
    await expect(order(leverage(4))).rejects.toThrow(/leverage/u);
    await expect(order(isolated(false))).rejects.toThrow(/margin/u);
    await expect(order(isolated(true), { mandateId: null })).rejects.toBeInstanceOf(MandateRefusedError);
    pause();
    await expect(order(leverage(2))).rejects.toBeInstanceOf(WalletPausedError);
  });

  it('refuses what it does not know, what the exchange would price itself and what could open risk', async () => {
    const plain = limit().data;
    const stop = { stop_price: '140', client_order_id: EXIT_ID };
    const refused = [
      loose('create_market_order', { ...plain, slippage_percent: '0.5' }),
      loose('create_order', { ...plain, symbol: 'SOL-USDC' }),
      loose('create_order', { ...plain, tif: 'TOB' }),
      loose('create_order', { ...plain, builder_code: 'someone' }),
      loose('create_order', { ...plain, client_order_id: undefined }),
      loose('create_order', { ...plain, price: '1e3' }),
      loose('create_stop_order', { symbol: 'SOL', side: 'bid', reduce_only: false, stop_order: stop }),
      loose('set_position_tpsl', { symbol: 'SOL', side: 'ask' }),
      loose('update_leverage', { symbol: 'SOL', leverage: 2.5 }),
      loose('transfer_funds', { to: OWN, amount: '5' }),
      loose('withdraw', { amount: '5' }),
      loose('bind_agent_wallet', { agent_wallet: OWN }),
    ];
    for (const action of refused) await expect(order(action)).rejects.toBeInstanceOf(ActionRefusedError);
    expect(store.signatures.filter((s) => s.purpose === 'venue-order')).toEqual([]);
  });

  it('gives an order at most a minute to reach the exchange', async () => {
    const at = (ms: number) => order(limit(), { expiresAfter: now.getTime() + ms });
    await expect(at(0)).rejects.toBeInstanceOf(ActionRefusedError);
    await expect(at(60_001)).rejects.toBeInstanceOf(ActionRefusedError);
    const signed = await order(limit());
    expect((signed.expiresAfter ?? 0) - signed.nonce).toBe(30_000);
  });
});

describe('cancels', () => {
  beforeEach(enable);

  it('always signs them, one order at a time, by either id', async () => {
    pause();
    const byId: PacificaCancel = { type: 'cancel_order', data: { symbol: 'SOL', order_id: 42 } };
    const byOurs: PacificaCancel = { type: 'cancel_stop_order', data: { symbol: 'SOL', client_order_id: EXIT_ID } };
    expect((await cancel(byId)).action).toEqual(byId);
    expect((await cancel(byOurs)).action).toEqual(byOurs);
    await expect(cancel(loose('cancel_all_orders', {}) as unknown as PacificaCancel)).rejects.toBeInstanceOf(
      ActionRefusedError,
    );
    await expect(cancel(byId, now.getTime() - 1)).rejects.toBeInstanceOf(ActionRefusedError);
    expect(store.signatures.filter((s) => s.purpose === 'venue-cancel')).toHaveLength(2);
  });
});

describe('withdrawals and deposits', () => {
  const budget: TestInstruction[] = [
    { program: COMPUTE_BUDGET_PROGRAM, accounts: [], data: solana.computeLimit(60_000) },
    { program: COMPUTE_BUDGET_PROGRAM, accounts: [], data: solana.computePrice(1000n) },
  ];
  /** The data of a deposit seen on the chain on 2026-12-25, with another amount. */
  const depositData = (amount: bigint, name = 'f223c68952e1f2b6'): Uint8Array => {
    const bytes = Buffer.alloc(16);
    bytes.write(name, 'hex');
    bytes.writeBigUInt64LE(amount, 8);
    return Uint8Array.from(bytes);
  };
  const depositOf = (amount: bigint, over: Partial<TestInstruction> = {}): TestInstruction => ({
    program: PACIFICA_DEPOSIT.program,
    accounts: depositAccounts(OWN),
    data: depositData(amount),
    ...over,
  });
  const base64 = (message: Uint8Array): string => Buffer.from(message).toString('base64');
  const deposit = (message: Uint8Array) => vault.venues.deposit({ ...VENUE, transaction: base64(message) });

  it('withdraws with the wallet key and no destination, from 1 USDC, also while paused', async () => {
    pause();
    const signed = await vault.venues.withdraw({ ...VENUE, amount: '5.50' });
    expect(signed.action).toEqual({ type: 'withdraw', data: { amount: '5.5' } });
    expect(signed.signer).toBe(OWN);
    expect(signedBy(signed, OWN)).toBe(true);
    await expect(vault.venues.withdraw({ ...VENUE, amount: '0.99' })).rejects.toThrow(/from 1 USDC/u);
    await expect(vault.venues.withdraw({ ...VENUE, amount: '1e3' })).rejects.toBeInstanceOf(ActionRefusedError);
  });

  it('has no spot balance to move USDC to', async () => {
    await expect(vault.venues.classTransfer({ ...VENUE, amount: '5', toPerp: true })).rejects.toBeInstanceOf(
      ActionRefusedError,
    );
  });

  it('knows the accounts of a deposit, as the program lists them', () => {
    expect(depositAccounts(OWN).slice(2)).toEqual([
      '9Gdmhq4Gv1LnNMp7aiS1HSVd7pNnXNMsbuXALCQRmGjY',
      '72R843XwZxqWhsJceARQQTTbYtWy6Zw9et2YV4FpRHTa',
      'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
      'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
      'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      '11111111111111111111111111111111',
      '2cPFdP7ADcdQE2rG9BqASYAVosZv3PX5yCyTdYCfGq8V',
      'PCFA5iYgmqK6MqPhWNKg7Yv7auX7VZ4Cx7T1eJyrAMH',
    ]);
  });

  it('deposits only through the program of the exchange, from 10 USDC, never while paused', async () => {
    const message = v0Message(OWN, [...budget, depositOf(15_000_000n)]);
    const signed = await deposit(message);
    expect(signed.amount).toBe('15000000');
    const bytes = Uint8Array.from(Buffer.from(signed.signed, 'base64'));
    expect(bytes[0]).toBe(1);
    expect(base58.encode(bytes.subarray(1, 65))).toBe(signed.hash);
    expect(ed25519.verify(bytes.subarray(1, 65), message, base58.decode(OWN))).toBe(true);
    expect(store.signatures.at(-1)).toMatchObject({ purpose: 'venue-deposit' });
    pause();
    await expect(deposit(message)).rejects.toBeInstanceOf(WalletPausedError);
  });

  it('refuses every other message', async () => {
    const stranger = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
    const swapped = (at: number): string[] => depositAccounts(OWN).map((a, i) => (i === at ? stranger : a));
    const extra: TestInstruction = {
      program: SYSTEM_PROGRAM,
      accounts: [OWN, stranger],
      data: solana.systemTransfer(1n),
    };
    const refused = [
      legacyMessage(OWN, [depositOf(9_999_999n)]),
      legacyMessage(OWN, [depositOf(15_000_000n, { data: depositData(15_000_000n, 'f223c68952e1f2b7') })]),
      legacyMessage(OWN, [depositOf(15_000_000n, { data: Uint8Array.from([...depositData(15_000_000n), 0]) })]),
      legacyMessage(OWN, [depositOf(15_000_000n, { accounts: swapped(1) })]),
      legacyMessage(OWN, [depositOf(15_000_000n, { accounts: swapped(3) })]),
      legacyMessage(OWN, [depositOf(15_000_000n, { accounts: [...depositAccounts(OWN), stranger] })]),
      legacyMessage(OWN, [depositOf(15_000_000n, { program: stranger })]),
      legacyMessage(OWN, [depositOf(15_000_000n), depositOf(15_000_000n)]),
      legacyMessage(OWN, [depositOf(15_000_000n), extra]),
      legacyMessage(stranger, [depositOf(15_000_000n)]),
      legacyMessage(OWN, budget),
      v0Message(OWN, [depositOf(15_000_000n)], [PACIFICA_DEPOSIT.vault]),
    ];
    for (const message of refused) await expect(deposit(message)).rejects.toBeInstanceOf(TransactionRefusedError);
    await expect(vault.venues.deposit({ ...VENUE, transaction: '' })).rejects.toBeInstanceOf(TransactionRefusedError);
    expect(store.signatures.filter((s) => s.purpose === 'venue-deposit')).toEqual([]);
  });

  it('deposits nothing on the testnet', async () => {
    store = createMemoryStore();
    store.addWallet(REF);
    store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'ready');
    await openVault('testnet', [SERVER]);
    const transaction = base64(legacyMessage(OWN, [depositOf(15_000_000n)]));
    await expect(vault.venues.deposit({ ...VENUE, network: 'testnet', transaction })).rejects.toBeInstanceOf(
      ActionRefusedError,
    );
  });
});
