import { decimal, type AssetId, type ChainId, type DecimalString } from '@defigents/core';
import type {
  BroadcastTransferData,
  BroadcastTransferResult,
  BalancesChangedData,
  ChainTransactionStatusData,
  ChainTransactionStatusResult,
  PrepareSwapData,
  PrepareSwapResult,
  QuoteSwapData,
  QuoteSwapResult,
} from '@defigents/jobs';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  SignerRefusedError,
  SignerUnavailableError,
  type SignedChainTransaction,
  type SwapSigner,
  type SwapTransaction,
} from '../src/signer-client.ts';
import { SwapNetworkUnavailableError, type SwapNetwork } from '../src/swap-network.ts';
import { SwapPrices, type ArmedSwap, type SeenPrice, type SwapPriceSource } from '../src/swap-prices.ts';
import type { SentSwap, StoredSwap, SwapEnd, SwapStore } from '../src/swap-store.ts';
import type { EngineWallet, WalletRef } from '../src/store.ts';
import { addressOn, SwapExecutor } from '../src/swaps.ts';
import { ADDRESS, REF, T0 } from './fakes.ts';

const ARBITRUM = 'eip155:42161' as ChainId;
const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp' as ChainId;
const USDC = 'eip155:42161/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831' as AssetId;
const ETH = 'eip155:42161/slip44:60' as AssetId;
const SOL_ADDRESS = 'So1anaWa11et1111111111111111111111111111111';
const MANDATE = '66666666-6666-4666-8666-666666666666';

function swap(extra: Partial<StoredSwap> = {}): StoredSwap {
  return {
    id: 'swap-1',
    chain: ARBITRUM,
    sell: USDC,
    buy: ETH,
    amount: 100_000_000n,
    minBuy: 30_000_000_000_000_000n,
    slippageBps: 50,
    sellDecimals: 6,
    buyDecimals: 18,
    trigger: null,
    mandateId: MANDATE,
    status: 'pending',
    approveTxHash: null,
    approveSentAt: null,
    txHash: null,
    sentAt: null,
    expiresAt: new Date(T0.getTime() + 900_000),
    cancelRequested: false,
    ...extra,
  };
}

class MemorySwaps implements SwapStore {
  readonly swaps = new Map<string, StoredSwap>();
  readonly ended = new Map<string, SwapEnd>();
  readonly sentAs = new Map<string, SentSwap>();
  readonly told: string[] = [];

  add(s: StoredSwap): void {
    this.swaps.set(s.id, s);
  }

  liveSwaps(): Promise<StoredSwap[]> {
    return Promise.resolve([...this.swaps.values()]);
  }

  #move(id: string, from: StoredSwap['status'], change: Partial<StoredSwap>): Promise<boolean> {
    const current = this.swaps.get(id);
    if (current?.status !== from) return Promise.resolve(false);
    this.swaps.set(id, { ...current, ...change });
    return Promise.resolve(true);
  }

  async trigger(_ref: WalletRef, id: string, seen: DecimalString): Promise<boolean> {
    const moved = await this.#move(id, 'armed', { status: 'pending' });
    if (moved) this.told.push(`triggered ${seen}`);
    return moved;
  }

  async rearm(_ref: WalletRef, id: string, at: Date): Promise<boolean> {
    const current = this.swaps.get(id);
    const trigger = current?.trigger ? { ...current.trigger, missedAt: at } : null;
    const moved = await this.#move(id, 'pending', { status: 'armed', trigger });
    if (moved) this.told.push('missed');
    return moved;
  }

  approving(_ref: WalletRef, id: string, hash: string, sentAt: Date): Promise<boolean> {
    return this.#move(id, 'pending', { status: 'approving', approveTxHash: hash, approveSentAt: sentAt });
  }

  backToPending(_ref: WalletRef, id: string): Promise<boolean> {
    return this.#move(id, 'approving', { status: 'pending' });
  }

  sent(_ref: WalletRef, id: string, sent: SentSwap): Promise<boolean> {
    this.sentAs.set(id, sent);
    return this.#move(id, 'pending', { status: 'sent', txHash: sent.hash, sentAt: sent.sentAt });
  }

  finish(_ref: WalletRef, id: string, end: SwapEnd): Promise<boolean> {
    if (!this.swaps.delete(id)) return Promise.resolve(false);
    this.ended.set(id, end);
    return Promise.resolve(true);
  }
}

