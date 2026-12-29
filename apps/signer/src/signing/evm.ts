import { secp256k1 } from '@noble/curves/secp256k1';
import { keccak_256 } from '@noble/hashes/sha3';
import { TransactionRefusedError } from '../errors.ts';
import { integerBytes, rlpDecode, rlpEncode, rlpInteger, type RlpItem } from './rlp.ts';

/** EIP-1559 transactions only: every chain of the catalog accepts them. */
const TYPE_EIP1559 = 0x02;
/** `transfer(address,uint256)` of an ERC-20 token. */
const ERC20_TRANSFER = 'a9059cbb';
/**
 * Gas a plain transfer may ask for. A coin costs 21,000 and a token 30,000–100,000 on most chains, but
 * Arbitrum counts its L1 cost in gas units too: the limit leaves room for that, and the fee ceiling
 * below is what really bounds the cost.
 */
export const MAX_TRANSFER_GAS = 2_000_000n;

const ETH = 10n ** 18n;
/** ETH-based rollups with cheap gas: a transfer costs well under a cent. */
export const ROLLUP_CEILING = ETH / 500n;

/**
 * The chains transfers may be signed on, with the most a transfer may pay in fees there (gas limit ×
 * max fee per gas, in the coin's smallest unit). Far above a normal transfer even when the network is
 * busy, far below what a bad request could burn. zkSync is left out: its gas units are not comparable.
 */
export const MAX_FEE_BY_CHAIN: ReadonlyMap<bigint, bigint> = new Map([
  [1n, ETH / 50n], // Ethereum: 0.02 ETH
  [10n, ROLLUP_CEILING], // OP Mainnet
  [25n, 20n * ETH], // Cronos: 20 CRO
  [56n, ETH / 100n], // BNB Smart Chain: 0.01 BNB
  [130n, ROLLUP_CEILING], // Unichain
  [137n, 10n * ETH], // Polygon: 10 POL
  [146n, 5n * ETH], // Sonic: 5 S
  [999n, ETH / 20n], // HyperEVM: 0.05 HYPE
  [8453n, ROLLUP_CEILING], // Base
  [42_161n, ROLLUP_CEILING], // Arbitrum One
  [43_114n, ETH / 10n], // Avalanche C-Chain: 0.1 AVAX
  [59_144n, ROLLUP_CEILING], // Linea
  [80_094n, ETH / 2n], // Berachain: 0.5 BERA
  [81_457n, ROLLUP_CEILING], // Blast
  [534_352n, ROLLUP_CEILING], // Scroll
]);

/** What an unsigned EVM transaction does, once it is known to be a plain transfer. */
export interface EvmTransfer {
  chainId: bigint;
  /** Lowercase recipient: the address that receives the coin or the token. */
  recipient: string;
  /** Lowercase token contract, or undefined for the chain's coin. */
  token: string | undefined;
  amount: bigint;
}

/** Any unsigned EIP-1559 transaction, read but not yet judged: what it calls, with what. */
export interface EvmCall {
  chainId: bigint;
  /** Lowercase address called. */
  to: string;
  value: bigint;
  data: Uint8Array;
}

/** A transaction ready to sign: the nine fields as they will be signed, and their digest. */
export interface SignableEvmTransaction {
  fields: RlpItem[];
  /** keccak256 of the unsigned transaction: what the key signs. */
  digest: Uint8Array;
}

export interface ParsedEvmCall extends SignableEvmTransaction {
  call: EvmCall;
}

export interface ParsedEvmTransaction extends SignableEvmTransaction {
  transfer: EvmTransfer;
}

const refuse = (message: string): never => {
  throw new TransactionRefusedError(message);
};

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

function bytesField(item: RlpItem | undefined): Uint8Array {
  return item instanceof Uint8Array ? item : refuse('the transaction has a malformed field');
}

function address(item: RlpItem | undefined): string {
  const bytes = bytesField(item);
  if (bytes.length !== 20) refuse('the transaction has no recipient');
  return `0x${hex(bytes)}`;
}

