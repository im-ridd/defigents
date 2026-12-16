import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { encodeFunctionData, erc20Abi, parseAbi, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { TransactionRefusedError } from '../errors.ts';
import type { EvmCall } from '../signing/evm.ts';
import { decodeEvmApproval, decodeEvmSwap, KYBERSWAP_ROUTER, NATIVE_TOKEN, VELORA_ROUTER } from './evm-routers.ts';

const recorded = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../test/swap-calls.json'), 'utf8')) as {
  recipient: string;
  kyberswap: { to: string; value: string; data: string };
  velora: { to: string; value: string; data: string };
};

const ARBITRUM = 42_161n;
const USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831';
const WALLET = recorded.recipient;
const STRANGER = '0x1234567890123456789012345678901234567890';

const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex.slice(2), 'hex'));
const call = (to: string, data: string, value = 0n, chainId = ARBITRUM): EvmCall => ({
  chainId,
  to,
  value,
  data: bytes(data),
});

const KYBER_ABI = parseAbi([
  'struct SwapDescriptionV2 { address srcToken; address dstToken; address[] srcReceivers; uint256[] srcAmounts; address[] feeReceivers; uint256[] feeAmounts; address dstReceiver; uint256 amount; uint256 minReturnAmount; uint256 flags; bytes permit; }',
  'struct SwapExecutionParams { address callTarget; address approveTarget; bytes targetData; SwapDescriptionV2 desc; bytes clientData; }',
  'function swap(SwapExecutionParams execution) payable returns (uint256, uint256)',
  'function swapSimpleMode(address caller, SwapDescriptionV2 desc, bytes executorData, bytes clientData) returns (uint256, uint256)',
]);
const VELORA_ABI = parseAbi([
  'struct GenericData { address srcToken; address destToken; uint256 fromAmount; uint256 toAmount; uint256 quotedAmount; bytes32 metadata; address beneficiary; }',
  'function swapExactAmountIn(address executor, GenericData swapData, uint256 partnerAndFee, bytes permit, bytes executorData) payable returns (uint256, uint256, uint256)',
]);

const EXECUTOR = '0x8f10b468b06c6fd214b65f87778827f7d113f996';

function kyberDescription(over: Record<string, unknown> = {}) {
  return {
    srcToken: USDC as Hex,
    dstToken: NATIVE_TOKEN as Hex,
    srcReceivers: [EXECUTOR as Hex],
    srcAmounts: [10_000_000n],
    feeReceivers: [] as Hex[],
    feeAmounts: [] as bigint[],
    dstReceiver: WALLET as Hex,
    amount: 10_000_000n,
    minReturnAmount: 7_000_000_000_000_000n,
    flags: 512n,
    permit: '0x' as Hex,
    ...over,
  };
}

function kyberSwap(over: Record<string, unknown> = {}): string {
  return encodeFunctionData({
    abi: KYBER_ABI,
    functionName: 'swap',
    args: [
      {
        callTarget: EXECUTOR,
        approveTarget: '0x0000000000000000000000000000000000000000',
        targetData: '0xdeadbeef',
        desc: kyberDescription(over),
        clientData: '0x7b7d',
      },
    ],
  });
}

function veloraSwap(over: { partnerAndFee?: bigint; permit?: Hex; srcToken?: Hex } = {}): string {
  return encodeFunctionData({
    abi: VELORA_ABI,
    functionName: 'swapExactAmountIn',
    args: [
      '0x006d0e0d006109f0020f3050000a713780b7b000',
      {
        srcToken: over.srcToken ?? (USDC as Hex),
        destToken: NATIVE_TOKEN,
        fromAmount: 10_000_000n,
        toAmount: 7_000_000_000_000_000n,
        quotedAmount: 7_100_000_000_000_000n,
        metadata: `0x${'00'.repeat(32)}`,
        beneficiary: WALLET as Hex,
      },
      over.partnerAndFee ?? 1n << 92n,
      over.permit ?? '0x',
      '0x1234',
    ],
  });
}

