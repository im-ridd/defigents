import { schnorr } from '@noble/curves/secp256k1';
import { beforeEach, describe, expect, it } from 'vitest';
import { ABANDON, LIGHT_KDF, PASSPHRASE, TENANT_A, WALLET_1, WALLET_2 } from '../../../test/fixtures.ts';
import { createMemoryStore, type MemoryStore } from '../../../test/memory-store.ts';
import {
  ActionRefusedError,
  DestinationNotAllowedError,
  MandateRefusedError,
  NoTradingKeyError,
  PlatformLimitError,
  WalletPausedError,
} from '../../errors.ts';
import { toHex } from '../../keys/bytes.ts';
import { createVault, type Vault } from '../../vault/vault.ts';
import { parseUnits } from '../decimal.ts';
import type { MandateRecord } from '../policy.ts';
import type { OrderRequest, SignedVenueAction, VenueNetwork } from '../types.ts';
import { accessText, type ArchTransactionRequest } from './account.ts';
import type { ArchOrder } from './actions.ts';
import {
  cancelDigest,
  leverageDigest,
  marginDigest,
  orderDigest,
  orderWithExitsDigest,
  type ArchOrderMessage,
} from './messages.ts';
import { ARCH } from './network.ts';
import { outputKey, textDigest } from './signing.ts';
import { ausdAccount } from './transactions.ts';

/*
 * The expected digests come from the prototype in `spikes/execution/src/perp/arch-client.mjs`, which gives
 * the same bytes as Arch's published examples and as real transactions read from its chain.
 */

const REF = { tenantId: TENANT_A, walletId: WALLET_1 };
const VENUE = { ...REF, venue: ARCH, network: 'mainnet' as const };
const MANDATE = '55555555-5555-4555-8555-555555555555';
const NOW = 1_798_372_800_000;
/** First Taproot key of the public `abandon … about` phrase, as BIP-86 publishes it. */
const OWN = 'cc8a4bc64d897bddc5fbc2f670f7a8ba0b386779106cf1223c6fc5d7cd6fc115';
const OWN_EVM = '0x9858effd232b4033e47d90003d41ec34ecaeda94';
const OTHER_KEY = '4f355bdcb7cc0af728ef3cceb9615d90684bb5b2ca5f859ab0f0b704075871aa';
const BLOCK = '77'.repeat(32);
const BOOK = '0x52908400098527886e0f7030069857d2e4169ee7';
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
    venue: ARCH,
    network: 'mainnet',
    // Ether: 10,000 lots a coin, so 160,000 a lot (in 10^-6) is 1,600 USDC a coin.
    markets: [{ asset: 'venue:arch/perp:ETH', venueRef: '1:10000', maxBuyPrice: '1650', minSellPrice: '1550' }],
    sides: ['buy', 'sell'],
    maxOrderNotional: '20',
    maxTotalNotional: '40',
    maxLeverage: 2,
    crossMargin: false,
    reduceOnly: false,
    expiresAt: new Date(NOW + 3_600_000),
    revokedAt: null,
    ...over,
  };
}

type Order = Extract<ArchOrder, { type: 'arch-order' }>;
/** 0.01 ether at 1,600 at most: 16 USDC with 8 of margin, so twice. */
const entry = (over: Partial<Order> = {}): Order => ({
  type: 'arch-order',
  market: 1,
  lots_per_unit: 10_000,
  side: 'buy',
  lots: 100,
  kind: { type: 'limit' },
  limit_price: 160_000,
  reduce_only: false,
  isolated_margin: 8_000_000,
  expires_at_ms: NOW + 3_600_000,
  ...over,
});
const stop = (over: Partial<Order> = {}): Order =>
  entry({
    side: 'sell',
    kind: { type: 'trigger', trigger_price: 150_000, above: false },
    limit_price: 140_000,
    reduce_only: true,
    isolated_margin: 0,
    ...over,
  });
