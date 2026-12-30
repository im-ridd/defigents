import { ed25519 } from '@noble/curves/ed25519';
import { base58 } from '@scure/base';
import {
  encodeFunctionData,
  erc20Abi,
  parseAbi,
  parseTransaction,
  recoverTransactionAddress,
  serializeTransaction,
  type Hex,
  type TransactionSerializedEIP1559,
} from 'viem';
import { beforeEach, describe, expect, it } from 'vitest';
import { ABANDON, LIGHT_KDF, PASSPHRASE, TENANT_A, WALLET_1 } from '../../test/fixtures.ts';
import { createMemoryStore, type MemoryStore } from '../../test/memory-store.ts';
import { data, jupiterRouteAccounts, jupiterRouteData, v0Message } from '../../test/solana-message.ts';
import {
  MandateRefusedError,
  PlatformLimitError,
  SignerLockedError,
  TransactionRefusedError,
  WalletPausedError,
} from '../errors.ts';
import { associatedTokenAccount, SPL_CLASSIC_PROGRAM, SYSTEM_PROGRAM } from '../signing/solana.ts';
import { createVault, type Vault } from '../vault/vault.ts';
import { parseUnits } from '../venues/decimal.ts';
import { SOL_ASSET, SOLANA_CHAIN } from './assets.ts';
import { KYBERSWAP_ROUTER, NATIVE_TOKEN, VELORA_ROUTER } from './evm-routers.ts';
import { JUPITER_PROGRAM, WRAPPED_SOL } from './jupiter.ts';
import type { SwapMandateRecord } from './policy.ts';

const REF = { tenantId: TENANT_A, walletId: WALLET_1 };
const MANDATE = '66666666-6666-4666-8666-666666666666';
const ARBITRUM = 'eip155:42161';
const USDC_TOKEN = '0xaf88d065e77c8cc2239327c5edb3a432268e5831';
const USDC = `${ARBITRUM}/erc20:${USDC_TOKEN}`;
const ETH = `${ARBITRUM}/slip44:60`;
const SOLANA_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const SOLANA_USDC = `${SOLANA_CHAIN}/token:${SOLANA_USDC_MINT}`;
const STRANGER = '0x1234567890123456789012345678901234567890';
const EXECUTOR = '0x8f10b468b06c6fd214b65f87778827f7d113f996';
const units = (text: string): bigint => parseUnits(text) ?? 0n;

const KYBER_ABI = parseAbi([
  'struct SwapDescriptionV2 { address srcToken; address dstToken; address[] srcReceivers; uint256[] srcAmounts; address[] feeReceivers; uint256[] feeAmounts; address dstReceiver; uint256 amount; uint256 minReturnAmount; uint256 flags; bytes permit; }',
  'function swapSimpleMode(address caller, SwapDescriptionV2 desc, bytes executorData, bytes clientData) returns (uint256, uint256)',
]);

let store: MemoryStore;
let vault: Vault;
let now: Date;
let own: { evm: string; solana: string };

function mandate(over: Partial<SwapMandateRecord> = {}): SwapMandateRecord {
  return {
    id: MANDATE,
    tenantId: TENANT_A,
    walletId: WALLET_1,
    kind: 'swap',
    chain: ARBITRUM,
    network: 'mainnet',
    sellAsset: USDC,
    buyAsset: ETH,
    // 300 USDC for at least 0.09 ETH.
    maxSell: 300_000_000n,
    minBuy: 9n * 10n ** 16n,
    exit: false,
    expiresAt: new Date(now.getTime() + 600_000),
    revokedAt: null,
    ...over,
  };
}

/** 100 USDC for at least 0.03 ETH through KyberSwap, as the worker builds it. */
function evmSwap(over: { amount?: bigint; minOut?: bigint; to?: string; receiver?: string } = {}): string {
  const amount = over.amount ?? 100_000_000n;
  const data = encodeFunctionData({
    abi: KYBER_ABI,
    functionName: 'swapSimpleMode',
    args: [
      EXECUTOR,
      {
        srcToken: USDC_TOKEN,
        dstToken: NATIVE_TOKEN,
        srcReceivers: [EXECUTOR],
        srcAmounts: [amount],
        feeReceivers: [],
        feeAmounts: [],
        dstReceiver: (over.receiver ?? own.evm) as Hex,
        amount,
        minReturnAmount: over.minOut ?? 3n * 10n ** 16n,
        flags: 0n,
        permit: '0x',
      },
      '0x',
      '0x',
    ],
  });
  return unsigned(over.to ?? KYBERSWAP_ROUTER, data);
}

function unsigned(to: string, data: Hex, gas = 1_000_000n): string {
  return serializeTransaction({
    type: 'eip1559',
    chainId: 42_161,
    nonce: 3,
    maxPriorityFeePerGas: 0n,
    maxFeePerGas: 1_000_000_000n,
    gas,
    to: to as Hex,
    value: 0n,
    data,
  });
}

const approval = (amount: bigint, spender = KYBERSWAP_ROUTER): string =>
  unsigned(
    USDC_TOKEN,
    encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender as Hex, amount] }),
    60_000n,
  );

