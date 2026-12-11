import {
  encodeFunctionData,
  erc20Abi,
  parseTransaction,
  recoverTransactionAddress,
  serializeTransaction,
  type TransactionSerializableEIP1559,
} from 'viem';
import { describe, expect, it } from 'vitest';
import { ABANDON } from '../../test/fixtures.ts';
import { TransactionRefusedError } from '../errors.ts';
import { evmAddressFromPrivateKey, evmPrivateKeyFromSeed } from '../keys/derivation.ts';
import { mnemonicSeed } from '../keys/mnemonic.ts';
import { MAX_TRANSFER_GAS, parseEvmTransaction, signEvmTransaction } from './evm.ts';

const KEY = evmPrivateKeyFromSeed(mnemonicSeed(ABANDON));
const OWN = evmAddressFromPrivateKey(KEY);
const RECIPIENT = '0x52908400098527886E0F7030069857D2E4169EE7';
const USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';

const base: TransactionSerializableEIP1559 = {
  type: 'eip1559',
  chainId: 42_161,
  nonce: 7,
  maxPriorityFeePerGas: 1_000_000n,
  maxFeePerGas: 20_000_000n,
  gas: 21_000n,
  to: RECIPIENT,
  value: 1_000_000_000_000_000n,
};

const raw = (tx: TransactionSerializableEIP1559): Uint8Array =>
  Uint8Array.from(Buffer.from(serializeTransaction(tx).slice(2), 'hex'));

const tokenData = (to: `0x${string}`, amount: bigint): `0x${string}` =>
  encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] });

/** The signed bytes as viem reads them: the EIP-1559 type byte, then the RLP list. */
function eip1559Hex(bytes: Uint8Array): `0x02${string}` {
  expect(bytes[0]).toBe(2);
  return `0x02${Buffer.from(bytes.subarray(1)).toString('hex')}`;
}

describe('EVM transfers', () => {
  it('signs a coin transfer that any client reads back with our address as sender', async () => {
    const parsed = parseEvmTransaction(raw(base));
    expect(parsed.transfer).toEqual({
      chainId: 42_161n,
      recipient: RECIPIENT.toLowerCase(),
      token: undefined,
      amount: 1_000_000_000_000_000n,
    });
    const { signed, hash } = signEvmTransaction(parsed, KEY);
    const serialized = eip1559Hex(signed);
    expect(await recoverTransactionAddress({ serializedTransaction: serialized })).toBe(OWN);
    const read = parseTransaction(serialized);
    expect(read).toMatchObject({ chainId: 42_161, nonce: 7, to: RECIPIENT.toLowerCase(), value: base.value });
    expect(hash).toMatch(/^0x[0-9a-f]{64}$/u);
  });

  it('signs an ERC-20 transfer, naming the token and the real recipient', async () => {
    const tx = { ...base, to: USDC, value: 0n, gas: 65_000n, data: tokenData(RECIPIENT, 2_500_000n) } as const;
    const parsed = parseEvmTransaction(raw(tx));
    expect(parsed.transfer).toEqual({
      chainId: 42_161n,
      recipient: RECIPIENT.toLowerCase(),
      token: USDC.toLowerCase(),
      amount: 2_500_000n,
    });
    const signed = eip1559Hex(signEvmTransaction(parsed, KEY).signed);
    expect(await recoverTransactionAddress({ serializedTransaction: signed })).toBe(OWN);
  });

  it('refuses anything that is not one plain transfer', () => {
    const approve = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [RECIPIENT, 1n] });
    const refused: TransactionSerializableEIP1559[] = [
      { ...base, value: 0n },
      { ...base, to: USDC, value: 0n, data: approve },
      { ...base, to: USDC, value: 1n, data: tokenData(RECIPIENT, 1n) },
      { ...base, to: USDC, value: 0n, data: tokenData(RECIPIENT, 0n) },
      { ...base, gas: MAX_TRANSFER_GAS + 1n },
      { ...base, accessList: [{ address: USDC, storageKeys: [] }] },
      { ...base, to: undefined, data: '0x6000' },
    ];
    for (const tx of refused) expect(() => parseEvmTransaction(raw(tx))).toThrow(TransactionRefusedError);
    const legacy = serializeTransaction({
      type: 'legacy',
      chainId: 1,
      nonce: 0,
      gasPrice: 1n,
      gas: 21_000n,
      to: RECIPIENT,
      value: 1n,
    });
    expect(() => parseEvmTransaction(Uint8Array.from(Buffer.from(legacy.slice(2), 'hex')))).toThrow(
      TransactionRefusedError,
    );
  });
});
