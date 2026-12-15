// Hyperliquid signing with only the signer's libraries (@noble): msgpack, L1 action hash, EIP-712.
// Throwaway spike code (Agents 3-2): the real version is rewritten clean inside apps/signer.
import { secp256k1 } from '@noble/curves/secp256k1';
import { keccak_256 } from '@noble/hashes/sha3';

const enc = new TextEncoder();

// --- msgpack: only what Hyperliquid actions use (maps with string keys, arrays, strings, ints, bools, nil).
// Integers take the smallest encoding, as Python's msgpack does; key order is the insertion order.
function packInt(n, out) {
  const v = BigInt(n);
  if (v < 0n) throw new Error('negative integers are not used by actions');
  if (v < 128n) out.push(Number(v));
  else if (v < 256n) out.push(0xcc, Number(v));
  else if (v < 65_536n) out.push(0xcd, Number(v >> 8n), Number(v & 0xffn));
  else if (v < 4_294_967_296n) out.push(0xce, ...bytesBE(v, 4));
  else out.push(0xcf, ...bytesBE(v, 8));
}

function bytesBE(v, size) {
  const b = [];
  for (let i = size - 1; i >= 0; i--) b.push(Number((v >> BigInt(8 * i)) & 0xffn));
  return b;
}

function packStr(s, out) {
  const b = enc.encode(s);
  if (b.length < 32) out.push(0xa0 | b.length);
  else if (b.length < 256) out.push(0xd9, b.length);
  else if (b.length < 65_536) out.push(0xda, b.length >> 8, b.length & 0xff);
  else throw new Error('string too long');
  out.push(...b);
}

function packLen(n, fix, b16, out) {
  if (n < 16) out.push(fix | n);
  else if (n < 65_536) out.push(b16, n >> 8, n & 0xff);
  else throw new Error('collection too long');
}

export function msgpack(value, out = []) {
  if (value === null || value === undefined) out.push(0xc0);
  else if (value === true) out.push(0xc3);
  else if (value === false) out.push(0xc2);
  else if (typeof value === 'number' || typeof value === 'bigint') {
    if (typeof value === 'number' && !Number.isInteger(value)) throw new Error('floats are never signed');
    packInt(value, out);
  } else if (typeof value === 'string') packStr(value, out);
  else if (Array.isArray(value)) {
    packLen(value.length, 0x90, 0xdc, out);
    for (const item of value) msgpack(item, out);
  } else if (typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    packLen(entries.length, 0x80, 0xde, out);
    for (const [k, v] of entries) {
      packStr(k, out);
      msgpack(v, out);
    }
  } else throw new Error(`cannot pack ${typeof value}`);
  return out;
}

const hexToBytes = (h) => Uint8Array.from(Buffer.from(h.replace(/^0x/, ''), 'hex'));
export const toHex = (b) => `0x${Buffer.from(b).toString('hex')}`;

/** keccak(msgpack(action) || nonce u64 || vault flag [|| vault] [|| 0x00 || expiresAfter u64]). */
export function actionHash(action, vaultAddress, nonce, expiresAfter) {
  const bytes = msgpack(action);
  bytes.push(...bytesBE(BigInt(nonce), 8));
  if (vaultAddress == null) bytes.push(0);
  else bytes.push(1, ...hexToBytes(vaultAddress.toLowerCase()));
  if (expiresAfter != null) bytes.push(0, ...bytesBE(BigInt(expiresAfter), 8));
  return keccak_256(Uint8Array.from(bytes));
}

// --- EIP-712, only the field types Hyperliquid uses.
const word = (v) => Uint8Array.from(bytesBE(BigInt(v), 32));
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) {
    out.set(p, i);
    i += p.length;
  }
  return out;
};

function encodeField(type, value) {
  switch (type) {
    case 'string':
      return keccak_256(enc.encode(value));
    case 'bytes32':
      return typeof value === 'string' ? hexToBytes(value) : value;
    case 'address':
      return concat(new Uint8Array(12), hexToBytes(value.toLowerCase()));
    case 'bool':
      return word(value ? 1 : 0);
    case 'uint64':
    case 'uint256':
      return word(value);
    default:
      throw new Error(`EIP-712 type ${type} not supported`);
  }
}

