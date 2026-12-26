import { secp256k1 } from '@noble/curves/secp256k1';
import { keccak_256 } from '@noble/hashes/sha3';
import { encodeFunctionData, erc20Abi, serializeTransaction } from 'viem';
import { beforeEach, describe, expect, it } from 'vitest';
import { ABANDON, LIGHT_KDF, PASSPHRASE, TENANT_A, TENANT_B, WALLET_1, WALLET_2 } from '../../test/fixtures.ts';
import { createMemoryStore, type MemoryStore } from '../../test/memory-store.ts';
import {
  ActionRefusedError,
  MandateRefusedError,
  NoTradingKeyError,
  PlatformLimitError,
  SignerLockedError,
  TransactionRefusedError,
  WalletPausedError,
} from '../errors.ts';
import { toHex } from '../keys/bytes.ts';
import { createVault, type Vault } from '../vault/vault.ts';
import { parseUnits } from './decimal.ts';
import type { OrderAction } from './hyperliquid/actions.ts';
import type { Packable } from './hyperliquid/msgpack.ts';
import { HYPERLIQUID, HYPERLIQUID_NETWORKS } from './hyperliquid/network.ts';
import { l1Digest, userSignedDigest, type HyperliquidSignature } from './hyperliquid/signing.ts';
import type { MandateRecord } from './policy.ts';
import type { OrderRequest, SignedVenueAction } from './types.ts';

const REF = { tenantId: TENANT_A, walletId: WALLET_1 };
const VENUE = { ...REF, venue: HYPERLIQUID, network: 'testnet' as const };
const MANDATE = '55555555-5555-4555-8555-555555555555';
const CLOID = '0x3f2504e04f8941d39a0c0305e82c3301';
const BTC = 3;
/** First address of the public `abandon … about` phrase. */
const OWN = '0x9858effd232b4033e47d90003d41ec34ecaeda94';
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
    venue: HYPERLIQUID,
    network: 'testnet',
    markets: [
      { asset: 'venue:hyperliquid/perp:BTC', venueRef: String(BTC), maxBuyPrice: '110000', minSellPrice: '90000' },
    ],
    sides: ['buy', 'sell'],
    maxOrderNotional: '300',
    maxTotalNotional: '500',
    maxLeverage: 3,
    crossMargin: false,
    reduceOnly: false,
    expiresAt: new Date(now.getTime() + 3_600_000),
    revokedAt: null,
    ...over,
  };
}

interface Line {
  b?: boolean;
  p?: string;
  s?: string;
  r?: boolean;
  a?: number;
  trigger?: boolean;
}

function orderAction(lines: Line[], grouping: 'na' | 'normalTpsl' | 'positionTpsl' = 'na'): OrderAction {
  return {
    type: 'order',
    grouping,
    orders: lines.map((l, i) => ({
      a: l.a ?? BTC,
      b: l.b ?? true,
      p: l.p ?? '100000',
      s: l.s ?? '0.002',
      r: l.r ?? false,
      t: l.trigger
        ? { trigger: { isMarket: true, triggerPx: l.p ?? '100000', tpsl: 'sl' as const } }
        : { limit: { tif: 'Gtc' as const } },
      c: `${CLOID.slice(0, -1)}${String(i)}`,
    })),
  };
}

const order = (lines: Line[], over: Partial<OrderRequest> = {}): Promise<SignedVenueAction> =>
  vault.venues.order({ ...VENUE, mandateId: MANDATE, action: orderAction(lines), expiresAfter: null, ...over });

function recover(digest: Uint8Array, signature: HyperliquidSignature): string {
  const point = new secp256k1.Signature(BigInt(signature.r), BigInt(signature.s))
    .addRecoveryBit(signature.v - 27)
    .recoverPublicKey(digest);
  return `0x${toHex(keccak_256(point.toRawBytes(false).subarray(1)).subarray(12))}`;
}

const signatureOf = (signed: SignedVenueAction): HyperliquidSignature => signed.signature as HyperliquidSignature;
const l1Signer = (signed: SignedVenueAction): string =>
  recover(l1Digest(signed.action, signed.nonce, signed.expiresAfter, 'testnet'), signatureOf(signed));

async function approve(): Promise<string> {
  const { agentAddress } = await vault.venues.approveAgent(VENUE);
  return agentAddress;
}