const withExits = (over: object = {}): ArchOrder => {
  const order: Record<string, unknown> = { ...entry(), type: 'arch-order-with-exits' };
  delete order.reduce_only;
  return { ...order, take_profit: 200_000, stop_loss: 150_000, ...over } as unknown as ArchOrder;
};
const margin: ArchOrder = { type: 'arch-margin', market: 1, lots_per_unit: 10_000, delta: 1_000_000 };
const leverage = (times: number): ArchOrder => ({
  type: 'arch-leverage',
  market: 1,
  lots_per_unit: 10_000,
  leverage: times,
});

const order = (action: ArchOrder, over: Partial<OrderRequest> = {}): Promise<SignedVenueAction> =>
  vault.venues.order({ ...VENUE, mandateId: MANDATE, action, expiresAfter: null, ...over });
/** An action the types do not allow, as a caller could still send it. */
const loose = (over: Record<string, unknown>): ArchOrder => ({ ...entry(), ...over });
const written = (signed: SignedVenueAction | undefined) =>
  signed?.action as { type: string; body: Record<string, unknown> };
const bodyOf = (signed: SignedVenueAction | undefined): Record<string, unknown> => written(signed).body;

const signedWith = (key: string, signature: unknown, digest: Uint8Array): boolean =>
  schnorr.verify(signature as string, digest, key);
const walletSigned = (signature: unknown, text: string): boolean =>
  signedWith(outputKey(OWN), signature, textDigest(OWN, text));

async function openVault(network: VenueNetwork, secret = ABANDON): Promise<void> {
  store = createMemoryStore();
  store.addWallet(REF);
  store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'ready');
  store.mandates.set(MANDATE, mandate());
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
  await vault.importWallet(REF, secret);
}

async function enable(): Promise<string> {
  const { agentAddress } = await vault.venues.approveAgent({ ...VENUE, keys: { nonce: 0, live: [] } });
  await vault.venues.confirmAgent({ ...VENUE, address: agentAddress });
  return agentAddress;
}

const pause = (): void => {
  store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'paused');
};
const purposes = (): string[] => store.signatures.map((s) => s.purpose);

beforeEach(async () => {
  now = new Date(NOW);
  await openVault('mainnet');
});

describe('the wallet on Arch', () => {
  it('has the Taproot key of its phrase, and none with a single imported key', async () => {
    expect((await vault.addresses(REF)).arch).toBe(OWN);
    await openVault('mainnet', '0x' + '11'.repeat(32));
    expect(Object.keys(await vault.addresses(REF))).toEqual(['evm']);
    const asked = { ...REF, nonce: '00'.repeat(32), issuedAt: NOW / 1000 };
    await expect(vault.arch.access(asked)).rejects.toBeInstanceOf(ActionRefusedError);
  });

  it('signs text as Bitcoin wallets do', () => {
    expect(toHex(textDigest(OWN, '00'.repeat(32)))).toBe(
      'cf3014e8db8c41c2205f6f5240d5ebd9f9b9e38251f6cf0a4dbfa00b9ecf78a0',
    );
  });
});