class FakeNetwork implements SwapNetwork {
  next: PrepareSwapResult = {
    status: 'ready',
    provider: 'kyberswap',
    router: '0x6131b5fae19ea4f9d964eac0408e4408b66337b5',
    expectedBuy: '30200000000000000',
    minBuy: '30050000000000000',
    transaction: '0x02-swap',
    fee: '1000',
    maxFee: '2000',
  };
  down = false;
  broadcastAnswer: BroadcastTransferResult | undefined = { status: 'sent', hash: '0xhash' };
  chainStatus: ChainTransactionStatusResult['status'] = 'pending';
  readonly prepared: PrepareSwapData[] = [];
  readonly broadcasts: BroadcastTransferData[] = [];
  readonly looks: ChainTransactionStatusData[] = [];
  readonly quotes: QuoteSwapData[] = [];
  readonly changed: string[] = [];
  quoteAnswer: QuoteSwapResult | undefined = undefined;

  quote(data: QuoteSwapData): Promise<QuoteSwapResult | undefined> {
    this.quotes.push(data);
    return Promise.resolve(this.quoteAnswer);
  }

  prepare(data: PrepareSwapData): Promise<PrepareSwapResult> {
    this.prepared.push(data);
    if (this.down) return Promise.reject(new SwapNetworkUnavailableError('down'));
    return Promise.resolve(this.next);
  }

  broadcast(data: BroadcastTransferData): Promise<BroadcastTransferResult | undefined> {
    this.broadcasts.push(data);
    return Promise.resolve(this.broadcastAnswer);
  }

  status(data: ChainTransactionStatusData): Promise<ChainTransactionStatusResult | undefined> {
    this.looks.push(data);
    return Promise.resolve({ status: this.chainStatus });
  }

  balancesChanged(data: BalancesChangedData): Promise<void> {
    this.changed.push(data.tenantId);
    return this.down ? Promise.reject(new Error('valkey down')) : Promise.resolve();
  }
}

class FakePrices implements SwapPriceSource {
  seen: SeenPrice | undefined = undefined;
  readonly asked: string[] = [];

  observe(swap: ArmedSwap): Promise<SeenPrice | undefined> {
    this.asked.push(swap.id);
    return Promise.resolve(this.seen);
  }

  keepOnly(): void {
    // Nothing kept.
  }
}

class FakeSwapSigner implements SwapSigner {
  mode: 'ok' | 'refuse' | 'down' = 'ok';
  readonly calls: { kind: 'swap' | 'approve'; request: SwapTransaction }[] = [];

  signSwap(request: SwapTransaction): Promise<SignedChainTransaction> {
    return this.#sign('swap', request);
  }

  signApproval(request: SwapTransaction): Promise<SignedChainTransaction> {
    return this.#sign('approve', request);
  }

  #sign(kind: 'swap' | 'approve', request: SwapTransaction): Promise<SignedChainTransaction> {
    this.calls.push({ kind, request });
    if (this.mode === 'refuse') return Promise.reject(new SignerRefusedError('CAP_EXCEEDED', 'over the daily cap'));
    if (this.mode === 'down') return Promise.reject(new SignerUnavailableError('the signer did not answer'));
    return Promise.resolve({ signed: `signed:${request.transaction}`, hash: '0xhash' });
  }
}