beforeEach(async () => {
  now = new Date(Date.UTC(2026, 11, 15, 12));
  store = createMemoryStore();
  store.addWallet(REF);
  store.addWallet({ tenantId: TENANT_A, walletId: WALLET_2 });
  store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'ready');
  store.mandates.set(MANDATE, mandate());
  vault = createVault({
    store,
    kdf: LIGHT_KDF,
    venues: {
      network: 'testnet',
      caps: { maxOrderNotional: units('400'), maxDailyNotional: units('1000'), maxOpeningPerMinute: 3 },
      tradingKeyIps: [],
    },
    now: () => now,
  });
  await vault.initialize(PASSPHRASE);
  await vault.importWallet(REF, ABANDON);
});

describe('trading keys', () => {
  it('makes a trading key in the signer and has the wallet sign its approval', async () => {
    await expect(order([{}])).rejects.toBeInstanceOf(NoTradingKeyError);
    const { agentAddress, pending, actions } = await vault.venues.approveAgent(VENUE);
    const testnet = HYPERLIQUID_NETWORKS.testnet;
    const approval = actions[0]!;
    expect([pending, actions.length]).toEqual([false, 1]);
    expect(approval.action).toEqual({
      type: 'approveAgent',
      signatureChainId: '0x66eee',
      hyperliquidChain: 'Testnet',
      agentAddress,
      agentName: 'defigents',
      nonce: approval.nonce,
    });
    const digest = userSignedDigest('approveAgent', testnet.signatureChainId, {
      hyperliquidChain: 'Testnet',
      agentAddress,
      agentName: 'defigents',
      nonce: BigInt(approval.nonce),
    });
    expect(recover(digest, signatureOf(approval))).toBe(OWN);
    expect(approval.signer).toBe(OWN);
    expect(store.venueKeys).toHaveLength(1);

    const signed = await order([{}]);
    expect(l1Signer(signed)).toBe(agentAddress);
  });

  it('replaces the key on renewal and never uses the old address again', async () => {
    const first = await approve();
    const second = await approve();
    expect(second).not.toBe(first);
    expect(store.venueKeys.map((k) => [k.address, k.state])).toEqual([
      [first, 'replaced'],
      [second, 'active'],
    ]);
    expect(l1Signer(await order([{}]))).toBe(second);
  });

  it('tells the active trading address, also while locked, and only for its own network', async () => {
    expect(await vault.venues.tradingAddress(VENUE)).toEqual({ address: null });
    const agent = await approve();
    vault.lock();
    expect(await vault.venues.tradingAddress(VENUE)).toEqual({ address: agent });
    await expect(vault.venues.tradingAddress({ ...VENUE, network: 'mainnet' })).rejects.toBeInstanceOf(
      ActionRefusedError,
    );
    expect(await vault.venues.tradingAddress({ ...VENUE, tenantId: TENANT_B })).toEqual({ address: null });
  });

  it('forgets the trading key on lock, and opens it again after a passphrase change', async () => {
    const agent = await approve();
    vault.lock();
    await expect(order([{}])).rejects.toBeInstanceOf(SignerLockedError);
    await vault.unlock(PASSPHRASE);
    expect(await vault.changePassphrase(PASSPHRASE, 'another platform passphrase')).toBe(2);
    vault.lock();
    await vault.unlock('another platform passphrase');
    expect(l1Signer(await order([{}]))).toBe(agent);
  });
});

