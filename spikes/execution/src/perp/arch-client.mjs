// Shared by the Arch probes of Agents 9-5: signed messages (BIP-340), wallet signatures (BIP-322) and chain transactions,
// written from Arch's documentation and public SDK, with the signer's own noble. Run the probes from the repository root.
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(new URL('apps/signer/package.json', pathToFileURL(`${process.cwd()}/`)));
const load = (name) => import(pathToFileURL(require.resolve(name)).href);
const { schnorr, secp256k1 } = await load('@noble/curves/secp256k1');
const { sha256 } = await load('@noble/hashes/sha2');

export const API = 'https://perps.arch.network';
const EXPLORER = 'https://explorer.arch.network/api/v1';
export const RPC = { mainnet: 'https://rpc.mainnet.arch.network', testnet: 'https://rpc.testnet.arch.network' };
/** Read from the public SDK; the mainnet ones are also what `GET /v2/info` answers. */
export const MAINNET = { program: 'e1779558aed6d7b386f2eec68d985042a058c8cbd7660081ed98f34d2c00e266', exchange: '990e99f14585dd86e77370d39821a3eb66aaa9a296d8be75cfe873210c231be9' };
export const TESTNET = { program: 'ecf71b9295529af65c2b14f4820ab174c3812a49bbeda782f1ccecd5e2a13c9f', exchange: '07334d22b87d61cbf6800f2d44fcce8a4d490275ec6da8e8435f0d56f876beee' };
export const TOKEN_PROGRAM = '06ddf6e1b9ea84412c10b8df021c100fc8871907c309c33535de209c341763bf';
export const SYSTEM = '00'.repeat(32);

export const hex = (bytes) => Buffer.from(bytes).toString('hex');
export const bytes = (text) => Uint8Array.from(Buffer.from(text, 'hex'));
const join = (...parts) => Uint8Array.from(Buffer.concat(parts));
const ascii = (text) => new TextEncoder().encode(text);
const int = (size) => (value) => {
  const out = new Uint8Array(size);
  let rest = BigInt.asUintN(size * 8, BigInt(value));
  for (let i = 0; i < size; i += 1, rest >>= 8n) out[i] = Number(rest & 0xffn);
  return out;
};
const [u8, u16, u32, u64] = [int(1), int(2), int(4), int(8)];

// ---- Messages to the engine, signed by the trading key or the wallet key
const KINDS = { market: () => u8(0), limit: () => u8(2), trigger: (k) => join(u8(3), u64(k.trigger_price), u8(k.above)) };
const order = (o) =>
  join(bytes(o.account), u16(o.market), u8(o.side === 'sell'), u64(o.lots), KINDS[o.kind.type](o.kind), u64(o.limit_price), u8(o.reduce_only), u64(o.expires_at_ms), u64(o.nonce), u64(o.isolated_margin));
export const encode = {
  'arch-perps/order/v1': order,
  'arch-perps/order-with-exits/v1': (w) => join(order(w.order), u64(w.take_profit), u64(w.stop_loss)),
  'arch-perps/cancel/v1': (c) => join(bytes(c.account), u64(c.order_id)),
  'arch-perps/margin/v1': (m) => join(bytes(m.account), u16(m.market), u64(m.delta), u64(m.nonce)),
  'arch-perps/leverage/v1': (l) => join(bytes(l.account), u16(l.market), u32(l.leverage_x100), u64(l.nonce)),
  'arch-perps/auth/v1': (a) => join(bytes(a.account), u64(a.expires_at_ms)),
  'arch-perps/api-key-approve/v1': (a) => join(bytes(a.account), bytes(a.agent), u64(a.valid_until_ms), u64(a.expires_at_ms), u64(a.nonce)),
  'arch-perps/api-key-revoke/v1': (a) => join(bytes(a.account), bytes(a.agent), u64(a.expires_at_ms), u64(a.nonce)),
};
const tagged = (tag, ...parts) => sha256(join(sha256(ascii(tag)), sha256(ascii(tag)), ...parts));
export const digest = (exchange, tag, message) => tagged(tag, bytes(exchange), encode[tag](message));
export const publicKey = (secret) => hex(schnorr.getPublicKey(bytes(secret)));
export const newKey = () => hex(schnorr.utils.randomPrivateKey());
export const signed = (exchange, tag, message, secret, aux) => ({
  ...message,
  signer: publicKey(secret),
  signature: hex(schnorr.sign(digest(exchange, tag, message), bytes(secret), aux)),
});
export const verify = (signature, hash, key) => schnorr.verify(bytes(signature), hash, bytes(key));

// ---- BIP-322 "simple" for a key-path Taproot address: how a wallet signs text, chain transactions included
const N = secp256k1.CURVE.n;
const point = (key) => secp256k1.ProjectivePoint.fromHex(`02${key}`);
const tweakOf = (key) => BigInt(`0x${hex(tagged('TapTweak', bytes(key)))}`) % N;
const outputKey = (key) => hex(point(key).add(secp256k1.ProjectivePoint.BASE.multiply(tweakOf(key))).toRawBytes(true).slice(1));
const twice = (data) => sha256(sha256(data));
/** The digest the Taproot output key signs, for the default sighash (0) or SIGHASH_ALL (1). */
export function walletDigest(key, text, sighash = 0) {
  const script = join(u8(0x51), u8(32), bytes(outputKey(key)));
  const spk = join(u8(script.length), script);
  const input = join(u8(0), u8(32), tagged('BIP0322-signed-message', ascii(text)));
  const toSpend = twice(join(u32(0), u8(1), new Uint8Array(32), u32(0xffffffff), u8(input.length), input, u32(0), u8(1), u64(0), spk, u32(0)));
  const outputs = join(u64(0), u8(1), u8(0x6a));
  return tagged('TapSighash', u8(0), u8(sighash), u32(0), u32(0), sha256(join(toSpend, u32(0))), sha256(u64(0)), sha256(spk), sha256(u32(0)), sha256(outputs), u8(0), u32(0));
}
export function walletSign(secret, text) {
  const key = publicKey(secret);
  const d = BigInt(`0x${secret}`);
  const even = secp256k1.getPublicKey(bytes(secret), true)[0] === 2 ? d : N - d;
  const tweaked = ((even + tweakOf(key)) % N).toString(16).padStart(64, '0');
  return hex(schnorr.sign(walletDigest(key, text), bytes(tweaked)));
}
export const walletVerify = (key, text, signature) => [0, 1].some((s) => verify(signature, walletDigest(key, text, s), outputKey(key)));