describe('the trading key', () => {
  it('is approved by the wallet for less than thirty days, and signs nothing until it is confirmed', async () => {
    const { agentAddress, pending, actions } = await vault.venues.approveAgent({
      ...VENUE,
      keys: { nonce: 3, live: [OTHER_KEY] },
    });
    expect(pending).toBe(true);
    expect(actions).toHaveLength(1);
    const [approval] = actions;
    if (!approval) throw new Error('no approval');
    expect(approval.action).toEqual({
      type: 'approve-key',
      body: {
        account: OWN,
        agent: agentAddress,
        valid_until_ms: NOW + 30 * 86_400_000 - 3_600_000,
        expires_at_ms: NOW + 300_000,
        nonce: 4,
      },
    });
    await expect(order(entry())).rejects.toBeInstanceOf(NoTradingKeyError);
    await vault.venues.confirmAgent({ ...VENUE, address: agentAddress });
    expect((await order(entry())).signer).toBe(agentAddress);
  });

  it('takes away the earlier ones made here, never a key of the user', async () => {
    const first = await enable();
    const { actions } = await vault.venues.approveAgent({ ...VENUE, keys: { nonce: 1, live: [first, OTHER_KEY] } });
    expect(actions.map((a) => [written(a).type, a.nonce])).toEqual([
      ['revoke-key', 2],
      ['approve-key', 3],
    ]);
    expect(bodyOf(actions[0])).toEqual({
      account: OWN,
      agent: first,
      expires_at_ms: NOW + 300_000,
      nonce: 2,
    });
  });

  it('is renewed as it is, also while paused', async () => {
    const agent = await enable();
    now = new Date(NOW + 20 * 86_400_000);
    pause();
    const renewed = await vault.venues.renewAgent({ ...VENUE, nonce: 1 });
    expect(bodyOf(renewed)).toMatchObject({ agent, nonce: 2 });
    expect(renewed.signer).toBe(OWN);
    await expect(vault.venues.approveAgent({ ...VENUE, keys: { nonce: 2, live: [] } })).rejects.toBeInstanceOf(
      WalletPausedError,
    );
    await expect(vault.venues.renewAgent({ ...VENUE, venue: 'venue:pacifica', nonce: 1 })).rejects.toBeInstanceOf(
      ActionRefusedError,
    );
  });

  it('is not made without knowing the keys the account has', async () => {
    await expect(vault.venues.approveAgent(VENUE)).rejects.toBeInstanceOf(ActionRefusedError);
  });
});

describe('the messages', () => {
  const message: ArchOrderMessage = {
    account: OWN,
    market: 1,
    side: 'buy',
    lots: 100,
    kind: { type: 'limit' },
    limit_price: 160_000,
    reduce_only: false,
    expires_at_ms: NOW + 3_600_000,
    nonce: NOW * 1000,
    isolated_margin: 8_000_000,
  };

  it('hash as Arch hashes them', () => {
    const closing: ArchOrderMessage = {
      ...message,
      side: 'sell',
      kind: { type: 'trigger', trigger_price: 150_000, above: false },
      limit_price: 140_000,
      reduce_only: true,
      isolated_margin: 0,
    };
    const at = { account: OWN, market: 1, nonce: NOW * 1000 };
    expect(
      [
        orderDigest(message),
        orderDigest(closing),
        orderWithExitsDigest(message, 200_000, 150_000),
        cancelDigest({ account: OWN, order_id: 812 }),
        marginDigest({ ...at, delta: 1_000_000 }),
        leverageDigest({ ...at, leverage_x100: 300 }),
      ].map(toHex),
    ).toEqual([
      '9ae961caffa8fae1f271002bdd416cb91fb3484f0374c0d693d2d13c136ac698',
      '32b0680677736ac933e765cffdc2c4eabf20e7d0fcff0021c3b2f4db4ddd81c2',
      '6676de010fdaa89da4ac456e1335e28a9a404201ac5cd01269e796d35ab76b46',
      '95402847cce72c986b64f2e607764ae480917afbae91c5864eebdf21beb93cfa',
      '44ecefe9509bf68e607ed44578575779e87cb6f34ba5be4fc32304b5dfc9ddde',
      '88c5409d963a5ac2f8a9ff6814caded83ad4ac0cf3e748d7028dffe1a57f936d',
    ]);
  });

  it('leave signed by the trading key, for the account of the wallet and with a number that only grows', async () => {
    const agent = await enable();
    const first = await order(entry());
    expect(first).toMatchObject({ nonce: NOW * 1000, signer: agent });
    expect(first.action).toEqual({ type: 'arch-order', body: message });
    expect(signedWith(agent, first.signature, orderDigest(message))).toBe(true);
    const second = await order(withExits({ lots: 10, isolated_margin: 800_000 }));
    expect(second.nonce).toBe(NOW * 1000 + 1);
    const { order: placed, take_profit, stop_loss } = bodyOf(second);
    const digest = orderWithExitsDigest(placed as ArchOrderMessage, take_profit as number, stop_loss as number);
    expect(signedWith(agent, second.signature, digest)).toBe(true);
    const cancelled = await vault.venues.cancel({
      ...VENUE,
      action: { type: 'arch-cancel', order_id: 812 },
      expiresAfter: null,
    });
    expect(signedWith(agent, cancelled.signature, cancelDigest({ account: OWN, order_id: 812 }))).toBe(true);
  });
});