describe('orders', () => {
  beforeEach(approve);

  it('writes the action again in the SDK form and records what the mandate used', async () => {
    const signed = await order([{ p: '0100000.0', s: '0.00200' }], { expiresAfter: now.getTime() + 30_000 });
    expect(signed.action).toEqual({
      type: 'order',
      orders: [
        {
          a: BTC,
          b: true,
          p: '100000',
          s: '0.002',
          r: false,
          t: { limit: { tif: 'Gtc' } },
          c: `${CLOID.slice(0, -1)}0`,
        },
      ],
      grouping: 'na',
    });
    expect(signed.expiresAfter).toBe(now.getTime() + 30_000);
    expect(store.signatures.at(-1)).toMatchObject({
      purpose: 'venue-order',
      mandateId: MANDATE,
      opening: 1,
      notional: units('200'),
    });
  });

  it('gives every signature a nonce above the last, even within the same millisecond', async () => {
    const nonces = [(await order([{}])).nonce, (await order([{}])).nonce];
    expect(nonces[0]).toBe(now.getTime());
    expect(nonces[1]).toBe(now.getTime() + 1);
  });

  it('refuses what falls outside the mandate', async () => {
    const refusal = async (lines: Line[], over: Partial<OrderRequest> = {}): Promise<string> => {
      const error = await order(lines, over).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(MandateRefusedError);
      return (error as Error).message;
    };
    expect(await refusal([{ a: 0 }])).toMatch(/market/u);
    expect(await refusal([{ p: '120000', s: '0.001' }])).toMatch(/worse-price/u);
    expect(await refusal([{ b: false, p: '80000', s: '0.001' }])).toMatch(/worse-price/u);
    expect(await refusal([{ s: '0.004' }])).toMatch(/order-too-large/u);
    expect(await refusal([{}], { mandateId: null })).toMatch(/no-mandate/u);
    store.mandates.set(MANDATE, mandate({ sides: ['buy'] }));
    expect(await refusal([{ b: false, p: '95000', s: '0.001' }])).toMatch(/side/u);
    store.mandates.set(MANDATE, mandate({ revokedAt: now }));
    expect(await refusal([{}])).toMatch(/revoked/u);
    store.mandates.set(MANDATE, mandate({ expiresAt: now }));
    expect(await refusal([{}])).toMatch(/expired/u);
    store.mandates.set(MANDATE, mandate({ walletId: WALLET_2 }));
    expect(await refusal([{}])).toMatch(/other-wallet/u);
    store.mandates.set(MANDATE, mandate({ network: 'mainnet' }));
    expect(await refusal([{}])).toMatch(/wrong-venue/u);
    expect(store.signatures.filter((s) => s.purpose === 'venue-order')).toEqual([]);
  });

  it('counts the whole mandate across orders', async () => {
    await order([{ s: '0.002' }, { s: '0.002' }]);
    await expect(order([{ s: '0.0011' }])).rejects.toThrow(/total-exceeded/u);
    await order([{ s: '0.001' }]);
  });

  it('holds to the caps of the platform whatever the mandate says', async () => {
    const later = new Date(now.getTime() + 3 * 86_400_000);
    store.mandates.set(MANDATE, mandate({ maxOrderNotional: '5000', maxTotalNotional: '50000', expiresAt: later }));
    await expect(order([{ s: '0.0041' }])).rejects.toBeInstanceOf(PlatformLimitError);
    await order([{ s: '0.004' }]);
    await order([{ s: '0.004' }]);
    await expect(order([{ s: '0.0021' }])).rejects.toThrow(/daily-cap/u);
    await order([{ s: '0.001' }]);
    await expect(order([{ s: '0.001' }])).rejects.toThrow(/rate/u);
    now = new Date(now.getTime() + 61_000);
    await order([{ s: '0.001' }]);
    now = new Date(now.getTime() + 86_400_000);
    await order([{ s: '0.004' }]);
  });

  it('signs reduce-only orders without a mandate and outside it, also while paused', async () => {
    store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'paused');
    await expect(order([{}])).rejects.toBeInstanceOf(WalletPausedError);
    const closing = await order([{ b: false, p: '1', s: '5', r: true, a: 0 }], { mandateId: null });
    expect(store.signatures.at(-1)).toMatchObject({ mandateId: null, opening: 0, notional: 0n });
    expect(closing.nonce).toBeGreaterThan(0);
  });

  it('wants grouped take profits and stops to be reduce-only triggers', async () => {
    const action = orderAction([{}, { b: false, r: true, trigger: true }], 'normalTpsl');
    await vault.venues.order({ ...VENUE, mandateId: MANDATE, action, expiresAfter: null });
    const loose = orderAction([{}, { b: false, trigger: true }], 'normalTpsl');
    await expect(
      vault.venues.order({ ...VENUE, mandateId: MANDATE, action: loose, expiresAfter: null }),
    ).rejects.toBeInstanceOf(ActionRefusedError);
    const position = orderAction([{ b: false, r: false, trigger: true }], 'positionTpsl');
    await expect(
      vault.venues.order({ ...VENUE, mandateId: MANDATE, action: position, expiresAfter: null }),
    ).rejects.toBeInstanceOf(ActionRefusedError);
  });

  it('signs a trailing stop that only closes without a mandate, also while paused, and no other (ADR 0058)', async () => {
    const trailing = (over: Record<string, unknown> = {}): Promise<SignedVenueAction> =>
      vault.venues.order({
        ...VENUE,
        mandateId: null,
        action: {
          type: 'trailingStop',
          asset: BTC,
          isBuy: false,
          sz: '0.0020',
          reduceOnly: true,
          retracement: { pct: '1.50%' },
          activationPx: null,
          ...over,
        } as unknown as OrderAction,
        expiresAfter: null,
      });
    store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'paused');
    const signed = await trailing();
    // In this order: the bytes signed follow it.
    expect(JSON.stringify(signed.action)).toBe(
      '{"type":"trailingStop","asset":3,"isBuy":false,"sz":"0.002","reduceOnly":true,"retracement":{"pct":"1.5%"},"activationPx":null}',
    );
    expect(store.signatures.at(-1)).toMatchObject({ purpose: 'venue-order', opening: 0, notional: 0n });
    const byAmount = await trailing({ retracement: { px: '500.0' }, activationPx: '101000.0' });
    expect(byAmount.action).toMatchObject({ retracement: { px: '500' }, activationPx: '101000' });
    for (const over of [
      { reduceOnly: false },
      { retracement: { pct: '0%' } },
      { retracement: { pct: '100%' } },
      { retracement: { pct: '1%', px: '5' } },
      { c: CLOID },
    ]) {
      await expect(trailing(over)).rejects.toBeInstanceOf(ActionRefusedError);
    }
  });

  it('changes leverage only inside a mandate, isolated unless allowed, never while paused', async () => {
    const leverage = (value: number, isCross = false): Promise<SignedVenueAction> =>
      vault.venues.order({
        ...VENUE,
        mandateId: MANDATE,
        action: { type: 'updateLeverage', asset: BTC, isCross, leverage: value },
        expiresAfter: null,
      });
    expect((await leverage(3)).action).toEqual({ type: 'updateLeverage', asset: BTC, isCross: false, leverage: 3 });
    await expect(leverage(4)).rejects.toThrow(/leverage/u);
    await expect(leverage(2, true)).rejects.toThrow(/margin/u);
    store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'paused');
    await expect(leverage(2)).rejects.toBeInstanceOf(WalletPausedError);
  });

  it('signs only for the network and venue it is configured for, with a short expiry', async () => {
    await expect(order([{}], { network: 'mainnet' })).rejects.toBeInstanceOf(ActionRefusedError);
    await expect(order([{}], { venue: 'venue:lighter' })).rejects.toBeInstanceOf(ActionRefusedError);
    await expect(order([{}], { venue: 'venue:pacifica' })).rejects.toThrow(/not an order action of Pacifica/u);
    await expect(order([{}], { expiresAfter: now.getTime() })).rejects.toBeInstanceOf(ActionRefusedError);
    await expect(order([{}], { expiresAfter: now.getTime() + 86_400_001 })).rejects.toBeInstanceOf(ActionRefusedError);
  });

  it('signs nothing for a wallet of another workspace', async () => {
    await expect(
      vault.venues.order({
        ...VENUE,
        tenantId: TENANT_B,
        mandateId: MANDATE,
        action: orderAction([{}]),
        expiresAfter: null,
      }),
    ).rejects.toThrow(/no active managed wallet/u);
  });
});

