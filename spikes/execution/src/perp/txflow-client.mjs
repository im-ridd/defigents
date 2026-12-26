// Shared by the TxFlow probes of Agents 9-1: a throwaway account and its agent key, signed with the signer's own msgpack.
// TESTNET ONLY: the network is not a parameter. Run the probes from the repository root.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const API = 'https://rpc.txflow-testnet.xyz';
const NETWORK = 'TxFlow-Testnet';
const CHAIN = 2511;

const signer = pathToFileURL(`${process.cwd()}/apps/signer/`);
const require = createRequire(new URL('package.json', signer));
const load = (name) => import(pathToFileURL(require.resolve(name)).href);
const { secp256k1 } = await load('@noble/curves/secp256k1');
const { keccak_256 } = await load('@noble/hashes/sha3');
const { msgpack, uint64 } = await import(new URL('src/venues/hyperliquid/msgpack.ts', signer).href);

export const hex = (bytes) => `0x${Buffer.from(bytes).toString('hex')}`;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bytes = (text) => Uint8Array.from(Buffer.from(text.replace(/^0x/u, ''), 'hex'));
const join = (...parts) => Uint8Array.from(Buffer.concat(parts));
const text = (value) => keccak_256(new TextEncoder().encode(value));
const word = (value) => bytes(BigInt(value).toString(16).padStart(64, '0'));
const ENCODE = { string: text, uint32: word, uint64: word, address: word, bytes32: bytes };

const domain = keccak_256(
  join(text('EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)'), text(NETWORK), text('1'), word(CHAIN), word(0)),
);
/** `fields` is [type, name, value], in the order of the EIP-712 struct. */
const typedDigest = (primary, fields) => {
  const type = `${primary}(${fields.map(([t, n]) => `${t} ${n}`).join(',')})`;
  const struct = keccak_256(join(text(type), ...fields.map(([t, , v]) => ENCODE[t](v))));
  return keccak_256(join(Uint8Array.of(0x19, 0x01), domain, struct));
};
const sign = (hash, key) => {
  const { r, s, recovery } = secp256k1.sign(hash, bytes(key), { lowS: true });
  return { r: hex(word(r)), s: hex(word(s)), v: 27 + recovery };
};

const newKey = () => hex(secp256k1.utils.randomPrivateKey());
export const addressOf = (key) => hex(keccak_256(secp256k1.getPublicKey(bytes(key), false).slice(1)).slice(-20));

const KEYS = new URL('../../output/txflow-testnet-key.json', import.meta.url);
if (!existsSync(KEYS)) writeFileSync(KEYS, JSON.stringify({ account: newKey(), agent: newKey() }), { flag: 'wx' });
export const keys = JSON.parse(readFileSync(KEYS, 'utf8'));
export const user = addressOf(keys.account);

export async function post(path, body) {
  const started = performance.now();
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-version': '2026-08-16' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const raw = await res.text();
  let json = raw;
  try {
    json = JSON.parse(raw);
  } catch {
    // Kept as text: some gateway answers are not JSON.
  }
  return { status: res.status, ms: Math.round(performance.now() - started), json };
}
export const info = async (type, body = {}) => {
  const { json } = await post('/info', { type, ...body });
  return json.success ? json.data : { failed: json };
};

let last = 0;
export const nonce = () => (last = Math.max(Date.now(), last + 1));

/** Signed by the agent key: the action without its type, the nonce, no vault. */
export const agentSigned = (action, { key = keys.agent, at = nonce() } = {}) => {
  const { type: _type, ...body } = action;
  const connectionId = hex(keccak_256(join(msgpack(body), uint64(at), Uint8Array.of(0))));
  const digest = typedDigest('Agent', [
    ['string', 'txflowNetwork', NETWORK],
    ['uint32', 'chainId', CHAIN],
    ['uint32', 'apiVersion', 1],
    ['bytes32', 'connectionId', connectionId],
  ]);
  return { action, signature: sign(digest, key), nonce: at, vaultAddress: null, signatureChainId: null, confirm: 'executed' };
};

/** Signed by the account key: the fields are the message. */
export const accountSigned = (type, primary, fields, { key = keys.account, at = nonce(), extra = {} } = {}) => {
  const all = [['string', 'txflowNetwork', NETWORK], ...fields, ['uint64', 'nonce', at]];
  const action = { type, chainId: CHAIN, apiVersion: 1, ...Object.fromEntries(all.map(([, n, v]) => [n, v])), ...extra };
  return { action, signature: sign(typedDigest(primary, all), key), nonce: at, vaultAddress: null, signatureChainId: null, confirm: 'executed' };
};
export const NETWORK_FIELDS = [
  ['uint32', 'chainId', CHAIN],
  ['uint32', 'apiVersion', 1],
];

export const BTC = 1;
export const tick = (x) => (Math.round(x * 10) / 10).toFixed(1);
export const id = (name) => `dg-${name}-${Date.now()}`;
export const midOf = async (coin) => {
  const { levels } = await info('l2Book', { coin: String(coin) });
  return (Number(levels[0][0].px) + Number(levels[1][0].px)) / 2;
};

/** Sends and reads while keeping every request and answer, for the adapter's fixtures. */
export function recorder(name) {
  const recorded = [];
  const short = (value) => JSON.stringify(value).slice(0, 420);
  return {
    recorded,
    async send(label, request) {
      const r = await post('/exchange', request);
      recorded.push({ label, request, ...r });
      console.log(`${label} [${r.status}, ${r.ms} ms] ${short(r.json)}`);
      return r.json;
    },
    async read(label, type, body = {}) {
      const data = await info(type, { user, ...body });
      recorded.push({ label, read: { type, ...body }, data });
      console.log(`  ${label}: ${short(data)}`);
      return data;
    },
    /** Polls a read until `found` says yes: how long it takes decides how the app looks for a lost order. */
    async until(label, type, body, found, limitMs = 5_000) {
      const started = Date.now();
      while (Date.now() - started < limitMs) {
        const data = await info(type, { user, ...body });
        const hit = found(data);
        if (hit) {
          recorded.push({ label, read: { type, ...body }, data, afterMs: Date.now() - started });
          console.log(`  ${label}: found after ${Date.now() - started} ms ${short(hit)}`);
          return hit;
        }
        await sleep(400);
      }
      recorded.push({ label, read: { type, ...body }, notFoundInMs: limitMs });
      console.log(`  ${label}: NOT FOUND in ${limitMs} ms`);
      return null;
    },
    save() {
      const file = new URL(`../../output/txflow-testnet-${name}.json`, import.meta.url);
      writeFileSync(file, `${JSON.stringify({ user, at: new Date().toISOString(), recorded }, null, 2)}\n`);
      console.log(`saved ${recorded.length} steps`);
    },
  };
}