describe('EVM router calls', () => {
  it('reads the calls KyberSwap and Velora really built', () => {
    for (const route of [recorded.kyberswap, recorded.velora]) {
      const swap = decodeEvmSwap(call(route.to, route.data, BigInt(route.value)));
      expect(swap).toMatchObject({
        router: route.to,
        sell: USDC,
        buy: NATIVE_TOKEN,
        amountIn: 10_000_000n,
        recipient: WALLET,
      });
      expect(swap.minOut).toBeGreaterThan(7_000_000_000_000_000n);
    }
  });

  it('reads swapSimpleMode and a sale of the coin with the coin attached', () => {
    const simple = encodeFunctionData({
      abi: KYBER_ABI,
      functionName: 'swapSimpleMode',
      args: [EXECUTOR as Hex, kyberDescription({ srcToken: NATIVE_TOKEN, dstToken: USDC }), '0x', '0x'],
    });
    expect(decodeEvmSwap(call(KYBERSWAP_ROUTER, simple, 10_000_000n))).toMatchObject({ sell: NATIVE_TOKEN, buy: USDC });
    expect(() => decodeEvmSwap(call(KYBERSWAP_ROUTER, simple, 0n))).toThrow(/coin attached/u);
  });

  it.each([
    ['a fee receiver', () => kyberSwap({ feeReceivers: [STRANGER], feeAmounts: [1n] })],
    ['a permit', () => kyberSwap({ permit: '0x1234' })],
    ['a partial fill', () => kyberSwap({ flags: 513n })],
    ['a gas-token burn', () => kyberSwap({ flags: 0x08n })],
    ['executors paid more than is sold', () => kyberSwap({ srcAmounts: [10_000_001n] })],
    ['the same asset on both sides', () => kyberSwap({ dstToken: USDC })],
    ['no least output', () => kyberSwap({ minReturnAmount: 0n })],
  ])('refuses a KyberSwap call with %s', (_label, data) => {
    expect(() => decodeEvmSwap(call(KYBERSWAP_ROUTER, data()))).toThrow(TransactionRefusedError);
  });

  it('refuses a Velora call that pays a partner, carries a permit or sends the coin with a token', () => {
    const partner = (BigInt(`0x${STRANGER.slice(2)}`) << 96n) | 25n;
    expect(decodeEvmSwap(call(VELORA_ROUTER, veloraSwap())).recipient).toBe(WALLET);
    expect(() => decodeEvmSwap(call(VELORA_ROUTER, veloraSwap({ partnerAndFee: partner })))).toThrow(/partner/u);
    expect(() => decodeEvmSwap(call(VELORA_ROUTER, veloraSwap({ partnerAndFee: 25n })))).toThrow(/partner/u);
    expect(() => decodeEvmSwap(call(VELORA_ROUTER, veloraSwap({ permit: '0x01' })))).toThrow(/permit/u);
    expect(() => decodeEvmSwap(call(VELORA_ROUTER, veloraSwap(), 1n))).toThrow(/coin attached/u);
  });

  it('refuses a router that is not of the chain, a function of the wrong router and a cut call', () => {
    // Velora has no Augustus v6.2 on Sonic; Gnosis is served by no router (dropped 2026-12-16).
    expect(() => decodeEvmSwap(call(VELORA_ROUTER, veloraSwap(), 0n, 146n))).toThrow(/router of this chain/u);
    expect(() => decodeEvmSwap(call(KYBERSWAP_ROUTER, kyberSwap(), 0n, 100n))).toThrow(/router of this chain/u);
    expect(() => decodeEvmSwap(call(STRANGER, kyberSwap()))).toThrow(/router of this chain/u);
    expect(() => decodeEvmSwap(call(VELORA_ROUTER, kyberSwap()))).toThrow(/function/u);
    expect(() => decodeEvmSwap(call(KYBERSWAP_ROUTER, kyberSwap().slice(0, 400)))).toThrow(TransactionRefusedError);
  });

  it('reads an approval for a router and refuses any other spender or a coin attached', () => {
    const approve = (spender: string, amount: bigint): string =>
      encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender as Hex, amount] });
    expect(decodeEvmApproval(call(USDC, approve(KYBERSWAP_ROUTER, 5n)))).toEqual({
      token: USDC,
      spender: KYBERSWAP_ROUTER,
      amount: 5n,
    });
    expect(() => decodeEvmApproval(call(USDC, approve(STRANGER, 5n)))).toThrow(/spender/u);
    expect(() => decodeEvmApproval(call(USDC, approve(VELORA_ROUTER, 5n), 1n))).toThrow(/coin/u);
    const transfer = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [STRANGER as Hex, 5n] });
    expect(() => decodeEvmApproval(call(USDC, transfer))).toThrow(/only an approval/u);
  });
});