// ---- Chain transactions
/** `calls` is [{ program, accounts: [[key, signs, writes]], data }]; the payer goes first, then the order of Arch's SDK. */
export function message(payer, calls, blockhash) {
  const metas = new Map([[payer, { signs: true, writes: true }]]);
  const meta = (key) => metas.get(key) ?? metas.set(key, { signs: false, writes: false }).get(key);
  for (const { program, accounts } of calls) {
    meta(program);
    for (const [key, signs, writes] of accounts) {
      const m = meta(key);
      m.signs ||= signs;
      m.writes ||= writes;
    }
  }
  const pick = (signs, writes) => [...metas].filter(([, m]) => m.signs === signs && m.writes === writes).map(([key]) => key);
  const [roSigners, roOthers] = [pick(true, false), pick(false, false)];
  const keys = [...pick(true, true), ...roSigners, ...pick(false, true), ...roOthers];
  return {
    header: { num_required_signatures: pick(true, true).length + roSigners.length, num_readonly_signed_accounts: roSigners.length, num_readonly_unsigned_accounts: roOthers.length },
    account_keys: keys,
    recent_blockhash: blockhash,
    instructions: calls.map((c) => ({ program_id_index: keys.indexOf(c.program), accounts: c.accounts.map(([k]) => keys.indexOf(k)), data: c.data })),
  };
}
/** What each signer signs as text: 64 hexadecimal characters. */
export function challenge(m) {
  const list = (items) => join(u32(items.length), ...items);
  const { num_required_signatures: a, num_readonly_signed_accounts: b, num_readonly_unsigned_accounts: c } = m.header;
  const calls = m.instructions.map((i) => join(u8(i.program_id_index), u32(i.accounts.length), Uint8Array.from(i.accounts), u32(i.data.length / 2), bytes(i.data)));
  const whole = join(u8(a), u8(b), u8(c), list(m.account_keys.map(bytes)), bytes(m.recent_blockhash), list(calls));
  return hex(sha256(ascii(hex(sha256(whole)))));
}
/** Arch takes the first bump, 255, even when the hash is a point of the curve: Solana would skip it. */
export const programAddress = (program, ...seeds) => hex(sha256(join(...seeds.map((s) => (typeof s === 'string' ? ascii(s) : s)), u8(255), bytes(program))));
export const perps = ({ program, exchange }) => {
  const at = (name, ...more) => programAddress(program, name, bytes(exchange), ...more.map(bytes));
  const accountOf = (owner) => at('account', owner);
  const call = (tag, accounts, ...data) => ({ program, accounts, data: hex(join(u8(tag), ...data)) });
  return {
    accountOf,
    create: (payer, owner) => call(2, [[payer, true, true], [exchange, false, false], [accountOf(owner), false, true], [SYSTEM, false, false]], bytes(owner)),
    deposit: (owner, source, amount) => call(4, [[owner, true, false], [exchange, false, true], [accountOf(owner), false, true], [at('vault'), false, true], [source, false, true], [TOKEN_PROGRAM, false, false]], u64(amount)),
    withdraw: (owner, operator, destination, amount, seq) =>
      call(5, [[owner, true, false], [operator, true, false], [exchange, false, true], [accountOf(owner), false, true], [at('vault'), false, true], [at('authority'), false, false], [destination, false, true], [TOKEN_PROGRAM, false, false]], u64(amount), u64(seq)),
    requestExit: (owner, amount) => call(6, [[owner, true, false], [exchange, false, false], [accountOf(owner), false, true]], u64(amount)),
    cancelExit: (owner) => call(7, [[owner, true, false], [exchange, false, false], [accountOf(owner), false, true]]),
  };
};

// ---- Reading
export async function request(url, body) {
  const started = performance.now();
  const init = body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  const raw = await res.text();
  let json = raw;
  try {
    json = JSON.parse(raw);
  } catch {
    // Kept as text: some refusals are not JSON.
  }
  return { status: res.status, ms: Math.round(performance.now() - started), json };
}
export const engine = (path, body) => request(`${API}/v2${path}`, body);
export async function explorer(path) {
  for (let tries = 0; ; tries += 1) {
    const { status, json } = await request(`${EXPLORER}${path}`);
    if (status === 200 || tries === 5) return json;
    await new Promise((r) => setTimeout(r, 1000 * (tries + 1)));
  }
}
export const rpc = async (network, method, params) => (await request(RPC[network], { jsonrpc: '2.0', id: 1, method, params })).json;
/** Runs `work` on every item, a few at a time: these are other people's servers. */
export async function pool(items, work, size = 6) {
  const out = [];
  const queue = [...items.entries()];
  await Promise.all(Array.from({ length: size }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) out[next[0]] = await work(next[1]);
  }));
  return out;
}
