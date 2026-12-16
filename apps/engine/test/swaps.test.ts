import type { AssetId, ChainId } from '@defigents/core';
import type {
  BroadcastTransferData,
  BroadcastTransferResult,
  ChainTransactionStatusData,
  ChainTransactionStatusResult,
  PrepareSwapData,
  PrepareSwapResult,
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

  beforeEach(() => {
    store = new MemorySwaps();
    network = new FakeNetwork();
    signer = new FakeSwapSigner();
    wallet = { ...REF, name: 'Trading', address: ADDRESS, solanaAddress: SOL_ADDRESS, paused: false };
    now = T0;
    lease = true;
    const wallets = { wallet: () => Promise.resolve(wallet) };
    executor = new SwapExecutor({ store, wallets, signer, network, now: () => now }, REF, () => lease);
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

  it('fails a swap the route or the signer refuses, and tells why', async () => {
    store.add(swap());
    network.next = { status: 'refused', reason: 'price-moved', message: 'below the minimum' };
    await executor.run();
    expect(store.ended.get('swap-1')?.reason).toMatch(/price moved/);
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