describe('orders', () => {
  beforeEach(enable);

  it('stay inside the mandate: market, size of a lot, price, value, leverage and margin', async () => {
    const outside: ArchOrder[] = [
      entry({ market: 2 }),
      entry({ lots_per_unit: 1_000_000 }),
      entry({ limit_price: 165_001, isolated_margin: 9_000_000 }),
      entry({ lots: 130, isolated_margin: 20_000_000 }),
      entry({ isolated_margin: 7_900_000 }),
      entry({ isolated_margin: 0 }),
      withExits({ isolated_margin: 7_900_000 }),
      leverage(3),
    ];
    for (const action of outside) await expect(order(action)).rejects.toBeInstanceOf(MandateRefusedError);
    await expect(order(entry(), { mandateId: null })).rejects.toBeInstanceOf(MandateRefusedError);
    await expect(order(leverage(2))).resolves.toBeDefined();
    store.mandates.set(MANDATE, mandate({ crossMargin: true }));
    await expect(order(entry({ isolated_margin: 0 }))).resolves.toBeDefined();
  });

  it('count against the caps of the platform', async () => {
    store.mandates.set(MANDATE, mandate({ maxOrderNotional: '100', maxTotalNotional: '1000' }));
    const large = entry({ lots: 200, isolated_margin: 16_000_000 });
    await expect(order(large)).rejects.toBeInstanceOf(PlatformLimitError);
    for (let i = 0; i < 3; i++) await order(entry());
    await expect(order(entry())).rejects.toBeInstanceOf(PlatformLimitError);
    expect(store.signatures.at(-1)).toMatchObject({ purpose: 'venue-order', opening: 1, notional: units('16') });
  });

  it('are refused without a worst price, with more fields, or living too long', async () => {
    const refused = [
      loose({ limit_price: 0 }),
      loose({ builder: { builder: OTHER_KEY, fee_ppm: 500 } }),
      loose({ account: OTHER_KEY }),
      loose({ kind: { type: 'rfq', rfq_id: 1 } }),
      loose({ type: 'arch-margin', delta: -1 }),
      entry({ expires_at_ms: NOW }),
      entry({ expires_at_ms: NOW + 121 * 86_400_000 }),
      entry({ kind: { type: 'market' }, expires_at_ms: NOW + 61_000 }),
      stop({ isolated_margin: 1 }),
      withExits({ take_profit: 0, stop_loss: 0 }),
    ];
    for (const action of refused) await expect(order(action)).rejects.toBeInstanceOf(ActionRefusedError);
    await expect(order(entry({ kind: { type: 'market' }, expires_at_ms: NOW + 60_000 }))).resolves.toMatchObject({
      expiresAfter: null,
    });
  });

  it('that only close, more margin and cancels pass while paused and without a mandate', async () => {
    pause();
    await expect(order(entry())).rejects.toBeInstanceOf(WalletPausedError);
    await expect(order(stop(), { mandateId: null })).resolves.toBeDefined();
    await expect(order(margin, { mandateId: null })).resolves.toBeDefined();
    const action = { type: 'arch-cancel' as const, order_id: 1 };
    await expect(vault.venues.cancel({ ...VENUE, action, expiresAfter: null })).resolves.toBeDefined();
  });
});

describe('the bridge', () => {
  it('is entered with exactly its text, for this wallet and now', async () => {
    const asked = { ...REF, nonce: 'ab'.repeat(32), issuedAt: NOW / 1000 - 10 };
    const { address, signature } = await vault.arch.access(asked);
    expect(address).toBe(OWN);
    const text = accessText(OWN, asked.nonce, asked.issuedAt);
    expect(text.split('\n')).toHaveLength(9);
    expect(text).toContain(
      `Arch Public Key: ${OWN}\nNonce: ${asked.nonce}\nIssued At: 1798372790\nExpires At: 1798373090`,
    );
    expect(walletSigned(signature, text)).toBe(true);
    await expect(vault.arch.access({ ...asked, issuedAt: NOW / 1000 - 301 })).rejects.toBeInstanceOf(
      ActionRefusedError,
    );
  });
});