const fresh = (usd: string, decimals: number | null) => ({ usd, at: now, decimals, spam: false });

beforeEach(async () => {
  now = new Date(Date.UTC(2026, 11, 16, 12));
  store = createMemoryStore();
  store.addWallet(REF);
  store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'ready');
  store.mandates.set(MANDATE, mandate());
  store.prices.set(USDC, fresh('1', 6));
  store.prices.set(ETH, fresh('3000', null));
  store.prices.set(SOLANA_USDC, fresh('1', 6));
  store.prices.set(SOL_ASSET, fresh('150', null));
  vault = createVault({
    store,
    kdf: LIGHT_KDF,
    venues: {
      network: 'mainnet',
      caps: { maxOrderNotional: units('400'), maxDailyNotional: units('1000'), maxOpeningPerMinute: 5 },
      tradingKeyIps: [],
    },
    now: () => now,
  });
  await vault.initialize(PASSPHRASE);
  const imported = await vault.importWallet(REF, ABANDON);
  own = { evm: imported.addresses.evm?.toLowerCase() ?? '', solana: imported.addresses.solana ?? '' };
});

const swap = (transaction: string, mandateId = MANDATE) =>
  vault.swaps.swap({ ...REF, mandateId, chain: ARBITRUM, transaction });

describe('signing an EVM swap', () => {
  it('signs a swap inside its mandate and records what it sold and what it was worth', async () => {
    const signed = await swap(evmSwap());
    expect(signed).toMatchObject({
      router: KYBERSWAP_ROUTER,
      sold: { asset: USDC, amount: '100000000' },
      bought: { asset: ETH, minimum: '30000000000000000' },
    });
    const from = await recoverTransactionAddress({
      serializedTransaction: signed.signed as TransactionSerializedEIP1559,
    });
    expect(from.toLowerCase()).toBe(own.evm);
    expect(parseTransaction(signed.signed as Hex).to?.toLowerCase()).toBe(KYBERSWAP_ROUTER);
    expect(store.signatures).toMatchObject([
      { purpose: 'swap', mandateId: MANDATE, opening: 1, notional: units('100'), amount: 100_000_000n },
    ]);
    expect(store.signatures[0]?.ref).toMatchObject({ venue: ARBITRUM, network: 'mainnet' });
  });

  it('counts what the mandate already sold', async () => {
    await swap(evmSwap());
    await swap(evmSwap());
    await swap(evmSwap());
    await expect(swap(evmSwap())).rejects.toThrow(/total-exceeded/u);
  });

  it('refuses a worse price, another receiver, another router or a mandate of another kind', async () => {
    await expect(swap(evmSwap({ minOut: 3n * 10n ** 16n - 1n }))).rejects.toThrow(/worse-price/u);
    await expect(swap(evmSwap({ receiver: STRANGER }))).rejects.toBeInstanceOf(TransactionRefusedError);
    await expect(swap(evmSwap({ to: STRANGER }))).rejects.toBeInstanceOf(TransactionRefusedError);
    await expect(swap(evmSwap(), '77777777-7777-4777-8777-777777777777')).rejects.toThrow(/no-mandate/u);
    store.mandates.set(MANDATE, { ...mandate(), kind: 'orders' } as never);
    await expect(swap(evmSwap())).rejects.toThrow(/kind/u);
    expect(store.signatures).toEqual([]);
  });

  it('refuses while paused unless the mandate is an exit the user set', async () => {
    store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'paused');
    await expect(swap(evmSwap())).rejects.toBeInstanceOf(WalletPausedError);
    store.mandates.set(MANDATE, mandate({ exit: true }));
    await expect(swap(evmSwap())).resolves.toMatchObject({ sold: { amount: '100000000' } });
  });

  it('keeps swaps and orders under the same caps, and refuses what nobody can value', async () => {
    store.mandates.set(MANDATE, mandate({ maxSell: 1_000_000_000n, minBuy: 3n * 10n ** 17n }));
    await expect(swap(evmSwap({ amount: 500_000_000n, minOut: 15n * 10n ** 16n }))).rejects.toThrow(/order-cap/u);
    store.signatures.push({
      ref: { ...REF, venue: 'venue:hyperliquid', network: 'mainnet' },
      purpose: 'venue-order',
      mandateId: null,
      opening: 1,
      notional: units('950'),
      amount: 0n,
      at: now,
    });
    await expect(swap(evmSwap())).rejects.toBeInstanceOf(PlatformLimitError);
    store.signatures.length = 0;
    store.prices.clear();
    await expect(swap(evmSwap())).rejects.toThrow(/unpriced/u);
  });

  it('signs nothing while the signer is locked', async () => {
    vault.lock();
    await expect(swap(evmSwap())).rejects.toBeInstanceOf(SignerLockedError);
  });
});

