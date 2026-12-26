// Agents 9: does TxFlow's signing fit what the signer already has? Rebuilds the two published test vectors
// (docs.txflow.com/api/signing) with the signer's own msgpack. Offline, with the docs' throwaway key.
// Run from the repository root: node spikes/execution/src/perp/txflow-vectors.mjs
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const signer = pathToFileURL(`${process.cwd()}/apps/signer/`);
const require = createRequire(new URL('package.json', signer));
const load = (name) => import(pathToFileURL(require.resolve(name)).href);
const { secp256k1 } = await load('@noble/curves/secp256k1');
const { keccak_256 } = await load('@noble/hashes/sha3');
const { msgpack, uint64 } = await import(new URL('src/venues/hyperliquid/msgpack.ts', signer).href);

const hex = (bytes) => `0x${Buffer.from(bytes).toString('hex')}`;
const bytes = (text) => Uint8Array.from(Buffer.from(text.replace(/^0x/u, ''), 'hex'));
const join = (...parts) => Uint8Array.from(Buffer.concat(parts));
const text = (value) => keccak_256(new TextEncoder().encode(value));
const word = (value) => bytes(BigInt(value).toString(16).padStart(64, '0'));

const NETWORK = 'TxFlow-Testnet';
const CHAIN = 2511;
const KEY = new Uint8Array(32).fill(0xab);
const domain = keccak_256(
  join(
    text('EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)'),
    text(NETWORK),
    text('1'),
    word(CHAIN),
    word(0),
  ),
);
const digest = (structHash) => keccak_256(join(Uint8Array.of(0x19, 0x01), domain, structHash));

const action = {
  grouping: 'na',
  orders: [{ a: 1, b: true, p: '50000.0', s: '0.01', r: false, t: { limit: { tif: 'Gtc' } } }],
};
const connectionId = keccak_256(join(msgpack(action), uint64(1_700_000_000_000), Uint8Array.of(0)));
const order = digest(
  keccak_256(
    join(
      text('Agent(string txflowNetwork,uint32 chainId,uint32 apiVersion,bytes32 connectionId)'),
      text(NETWORK),
      word(CHAIN),
      word(1),
      connectionId,
    ),
  ),
);
const approval = digest(
  keccak_256(
    join(
      text(
        'ApproveAgent(string txflowNetwork,uint32 chainId,uint32 apiVersion,address agentAddress,string agentName,uint64 nonce)',
      ),
      text(NETWORK),
      word(CHAIN),
      word(1),
      word(`0x${'02'.repeat(20)}`),
      text('my-trading-bot'),
      word(2000),
    ),
  ),
);

const signed = (hash) => {
  const { r, s, recovery } = secp256k1.sign(hash, KEY, { lowS: true });
  return { r: hex(word(r)), s: hex(word(s)), v: 27 + recovery };
};
const expect = (name, got, wanted) => {
  const same = got === wanted;
  if (!same) process.exitCode = 1;
  console.log(`${same ? 'same' : 'DIFFERENT'}  ${name}`);
};

expect('order connectionId', hex(connectionId), '0x6546d1c3acf430a28a0b2552c66e985f6543646660874734732ae9e9daf4d806');
expect('order digest', hex(order), '0xeae1ae63709636fb9567accd33bc5dd2717bfac4d97e9a853f91c7fb391e1cc6');
expect('order r', signed(order).r, '0x4064848dd881985c52dacdc00f7046f1010f7f370e34620d36fcf3b2d1ecb3e0');
expect('order s', signed(order).s, '0x25c45ad67b9506ac653fc3658f47aa8b6002bfa86a31ae619b334d71aa8b4f6f');
expect('order v', signed(order).v, 27);
expect('approveAgent digest', hex(approval), '0x1df22801b48ae1402ad36b244aa245fd6e842fa5fef2c40819b1e6c661cd2212');
expect('approveAgent r', signed(approval).r, '0x4431d4afb9fcd0dcd619afd55a7044cc26cb0ee1d436a1b06d836da217842ead');
expect('approveAgent s', signed(approval).s, '0x54a0755ee3d8c241235a1828a2be732d72e9c152b5de25fc7c169966de4210f7');