describe('the transactions of the wallet', () => {
  type Step<T = ArchTransactionRequest> = T extends unknown ? Omit<T, keyof typeof REF | 'blockhash'> : never;
  const sign = (step: Step) => vault.arch.transaction({ ...REF, blockhash: BLOCK, ...step });
  const out = (over: object = {}): Step => ({
    kind: 'bridge-out',
    amount: '20000000',
    routeId: 20,
    destination: null,
    nonce: '7',
    ...over,
  });

  it('are written byte for byte as Arch writes them, and signed by the wallet', async () => {
    const steps: [Step, string][] = [
      [{ kind: 'open-ausd-account' }, '17f601cf11dd7d00dd3a90cd00291ff10708fb42f6f776c61103a56e3e7d9244'],
      [
        { kind: 'from-trading', amount: '1000000', sequence: '3', operator: '33'.repeat(32) },
        '644062118e3e6dce4abe52af2938c331f17c6def3ffccb562e4871b6d9f128be',
      ],
      [out(), '51fa939bb1b21f73d06e3105d27a7ba069d49303e2b62393352b1a9243308067'],
      [out({ routeId: 19 }), 'c1efb35f3c891cbfaf2453ce7a56622bbd9170e655409696051ac03cdef0498c'],
    ];
    for (const [step, text] of steps) {
      const { transaction } = await sign(step);
      expect(transaction.signatures).toHaveLength(1);
      expect(walletSigned(transaction.signatures[0], text)).toBe(true);
    }
    expect(ausdAccount(OWN)).toBe('c2ac2dce375897558c2b3c3a3c3527cd4f542084c8aa17e5747735fe548a9a8e');
    expect(new Set(purposes())).toEqual(new Set(['venue-withdraw']));
  });

  it('pay the wallet itself also while paused, others only from the address book', async () => {
    expect((await sign(out())).recipient).toBe(OWN_EVM);
    await expect(sign(out({ destination: BOOK }))).rejects.toBeInstanceOf(DestinationNotAllowedError);
    store.signing.book.push({ tenantId: TENANT_A, family: 'eip155', address: BOOK });
    const paid = await sign(out({ destination: BOOK.toUpperCase().replace('0X', '0x') }));
    expect(paid.recipient).toBe(BOOK);
    expect(paid.transaction.message.instructions[0]?.data).toContain(BOOK.slice(2));
    // An EVM address is not one of the book for Solana.
    await expect(sign(out({ routeId: 19, destination: BOOK }))).rejects.toBeInstanceOf(DestinationNotAllowedError);
    pause();
    await expect(sign(out({ destination: BOOK }))).rejects.toBeInstanceOf(WalletPausedError);
    await expect(sign(out({ destination: OWN_EVM }))).resolves.toBeDefined();
    await expect(sign(out())).resolves.toBeDefined();
  });

  it('are refused under the minimum, on other routes and for nothing', async () => {
    const refused = [
      out({ amount: '9999999' }),
      out({ routeId: 3 }),
      { kind: 'from-trading', amount: '0', sequence: '0', operator: OTHER_KEY } as Step,
    ];
    for (const step of refused) await expect(sign(step)).rejects.toBeInstanceOf(ActionRefusedError);
    expect(purposes()).toEqual([]);
  });

  it('pay another wallet of the workspace', async () => {
    const other = { tenantId: TENANT_A, walletId: WALLET_2 };
    store.addWallet(other);
    store.signing.states.set(`${TENANT_A}:${WALLET_2}`, 'ready');
    const { addresses } = await vault.createWallet(other);
    const destination = addresses.evm?.toLowerCase() ?? '';
    expect((await sign(out({ destination }))).recipient).toBe(destination);
  });

  it('exist on the mainnet only', async () => {
    await openVault('testnet');
    await expect(sign(out())).rejects.toBeInstanceOf(ActionRefusedError);
  });
});