describe('swaps of a managed wallet (Agents 3-8b)', () => {
  let store: MemorySwaps;
  let network: FakeNetwork;
  let signer: FakeSwapSigner;
  let wallet: EngineWallet;
  let now: Date;
  let lease: boolean;
  let executor: SwapExecutor;
  let prices: FakePrices;

  beforeEach(() => {
    store = new MemorySwaps();
    network = new FakeNetwork();
    signer = new FakeSwapSigner();
    wallet = {
      ...REF,
      name: 'Trading',
      evmAddress: ADDRESS,
      solanaAddress: SOL_ADDRESS,
      archAddress: null,
      paused: false,
    };
    now = T0;
    lease = true;
    const wallets = { wallet: () => Promise.resolve(wallet) };
    prices = new FakePrices();
    executor = new SwapExecutor({ store, wallets, signer, network, prices, now: () => now }, REF, () => lease);
  });

  it('signs the swap on a fresh route, writes its hash, then broadcasts it', async () => {
    store.add(swap());
    await executor.run();
    expect(network.prepared).toEqual([
      {
        chain: ARBITRUM,
        wallet: ADDRESS,
        sell: USDC,
        buy: ETH,
        amount: '100000000',
        slippageBps: 50,
        minimum: '30000000000000000',
      },
    ]);
    expect(signer.calls).toEqual([
      { kind: 'swap', request: { ...REF, mandateId: MANDATE, chain: ARBITRUM, transaction: '0x02-swap' } },
    ]);
    expect(store.swaps.get('swap-1')).toMatchObject({ status: 'sent', txHash: '0xhash', sentAt: T0 });
    expect(store.sentAs.get('swap-1')).toMatchObject({ provider: 'kyberswap', routeMinBuy: 30_050_000_000_000_000n });
    expect(network.broadcasts).toEqual([{ chain: ARBITRUM, signed: 'signed:0x02-swap' }]);
  });

  it('approves the token first, waits for the approval, then asks for a fresh route', async () => {
    store.add(swap());
    network.next = {
      status: 'approve',
      token: '0xaf88d065e77c8cc2239327c5edb3a432268e5831',
      spender: '0x6131b5fae19ea4f9d964eac0408e4408b66337b5',
      amount: '100000000',
      transaction: '0x02-approve',
      fee: '100',
      maxFee: '200',
    };
    await executor.run();
    expect(signer.calls.map((c) => c.kind)).toEqual(['approve']);
    expect(store.swaps.get('swap-1')).toMatchObject({ status: 'approving', approveTxHash: '0xhash' });
    await executor.run();
    expect(store.swaps.get('swap-1')?.status).toBe('approving');
    network.chainStatus = 'confirmed';
    now = new Date(T0.getTime() + 11_000);
    await executor.run();
    expect(store.swaps.get('swap-1')?.status).toBe('pending');
    expect(network.looks).toHaveLength(2);
  });

  it('confirms a sent swap, or fails it when the chain says so', async () => {
    store.add(swap({ status: 'sent', txHash: '0xa', sentAt: T0 }));
    store.add(swap({ id: 'swap-2', chain: SOLANA, status: 'sent', txHash: '0xb', sentAt: T0 }));
    network.chainStatus = 'confirmed';
    await executor.run();
    expect(store.ended.get('swap-1')).toEqual({ status: 'confirmed', reason: null });
    expect(store.ended.get('swap-2')).toEqual({ status: 'confirmed', reason: null });
    store.add(swap({ id: 'swap-3', status: 'sent', txHash: '0xc', sentAt: T0 }));
    network.chainStatus = 'failed';
    await executor.run();
    expect(store.ended.get('swap-3')?.status).toBe('failed');
    // Each end that moved the balances asks the worker to read the wallets again.
    expect(network.changed).toHaveLength(3);
    expect(new Set(network.changed).size).toBe(1);
  });

  it('confirms the swap even when the balances refresh cannot be asked', async () => {
    store.add(swap({ status: 'sent', txHash: '0xa', sentAt: T0 }));
    network.chainStatus = 'confirmed';
    network.down = true;
    await executor.run();
    expect(store.ended.get('swap-1')).toEqual({ status: 'confirmed', reason: null });
    expect(network.changed).toHaveLength(1);
  });

  it('runs one swap at a time per chain; the others may still be cancelled or expire', async () => {
    store.add(swap({ status: 'sent', txHash: '0xa', sentAt: T0 }));
    store.add(swap({ id: 'swap-2' }));
    store.add(swap({ id: 'swap-3', cancelRequested: true }));
    store.add(swap({ id: 'swap-4', expiresAt: T0 }));
    store.add(swap({ id: 'swap-5', chain: SOLANA, sell: 'solana:x/slip44:501' as AssetId }));
    await executor.run();
    expect(network.prepared.map((p) => p.chain)).toEqual([SOLANA]);
    expect(network.prepared[0]?.wallet).toBe(SOL_ADDRESS);
    expect(store.swaps.get('swap-2')?.status).toBe('pending');
    expect(store.ended.get('swap-3')).toEqual({ status: 'cancelled', reason: null });
    expect(store.ended.get('swap-4')?.status).toBe('expired');
  });

  it('asks a fresh route a few times when the price moved under the last one', async () => {
    store.add(swap());
    const { next } = network;
    network.next = { status: 'refused', reason: 'price-moved', message: 'below the minimum' };
    await executor.run();
    await executor.run();
    expect(network.prepared).toHaveLength(1);
    now = new Date(T0.getTime() + 5000);
    network.next = next;
    await executor.run();
    expect(store.swaps.get('swap-1')?.status).toBe('sent');
  });

  it('fails a swap the route or the signer refuses, and tells why', async () => {
    store.add(swap());
    network.next = { status: 'refused', reason: 'price-moved', message: 'below the minimum' };
    for (let round = 0; round < 4; round += 1) {
      expect(store.ended.size).toBe(0);
      now = new Date(T0.getTime() + round * 5000);
      await executor.run();
    }
    expect(store.ended.get('swap-1')?.reason).toMatch(/price moved.*nothing was spent/);
    store.add(swap({ id: 'swap-2' }));
    network.next = { ...new FakeNetwork().next };
    signer.mode = 'refuse';
    await executor.run();
    expect(store.ended.get('swap-2')?.reason).toBe('the signer refused it: over the daily cap');
    expect(network.broadcasts).toEqual([]);
  });

  it('keeps a swap waiting while the worker or the signer is away, and when the lease may be gone', async () => {
    store.add(swap());
    network.down = true;
    await executor.run();
    network.down = false;
    signer.mode = 'down';
    await executor.run();
    signer.mode = 'ok';
    lease = false;
    await executor.run();
    expect(store.swaps.get('swap-1')?.status).toBe('pending');
    expect(store.ended.size).toBe(0);
    expect(signer.calls).toHaveLength(1);
  });

  it('fails a swap of a paused wallet, without a mandate, or on a chain where the wallet has no address', async () => {
    store.add(swap({ chain: SOLANA }));
    wallet = { ...wallet, solanaAddress: null };
    await executor.run();
    expect(store.ended.get('swap-1')?.reason).toBe('the wallet has no address on this network');
    store.add(swap({ id: 'swap-2', mandateId: null }));
    await executor.run();
    expect(store.ended.get('swap-2')?.reason).toBe('its mandate is gone');
    store.add(swap({ id: 'swap-3' }));
    wallet = { ...wallet, paused: true };
    await executor.run();
    expect(store.ended.get('swap-3')?.reason).toBe('Agents is paused for this wallet');
    expect(network.prepared).toEqual([]);
  });

  it('fails a swap the network refuses to broadcast; an unknown outcome waits for its hash', async () => {
    store.add(swap());
    network.broadcastAnswer = undefined;
    await executor.run();
    expect(store.swaps.get('swap-1')?.status).toBe('sent');
    store.add(swap({ id: 'swap-2', chain: SOLANA }));
    network.broadcastAnswer = { status: 'refused', reason: 'insufficient-funds', message: 'no SOL for the fee' };
    await executor.run();
    expect(store.ended.get('swap-2')?.reason).toBe('the network refused the swap: no SOL for the fee');
  });

  it('kick runs one round at a time', async () => {
    store.add(swap());
    executor.kick();
    executor.kick();
    await executor.idle();
    expect(network.prepared).toHaveLength(1);
  });

  it('finds the address of each family', () => {
    expect(addressOn(wallet, ARBITRUM)).toBe(ADDRESS);
    expect(addressOn(wallet, SOLANA)).toBe(SOL_ADDRESS);
    expect(addressOn(wallet, 'cosmos:cosmoshub-4')).toBeNull();
  });
});