/** A coin transfer (no data) or an ERC-20 `transfer` with no coin attached; nothing else. */
function transferOf(call: EvmCall): EvmTransfer {
  const { chainId, to, value, data } = call;
  if (data.length === 0) {
    if (value === 0n) refuse('the transfer moves nothing');
    return { chainId, recipient: to, token: undefined, amount: value };
  }
  if (data.length !== 68 || hex(data.subarray(0, 4)) !== ERC20_TRANSFER) {
    refuse('only a plain transfer of a coin or a token can be signed');
  }
  if (value !== 0n) refuse('a token transfer cannot also send the coin');
  const word = data.subarray(4, 36);
  if (word.subarray(0, 12).some((b) => b !== 0)) refuse('the token recipient is not an address');
  const amount = BigInt(`0x${hex(data.subarray(36, 68))}`);
  if (amount === 0n) refuse('the transfer moves nothing');
  return { chainId, recipient: `0x${hex(word.subarray(12))}`, token: to, amount };
}

/**
 * Reads an unsigned EIP-1559 transaction (`0x02 || rlp([chainId, nonce, maxPriorityFeePerGas,
 * maxFeePerGas, gasLimit, to, value, data, accessList])`) on a chain of `ceilings`, with a gas limit
 * up to `maxGas` and a fee within the chain's ceiling, no access list and a recipient. What it calls
 * is for the caller to judge.
 */
export function parseEvmCall(raw: Uint8Array, ceilings: ReadonlyMap<bigint, bigint>, maxGas: bigint): ParsedEvmCall {
  if (raw[0] !== TYPE_EIP1559) refuse('only EIP-1559 transactions can be signed');
  const decoded = rlpDecode(raw.subarray(1));
  if (!Array.isArray(decoded) || decoded.length !== 9) refuse('the transaction does not have nine fields');
  const fields = decoded as RlpItem[];
  const [chainField, nonce, tip, maxFee, gasField, toField, valueField, dataField, accessList] = fields;
  rlpInteger(nonce);
  rlpInteger(tip);
  const chainId = rlpInteger(chainField);
  const ceiling = ceilings.get(chainId) ?? refuse('signing is not enabled on this chain');
  const gas = rlpInteger(gasField);
  if (gas === 0n || gas > maxGas) refuse('the gas limit is out of bounds');
  if (gas * rlpInteger(maxFee) > ceiling) refuse('the fee could exceed the ceiling of this chain');
  if (!Array.isArray(accessList) || accessList.length > 0) refuse('the transaction has an access list');
  const call = { chainId, to: address(toField), value: rlpInteger(valueField), data: bytesField(dataField) };
  return { call, fields, digest: keccak_256(raw) };
}

/**
 * Reads an unsigned EIP-1559 transaction and keeps it only if it is a plain transfer with a sensible
 * gas limit, on a chain of `ceilings` (by default the chains transfers may be signed on).
 */
export function parseEvmTransaction(
  raw: Uint8Array,
  ceilings: ReadonlyMap<bigint, bigint> = MAX_FEE_BY_CHAIN,
): ParsedEvmTransaction {
  const { call, fields, digest } = parseEvmCall(raw, ceilings, MAX_TRANSFER_GAS);
  return { transfer: transferOf(call), fields, digest };
}

/** The nonce of a parsed transaction: of those with the same one, the chain takes one. */
export const nonceOf = ({ fields }: SignableEvmTransaction): bigint => rlpInteger(fields[1]);

/** The most a parsed transaction can cost in fees, in the coin's smallest unit. */
export const maxFeeOf = ({ fields }: SignableEvmTransaction): bigint => rlpInteger(fields[3]) * rlpInteger(fields[4]);

/** Signs a parsed transaction: the signed bytes to broadcast and their hash. */
export function signEvmTransaction(
  parsed: SignableEvmTransaction,
  privateKey: Uint8Array,
): { signed: Uint8Array; hash: string } {
  const signature = secp256k1.sign(parsed.digest, privateKey);
  const body = rlpEncode([
    ...parsed.fields,
    integerBytes(BigInt(signature.recovery)),
    integerBytes(signature.r),
    integerBytes(signature.s),
  ]);
  const signed = new Uint8Array(body.length + 1);
  signed[0] = TYPE_EIP1559;
  signed.set(body, 1);
  return { signed, hash: `0x${hex(keccak_256(signed))}` };
}
