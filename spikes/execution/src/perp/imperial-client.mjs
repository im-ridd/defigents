// Imperial (Solana mainnet), read-only helpers. Nothing here sends an order or a transaction:
// `api` refuses every path that could place one.
import { createHash } from 'node:crypto';

export const API = 'https://api.imperial.trade/api/v1';
export const RPC = 'https://api.mainnet-beta.solana.com';
export const PASSTHROUGH = 'pASsDHVUtgG5uomQ29SVMv1sQxon4Gi6g5bJV7KKqZ8';
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
export const SYSTEM = '11111111111111111111111111111111';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function b58(bytes) {
  let n = BigInt('0x0' + Buffer.from(bytes).toString('hex'));
  let out = '';
  for (; n > 0n; n /= 58n) out = ALPHABET[Number(n % 58n)] + out;
  for (const b of bytes) { if (b !== 0) break; out = '1' + out; }
  return out;
}
export function unb58(text) {
  let n = 0n;
  for (const c of text) n = n * 58n + BigInt(ALPHABET.indexOf(c));
  const hex = n.toString(16);
  const body = n === 0n ? Buffer.alloc(0) : Buffer.from(hex.padStart(hex.length + (hex.length % 2), '0'), 'hex');
  const zeros = text.match(/^1*/)[0].length;
  return Buffer.concat([Buffer.alloc(zeros), body]);
}

const P = 2n ** 255n - 19n;
const pow = (b, e) => { let r = 1n; b %= P; for (; e > 0n; e >>= 1n) { if (e & 1n) r = (r * b) % P; b = (b * b) % P; } return r; };
const D = ((P - 121665n) * pow(121666n, P - 2n)) % P;
function onCurve(bytes) {
  const le = Buffer.from(bytes).reverse(); le[0] &= 0x7f;
  const y = BigInt('0x' + le.toString('hex'));
  if (y >= P) return false;
  const u = (y * y - 1n + P) % P, v = (D * y * y + 1n) % P;
  const x2 = (u * pow(v, P - 2n)) % P;
  return x2 === 0n || pow(x2, (P - 1n) / 2n) === 1n;
}
/** Program derived address and its bump. */
export function pda(seeds, program) {
  for (let bump = 255; bump >= 0; bump--) {
    const h = createHash('sha256');
    for (const s of seeds) h.update(s);
    const out = h.update(Buffer.from([bump])).update(unb58(program)).update('ProgramDerivedAddress').digest();
    if (!onCurve(out)) return { address: b58(out), bump };
  }
  throw new Error('no address');
}

const READ_ONLY_POSTS = new Set(['/deposit/build-tx', '/signer-delegate/build-tx', '/mobile/connect', '/mobile/exchange', '/mobile/revoke', '/mobile/revoke-all', '/mobile/orders/preflight']);
export async function api(path, { body, token, method } = {}) {
  if (body !== undefined && !READ_ONLY_POSTS.has(path)) throw new Error(`not a read: ${path}`);
  const response = await fetch(API + path, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let json; try { json = JSON.parse(text); } catch { json = text.slice(0, 300); }
  return { status: response.status, json };
}
export async function rpc(method, params) {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(30_000) });
    if (r.status === 429) { await new Promise((d) => setTimeout(d, 3000 * (i + 1))); continue; }
    const j = await r.json(); if (j.error) throw new Error(JSON.stringify(j.error).slice(0, 400)); return j.result;
  }
  throw new Error('rpc busy');
}

export const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
export const userAccount = (wallet) => pda([Buffer.from('user'), unb58(wallet)], PASSTHROUGH).address;
export const profileAccount = (wallet, index = 0) => pda([Buffer.from('profile'), unb58(wallet), Buffer.from([index])], PASSTHROUGH).address;
export const orderAccount = (profile, number) => pda([Buffer.from('order'), unb58(profile), u64(number)], PASSTHROUGH).address;
export const usdcAccount = (owner) => pda([unb58(owner), unb58(TOKEN), unb58(USDC)], ATA).address;
/** The user account: the number of the next resting order, and the key that may sign in (null: none). */
export function readUser(data) {
  const delegate = data.subarray(80, 112);
  return { wallet: b58(data.subarray(0, 32)), nextOrder: data.readBigUInt64LE(40), delegate: delegate.every((b) => b === 0) ? null : b58(delegate) };
}

/** A legacy transaction in plain parts. */
export function readTransaction(raw) {
  let o = 0;
  const num = () => { let v = 0, s = 0, b; do { b = raw[o++]; v |= (b & 127) << s; s += 7; } while (b & 128); return v; };
  o = num() * 64 + o;
  const signers = raw[o]; o += 3;
  const keys = []; for (let n = num(); n > 0; n--) { keys.push(b58(raw.subarray(o, o + 32))); o += 32; }
  o += 32;
  const calls = [];
  for (let n = num(); n > 0; n--) {
    const program = keys[raw[o++]]; const accounts = []; for (let m = num(); m > 0; m--) accounts.push(keys[raw[o++]]);
    const l = num(); calls.push({ program, accounts, data: raw.subarray(o, o + l).toString('hex') }); o += l;
  }
  return { signers: keys.slice(0, signers), calls, complete: o === raw.length };
}
/** An unsigned legacy transaction with one call, paid by `payer`. Accounts: [address, signer, writable]. */
export function oneCall(payer, program, accounts, data) {
  const rank = ([, signer, writable]) => (signer ? 0 : 2) + (writable ? 0 : 1);
  const all = [[payer, true, true], ...accounts.filter(([a]) => a !== payer), [program, false, false]].sort((a, b) => rank(a) - rank(b));
  const at = (address) => all.findIndex(([a]) => a === address);
  const count = (r) => all.filter((a) => rank(a) === r).length;
  return Buffer.concat([
    Buffer.from([1]), Buffer.alloc(64), Buffer.from([count(0) + count(1), count(1), count(3), all.length]),
    ...all.map(([a]) => unb58(a)), Buffer.alloc(32),
    Buffer.from([1, at(program), accounts.length, ...accounts.map(([a]) => at(a)), data.length]), data,
  ]);
}
export async function simulate(raw, addresses = []) {
  const r = await rpc('simulateTransaction', [raw.toString('base64'), { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, accounts: { encoding: 'base64', addresses } }]);
  return { error: r.value.err, logs: (r.value.logs ?? []).filter((l) => l.includes('log:')).map((l) => l.slice(13)), accounts: (r.value.accounts ?? []).map((a) => a && Buffer.from(a.data[0], 'base64')) };
}