describe('cancels', () => {
  beforeEach(approve);

  it('always signs cancels, also while paused, and holds the scheduled cancel to its window', async () => {
    store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'paused');
    const cancel = (action: Parameters<Vault['venues']['cancel']>[0]['action']): Promise<SignedVenueAction> =>
      vault.venues.cancel({ ...VENUE, action, expiresAfter: null });
    const byCloid = await cancel({ type: 'cancelByCloid', cancels: [{ asset: BTC, cloid: CLOID }] });
    expect(byCloid.action).toEqual({ type: 'cancelByCloid', cancels: [{ asset: BTC, cloid: CLOID }] });
    await cancel({ type: 'cancel', cancels: [{ a: BTC, o: 91_490_942 }] });
    await cancel({ type: 'scheduleCancel' });
    await cancel({ type: 'scheduleCancel', time: now.getTime() + 10_000 });
    await expect(cancel({ type: 'scheduleCancel', time: now.getTime() + 1_000 })).rejects.toBeInstanceOf(
      ActionRefusedError,
    );
    expect(store.signatures.filter((s) => s.purpose === 'venue-cancel')).toHaveLength(4);
  });
});

describe('withdrawals and deposits', () => {
  const testnet = HYPERLIQUID_NETWORKS.testnet.deposit;

  function deposit(amount: bigint, to = testnet.bridge, token = testnet.usdc, chainId = 421_614): string {
    return serializeTransaction({
      type: 'eip1559',
      chainId,
      nonce: 0,
      maxPriorityFeePerGas: 1n,
      maxFeePerGas: 2n,
      gas: 80_000n,
      to: token as `0x${string}`,
      data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to as `0x${string}`, amount] }),
    });
  }

  it('withdraws only to the wallet itself, also while paused', async () => {
    store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'paused');
    const signed = await vault.venues.withdraw({ ...VENUE, amount: '25.50' });
    expect(signed.action).toEqual({
      type: 'withdraw3',
      signatureChainId: '0x66eee',
      hyperliquidChain: 'Testnet',
      destination: OWN,
      amount: '25.5',
      time: signed.nonce,
    });
    const fields: Readonly<Record<string, string | bigint>> = {
      hyperliquidChain: 'Testnet',
      destination: OWN,
      amount: '25.5',
      time: BigInt(signed.nonce),
    };
    const digest = userSignedDigest('withdraw3', HYPERLIQUID_NETWORKS.testnet.signatureChainId, fields);
    expect(recover(digest, signatureOf(signed))).toBe(OWN);
    await expect(vault.venues.withdraw({ ...VENUE, amount: '0' })).rejects.toBeInstanceOf(ActionRefusedError);
    await expect(vault.venues.withdraw({ ...VENUE, amount: '1e3' })).rejects.toBeInstanceOf(ActionRefusedError);
  });

  it('moves USDC between spot and perp of the same account, also while paused', async () => {
    store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'paused');
    const signed = await vault.venues.classTransfer({ ...VENUE, amount: '12.50', toPerp: true });
    expect(signed.action).toEqual({
      type: 'usdClassTransfer',
      signatureChainId: '0x66eee',
      hyperliquidChain: 'Testnet',
      amount: '12.5',
      toPerp: true,
      nonce: signed.nonce,
    });
    expect(signed.signer).toBe(OWN);
    const digest = userSignedDigest('usdClassTransfer', HYPERLIQUID_NETWORKS.testnet.signatureChainId, {
      hyperliquidChain: 'Testnet',
      amount: '12.5',
      toPerp: true,
      nonce: BigInt(signed.nonce),
    });
    expect(recover(digest, signatureOf(signed))).toBe(OWN);
    const back = await vault.venues.classTransfer({ ...VENUE, amount: '3', toPerp: false });
    expect(back.action).toMatchObject({ amount: '3', toPerp: false });
    expect(back.nonce).toBeGreaterThan(signed.nonce);
    await expect(vault.venues.classTransfer({ ...VENUE, amount: '0', toPerp: true })).rejects.toBeInstanceOf(
      ActionRefusedError,
    );
    expect(store.signatures.filter((s) => s.purpose === 'venue-transfer')).toHaveLength(2);
  });

  it('deposits only USDC to the bridge of the network, from 5 USDC, never while paused', async () => {
    const signed = await vault.venues.deposit({ ...VENUE, transaction: deposit(5_000_000n) });
    expect(signed).toMatchObject({ amount: '5000000', hash: expect.stringMatching(/^0x[0-9a-f]{64}$/u) as unknown });
    const refused = (transaction: string): Promise<unknown> => vault.venues.deposit({ ...VENUE, transaction });
    await expect(refused(deposit(4_999_999n))).rejects.toThrow(/5 USDC/u);
    await expect(refused(deposit(10_000_000n, OWN))).rejects.toBeInstanceOf(TransactionRefusedError);
    await expect(refused(deposit(10_000_000n, testnet.bridge, OWN))).rejects.toBeInstanceOf(TransactionRefusedError);
    await expect(refused(deposit(10_000_000n, testnet.bridge, testnet.usdc, 42_161))).rejects.toBeInstanceOf(
      TransactionRefusedError,
    );
    store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'paused');
    await expect(refused(deposit(5_000_000n))).rejects.toBeInstanceOf(WalletPausedError);
    await expect(vault.venues.approveAgent(VENUE)).rejects.toBeInstanceOf(WalletPausedError);
  });
});

describe('the action as signed', () => {
  it('is what the venue gets: packable data only', async () => {
    await approve();
    const signed = await order([{}]);
    const roundTrip = JSON.parse(JSON.stringify(signed.action)) as Packable;
    expect(roundTrip).toEqual(signed.action);
  });
});