describe('signing an approval', () => {
  const approve = (transaction: string, mandateId: string | null = MANDATE) =>
    vault.swaps.approve({ ...REF, mandateId, chain: ARBITRUM, transaction });

  it('signs an exact approval of the mandate’s sell token for a router', async () => {
    const signed = await approve(approval(100_000_000n, VELORA_ROUTER));
    expect(signed).toMatchObject({ asset: USDC, spender: VELORA_ROUTER, amount: '100000000' });
    const from = await recoverTransactionAddress({
      serializedTransaction: signed.signed as TransactionSerializedEIP1559,
    });
    expect(from.toLowerCase()).toBe(own.evm);
    expect(store.signatures).toMatchObject([{ purpose: 'approve', opening: 0, notional: 0n, amount: 0n }]);
  });

  it('refuses more than the mandate may still sell, another spender, or no mandate', async () => {
    await expect(approve(approval(300_000_001n))).rejects.toThrow(/total-exceeded/u);
    await expect(approve(approval(1n, STRANGER))).rejects.toBeInstanceOf(TransactionRefusedError);
    await expect(approve(approval(1n), null)).rejects.toBeInstanceOf(MandateRefusedError);
  });

  it('takes an allowance back without a mandate, even while paused', async () => {
    store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'paused');
    await expect(approve(approval(5n))).rejects.toBeInstanceOf(WalletPausedError);
    await expect(approve(approval(0n), null)).resolves.toMatchObject({ amount: '0' });
  });
});

describe('signing a Solana swap', () => {
  const solMandate = (): SwapMandateRecord =>
    mandate({
      chain: SOLANA_CHAIN,
      sellAsset: SOL_ASSET,
      buyAsset: SOLANA_USDC,
      maxSell: 10n ** 9n,
      minBuy: 140_000_000n,
    });

  /** 0.1 SOL for USDC through Jupiter, compiled as the worker does: pools from a lookup table. */
  function message(destinationMint = SOLANA_USDC_MINT, shared = true): string {
    const wallet = own.solana;
    const wsol = associatedTokenAccount(wallet, WRAPPED_SOL, SPL_CLASSIC_PROGRAM);
    const destination = associatedTokenAccount(wallet, destinationMint, SPL_CLASSIC_PROGRAM);
    const pool = 'HTvjzsfX3yU6BUodCjZ5vZkUrAxMDTrBs3CJaq43ashR';
    const bytes = v0Message(
      wallet,
      [
        { program: SYSTEM_PROGRAM, accounts: [wallet, wsol], data: data.systemTransfer(100_000_000n) },
        { program: SPL_CLASSIC_PROGRAM, accounts: [wsol], data: Uint8Array.of(17) },
        {
          program: JUPITER_PROGRAM,
          accounts: [
            ...jupiterRouteAccounts({
              wallet,
              source: wsol,
              destination,
              sellMint: WRAPPED_SOL,
              buyMint: SOLANA_USDC_MINT,
              tokenProgram: SPL_CLASSIC_PROGRAM,
              jupiter: JUPITER_PROGRAM,
            }),
            pool,
          ],
          data: jupiterRouteData(shared, { inAmount: 100_000_000n, quoted: 15_000_000n, slippage: 50 }),
        },
        { program: SPL_CLASSIC_PROGRAM, accounts: [wsol, wallet, wallet], data: Uint8Array.of(9) },
      ],
      [pool, WRAPPED_SOL, SOLANA_USDC_MINT],
    );
    return Buffer.from(bytes).toString('base64');
  }

  it('signs a v0 swap that pays the wallet’s own account of the mandate’s asset', async () => {
    store.mandates.set(MANDATE, solMandate());
    const transaction = message();
    const signed = await vault.swaps.swap({ ...REF, mandateId: MANDATE, chain: SOLANA_CHAIN, transaction });
    expect(signed).toMatchObject({
      router: JUPITER_PROGRAM,
      sold: { asset: SOL_ASSET, amount: '100000000' },
      bought: { asset: SOLANA_USDC, minimum: '14925000' },
    });
    const wire = Buffer.from(signed.signed, 'base64');
    const signature = wire.subarray(1, 65);
    expect(base58.encode(signature)).toBe(signed.hash);
    expect(ed25519.verify(signature, Buffer.from(transaction, 'base64'), base58.decode(own.solana))).toBe(true);
    // 0.1 SOL at 150 = 15 USD, against 14.925 USDC at 1: the larger counts.
    expect(store.signatures[0]).toMatchObject({ purpose: 'swap', notional: units('15'), amount: 100_000_000n });
  });

  it('refuses the route whose pools can pay somebody else, for a wallet that may already hold the coin', async () => {
    store.mandates.set(MANDATE, solMandate());
    const transaction = message(SOLANA_USDC_MINT, false);
    await expect(vault.swaps.swap({ ...REF, mandateId: MANDATE, chain: SOLANA_CHAIN, transaction })).rejects.toThrow(
      /paid by its own program/u,
    );
    expect(store.signatures).toEqual([]);
  });

  it('refuses a swap that pays the wallet in another asset than the mandate’s', async () => {
    store.mandates.set(MANDATE, solMandate());
    const bonk = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
    const transaction = message(bonk);
    await expect(vault.swaps.swap({ ...REF, mandateId: MANDATE, chain: SOLANA_CHAIN, transaction })).rejects.toThrow(
      /market/u,
    );
  });
});