function structHash(name, fields, message) {
  const typeString = `${name}(${fields.map((f) => `${f.type} ${f.name}`).join(',')})`;
  const parts = [keccak_256(enc.encode(typeString)), ...fields.map((f) => encodeField(f.type, message[f.name]))];
  return keccak_256(concat(...parts));
}

const DOMAIN_FIELDS = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];

export function typedDataDigest(domain, primaryType, fields, message) {
  return keccak_256(
    concat(
      Uint8Array.of(0x19, 0x01),
      structHash('EIP712Domain', DOMAIN_FIELDS, domain),
      structHash(primaryType, fields, message),
    ),
  );
}

const ZERO = '0x0000000000000000000000000000000000000000';
const AGENT_FIELDS = [
  { name: 'source', type: 'string' },
  { name: 'connectionId', type: 'bytes32' },
];

/** What the key signs for an L1 action (orders, cancels, TWAP, trailing stops, scheduleCancel...). */
export function l1Digest(action, { vaultAddress = null, nonce, expiresAfter = null, mainnet }) {
  const connectionId = actionHash(action, vaultAddress, nonce, expiresAfter);
  return typedDataDigest({ name: 'Exchange', version: '1', chainId: 1337, verifyingContract: ZERO }, 'Agent', AGENT_FIELDS, {
    source: mainnet ? 'a' : 'b',
    connectionId,
  });
}

export const USER_SIGNED = {
  withdraw3: {
    primary: 'HyperliquidTransaction:Withdraw',
    fields: [
      { name: 'hyperliquidChain', type: 'string' },
      { name: 'destination', type: 'string' },
      { name: 'amount', type: 'string' },
      { name: 'time', type: 'uint64' },
    ],
  },
  usdSend: {
    primary: 'HyperliquidTransaction:UsdSend',
    fields: [
      { name: 'hyperliquidChain', type: 'string' },
      { name: 'destination', type: 'string' },
      { name: 'amount', type: 'string' },
      { name: 'time', type: 'uint64' },
    ],
  },
  usdClassTransfer: {
    primary: 'HyperliquidTransaction:UsdClassTransfer',
    fields: [
      { name: 'hyperliquidChain', type: 'string' },
      { name: 'amount', type: 'string' },
      { name: 'toPerp', type: 'bool' },
      { name: 'nonce', type: 'uint64' },
    ],
  },
  approveAgent: {
    primary: 'HyperliquidTransaction:ApproveAgent',
    fields: [
      { name: 'hyperliquidChain', type: 'string' },
      { name: 'agentAddress', type: 'address' },
      { name: 'agentName', type: 'string' },
      { name: 'nonce', type: 'uint64' },
    ],
  },
};

/** What the key signs for a user-signed action (withdraw, transfers, approveAgent): the action itself. */
export function userSignedDigest(action) {
  const kind = USER_SIGNED[action.type];
  if (!kind) throw new Error(`no user-signed scheme for ${action.type}`);
  const domain = {
    name: 'HyperliquidSignTransaction',
    version: '1',
    chainId: BigInt(action.signatureChainId),
    verifyingContract: ZERO,
  };
  return typedDataDigest(domain, kind.primary, kind.fields, action);
}

export function sign(digest, privateKey) {
  const sig = secp256k1.sign(digest, hexToBytes(privateKey), { lowS: true });
  return { r: `0x${sig.r.toString(16).padStart(64, '0')}`, s: `0x${sig.s.toString(16).padStart(64, '0')}`, v: 27 + sig.recovery };
}

export function addressOf(privateKey) {
  const pub = secp256k1.getPublicKey(hexToBytes(privateKey), false).subarray(1);
  return toHex(keccak_256(pub).subarray(12));
}

export function randomKey() {
  return toHex(secp256k1.utils.randomPrivateKey());
}

// --- Wire formats: numbers go as strings without trailing zeros (the SDK's float_to_wire).
export function wireDecimal(text) {
  if (!/^\d+(\.\d+)?$/.test(text)) throw new Error(`not a decimal: ${text}`);
  const [int, frac = ''] = text.split('.');
  const f = frac.replace(/0+$/, '');
  const i = int.replace(/^0+(?=\d)/, '');
  return f === '' ? i : `${i}.${f}`;
}