/** A stop loss selling 0.1 ETH for USDC at 3000 (worst 2985). */
function stopLoss(extra: Partial<StoredSwap> = {}): StoredSwap {
  return swap({
    id: 'order-1',
    sell: ETH,
    buy: USDC,
    amount: 100_000_000_000_000_000n,
    minBuy: 298_500_000n,
    sellDecimals: 18,
    buyDecimals: 6,
    status: 'armed',
    trigger: { kind: 'stop-loss', price: decimal('3000'), missedAt: null },
    expiresAt: new Date(T0.getTime() + 7 * 86_400_000),
    ...extra,
  });
}

describe('synthetic swap orders (Agents 3-9)', () => {
  let store: MemorySwaps;
  let network: FakeNetwork;
  let signer: FakeSwapSigner;
  let prices: FakePrices;
  let wallet: EngineWallet;
  let now: Date;
  let executor: SwapExecutor;

  beforeEach(() => {
    store = new MemorySwaps();
    network = new FakeNetwork();
    signer = new FakeSwapSigner();
    prices = new FakePrices();
    wallet = {
      ...REF,
      name: 'Trading',
      evmAddress: ADDRESS,
      solanaAddress: SOL_ADDRESS,
      archAddress: null,
      paused: false,
    };
    now = T0;
    const wallets = { wallet: () => Promise.resolve(wallet) };
    executor = new SwapExecutor({ store, wallets, signer, network, prices, now: () => now }, REF, () => true);
  });

  it('waits while the price is above a stop, then swaps in the same round once it is reached', async () => {
    store.add(stopLoss());
    prices.seen = { price: decimal('3000.01'), source: 'market' };
    await executor.run();
    expect(store.swaps.get('order-1')?.status).toBe('armed');
    expect(network.prepared).toEqual([]);
    prices.seen = { price: decimal('2999.123456789123'), source: 'market' };
    await executor.run();
    expect(store.told).toEqual(['triggered 2999.123456']);
    expect(network.prepared).toEqual([expect.objectContaining({ sell: ETH, buy: USDC, minimum: '298500000' })]);
    expect(store.swaps.get('order-1')).toMatchObject({ status: 'sent', txHash: '0xhash' });
  });

  it('fires a limit sell from below', async () => {
    store.add(stopLoss({ trigger: { kind: 'limit-sell', price: decimal('4000'), missedAt: null } }));
    prices.seen = { price: decimal('3999'), source: 'quote' };
    await executor.run();
    expect(store.swaps.get('order-1')?.status).toBe('armed');
    prices.seen = { price: decimal('4000'), source: 'quote' };
    await executor.run();
    expect(store.swaps.get('order-1')?.status).toBe('sent');
  });

  it('waits armed again when no route gives the worst price, tells once, and tries a minute later', async () => {
    store.add(stopLoss());
    prices.seen = { price: decimal('2900'), source: 'market' };
    network.next = { status: 'refused', reason: 'price-moved', message: '' };
    await executor.run();
    expect(store.swaps.get('order-1')).toMatchObject({ status: 'armed', trigger: { missedAt: T0 } });
    expect(store.told).toEqual(['triggered 2900', 'missed']);
    now = new Date(T0.getTime() + 30_000);
    await executor.run();
    expect(network.prepared).toHaveLength(1);
    now = new Date(T0.getTime() + 61_000);
    await executor.run();
    expect(network.prepared).toHaveLength(2);
    expect(signer.calls).toEqual([]);
  });

  it('fails on any other refusal, like a swap done at once', async () => {
    store.add(stopLoss());
    prices.seen = { price: decimal('2900'), source: 'market' };
    network.next = { status: 'refused', reason: 'insufficient-funds', message: '' };
    await executor.run();
    expect(store.ended.get('order-1')).toEqual({
      status: 'failed',
      reason: 'not enough funds for the swap and its network fee',
    });
  });

  it('keeps waiting while paused or without a price; can be cancelled; expires with its reason', async () => {
    store.add(stopLoss());
    wallet = { ...wallet, paused: true };
    prices.seen = { price: decimal('2900'), source: 'market' };
    await executor.run();
    expect(store.swaps.get('order-1')?.status).toBe('armed');
    expect(prices.asked).toEqual([]);
    wallet = { ...wallet, paused: false };
    prices.seen = undefined;
    await executor.run();
    expect(store.swaps.get('order-1')?.status).toBe('armed');
    now = new Date(T0.getTime() + 8 * 86_400_000);
    await executor.run();
    expect(store.ended.get('order-1')).toEqual({
      status: 'expired',
      reason: 'its price was not reached before it expired',
    });
    store.add(stopLoss({ id: 'order-2', cancelRequested: true }));
    await executor.run();
    expect(store.ended.get('order-2')).toEqual({ status: 'cancelled', reason: null });
  });

  it('tells a missed order that expires why', async () => {
    store.add(stopLoss({ trigger: { kind: 'stop-loss', price: decimal('3000'), missedAt: T0 } }));
    now = new Date(T0.getTime() + 8 * 86_400_000);
    await executor.run();
    expect(store.ended.get('order-1')?.reason).toBe('no route gave your worst price before it expired');
  });
});

