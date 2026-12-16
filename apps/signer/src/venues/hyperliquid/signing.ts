import { secp256k1 } from '@noble/curves/secp256k1';
import { keccak_256 } from '@noble/hashes/sha3';
import { msgpack, uint64, type Packable } from './msgpack.ts';

/**
 * Hyperliquid's two signing schemes (spike 3-2, checked against the vectors of its Python SDK):
 * - L1 actions (orders, cancels, leverage, scheduled cancel) sign a phantom "Agent" whose
 *   `connectionId` is the hash of the msgpack of the action, its nonce and its expiry;
 * - user-signed actions (withdrawal, spot/perp transfer, agent approval) sign the action's own fields
 *   with EIP-712.
 */

export type HyperliquidNetwork = 'mainnet' | 'testnet';

export interface HyperliquidSignature {
  r: string;
  s: string;
  v: number;
}

const encoder = new TextEncoder();
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const hexBytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex.replace(/^0x/u, ''), 'hex'));

function word(value: bigint): Uint8Array {
  return hexBytes(value.toString(16).padStart(64, '0'));
}

/** keccak(msgpack(action) ‖ nonce u64 ‖ 0x00 (no vault) [‖ 0x00 ‖ expiresAfter u64]). */
export function actionHash(action: Packable, nonce: number, expiresAfter: number | null): Uint8Array {
  const parts = [msgpack(action), uint64(nonce), Uint8Array.of(0)];
  if (expiresAfter !== null) parts.push(Uint8Array.of(0), uint64(expiresAfter));
  return keccak_256(concat(...parts));
}

type FieldType = 'string' | 'bytes32' | 'address' | 'uint64' | 'uint256' | 'bool';
type Field = readonly [name: string, type: FieldType];
type FieldValue = string | bigint | boolean | Uint8Array;
type Message = Readonly<Record<string, FieldValue>>;

function encodeField(type: FieldType, value: FieldValue): Uint8Array {
  switch (type) {
    case 'bool':
      if (typeof value !== 'boolean') throw new RangeError('a bool field takes a boolean');
      return word(value ? 1n : 0n);
    case 'string':
      return keccak_256(encoder.encode(String(value)));
    case 'bytes32':
      return value instanceof Uint8Array ? value : hexBytes(String(value));
    case 'address':
      return concat(new Uint8Array(12), hexBytes(String(value).toLowerCase()));
    case 'uint64':
    case 'uint256':
      return word(BigInt(value as string | bigint));
  }
}

function structHash(name: string, fields: readonly Field[], message: Message): Uint8Array {
  const members = fields.map(([field, type]) => type + ' ' + field).join(',');
  const typeString = `${name}(${members})`;
  const encoded = fields.map(([field, type]) => {
    const value = message[field];
    if (value === undefined) throw new RangeError(`missing EIP-712 field ${field}`);
    return encodeField(type, value);
  });
  return keccak_256(concat(keccak_256(encoder.encode(typeString)), ...encoded));
}

const DOMAIN: readonly Field[] = [
  ['name', 'string'],
  ['version', 'string'],
  ['chainId', 'uint256'],
  ['verifyingContract', 'address'],
];

function typedDataDigest(domain: Message, primaryType: string, fields: readonly Field[], message: Message): Uint8Array {
  return keccak_256(
    concat(
      Uint8Array.of(0x19, 0x01),
      structHash('EIP712Domain', DOMAIN, domain),
      structHash(primaryType, fields, message),
    ),
  );
}

/** What a key signs for an L1 action. */
export function l1Digest(
  action: Packable,
  nonce: number,
  expiresAfter: number | null,
  network: HyperliquidNetwork,
): Uint8Array {
  const domain = { name: 'Exchange', version: '1', chainId: 1337n, verifyingContract: ZERO_ADDRESS };
  const agent: readonly Field[] = [
    ['source', 'string'],
    ['connectionId', 'bytes32'],
  ];
  return typedDataDigest(domain, 'Agent', agent, {
    source: network === 'mainnet' ? 'a' : 'b',
    connectionId: actionHash(action, nonce, expiresAfter),
  });
}

/** The EIP-712 fields of each user-signed action the signer knows, in their signed order. */
export const USER_SIGNED_FIELDS = {
  withdraw3: {
    primaryType: 'HyperliquidTransaction:Withdraw',
    fields: [
      ['hyperliquidChain', 'string'],
      ['destination', 'string'],
      ['amount', 'string'],
      ['time', 'uint64'],
    ],
  },
  usdSend: {
    primaryType: 'HyperliquidTransaction:UsdSend',
    fields: [
      ['hyperliquidChain', 'string'],
      ['destination', 'string'],
      ['amount', 'string'],
      ['time', 'uint64'],
    ],
  },
  usdClassTransfer: {
    primaryType: 'HyperliquidTransaction:UsdClassTransfer',
    fields: [
      ['hyperliquidChain', 'string'],
      ['amount', 'string'],
      ['toPerp', 'bool'],
      ['nonce', 'uint64'],
    ],
  },
  approveAgent: {
    primaryType: 'HyperliquidTransaction:ApproveAgent',
    fields: [
      ['hyperliquidChain', 'string'],
      ['agentAddress', 'address'],
      ['agentName', 'string'],
      ['nonce', 'uint64'],
    ],
  },
} as const satisfies Record<string, { primaryType: string; fields: readonly Field[] }>;

export type UserSignedType = keyof typeof USER_SIGNED_FIELDS;

/** What the wallet's own key signs for a user-signed action: the action's fields themselves. */
export function userSignedDigest(
  type: UserSignedType,
  signatureChainId: bigint,
  message: Readonly<Record<string, string | bigint | boolean>>,
): Uint8Array {
  const { primaryType, fields } = USER_SIGNED_FIELDS[type];
  const domain = {
    name: 'HyperliquidSignTransaction',
    version: '1',
    chainId: signatureChainId,
    verifyingContract: ZERO_ADDRESS,
  };
  return typedDataDigest(domain, primaryType, fields, message);
}

export function signDigest(digest: Uint8Array, privateKey: Uint8Array): HyperliquidSignature {
  const signature = secp256k1.sign(digest, privateKey, { lowS: true });
  return {
    r: `0x${signature.r.toString(16).padStart(64, '0')}`,
    s: `0x${signature.s.toString(16).padStart(64, '0')}`,
    v: 27 + signature.recovery,
  };
}