describe('the price an armed order watches (Agents 3-9)', () => {
  const BASE_ETH = 'eip155:8453/slip44:60' as AssetId;
  const BASE_USDC = 'eip155:8453/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' as AssetId;
  const ODD = 'eip155:8453/erc20:0x0000000000000000000000000000000000000001' as AssetId;
  let network: FakeNetwork;
  let now: Date;
  let marks: Map<string, { price: DecimalString; at: Date }>;
  let watcher: SwapPrices;

  beforeEach(() => {
    network = new FakeNetwork();
    now = T0;
    marks = new Map([['venue:hyperliquid/perp:ETH', { price: decimal('3412.5'), at: T0 }]]);
    watcher = new SwapPrices({ mark: (m) => marks.get(m) ?? null, network, now: () => now });
  });

  const order = (extra: Partial<StoredSwap>): ArmedSwap =>
    ({ ...stopLoss({ chain: 'eip155:8453' as ChainId, sell: BASE_ETH, buy: BASE_USDC }), ...extra }) as ArmedSwap;

  it("reads Hyperliquid's mid when both tokens follow a perp or the dollar", async () => {
    expect(await watcher.observe(order({}), ADDRESS)).toEqual({ price: '3412.5', source: 'market' });
    expect(network.quotes).toEqual([]);
    const buy = order({
      sell: BASE_USDC,
      buy: BASE_ETH,
      trigger: { kind: 'limit-buy', price: decimal('3000'), missedAt: null },
    });
    expect(await watcher.observe(buy, ADDRESS)).toEqual({ price: '3412.5', source: 'market' });
  });

  it('asks a quote of the swap itself when a token has no fast price, at most every 30 seconds', async () => {
    network.quoteAnswer = {
      status: 'quoted',
      provider: 'kyberswap',
      router: '0xrouter',
      expectedBuy: '250000000',
      minBuy: '248750000',
      networkFeeInBuy: null,
      approval: false,
    };
    const odd = order({ sell: ODD, sellDecimals: 18 });
    expect(await watcher.observe(odd, ADDRESS)).toEqual({ price: '2500', source: 'quote' });
    expect(network.quotes).toEqual([
      {
        chain: 'eip155:8453',
        wallet: ADDRESS,
        sell: ODD,
        buy: BASE_USDC,
        amount: '100000000000000000',
        slippageBps: 50,
      },
    ]);
    now = new Date(T0.getTime() + 20_000);
    await watcher.observe(odd, ADDRESS);
    expect(network.quotes).toHaveLength(1);
    now = new Date(T0.getTime() + 31_000);
    await watcher.observe(odd, ADDRESS);
    expect(network.quotes).toHaveLength(2);
  });

  it('falls back on a quote when the mid is stale, and has none without an answer', async () => {
    now = new Date(T0.getTime() + 11_000);
    expect(await watcher.observe(order({}), ADDRESS)).toBeUndefined();
    expect(network.quotes).toHaveLength(1);
    const noMarks = new SwapPrices({ network, now: () => now });
    expect(await noMarks.observe(order({ id: 'other' }), ADDRESS)).toBeUndefined();
    expect(network.quotes).toHaveLength(2);
  });
});
