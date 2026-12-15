// The Python SDK's signing tests (tests/signing_test.py), replayed with sign.mjs.
import { actionHash, addressOf, l1Digest, sign, toHex, userSignedDigest } from './sign.mjs';

const KEY = '0x0123456789012345678901234567890123456789012345678901234567890123';
const order = (t, c) => ({
  type: 'order',
  orders: [{ a: 1, b: true, p: '100', s: '100', r: false, t, ...(c ? { c } : {}) }],
  grouping: 'na',
});

const L1 = [
  ['dummy', { type: 'dummy', num: 100000000000 }, null, ['0x53749d5b30552aeb2fca34b530185976545bb22d0b3ce6f62e31be961a59298', 27], ['0x542af61ef1f429707e3c76c5293c80d01f74ef853e34b76efffcb57e574f9510', 28]],
  ['order', order({ limit: { tif: 'Gtc' } }), null, ['0xd65369825a9df5d80099e513cce430311d7d26ddf477f5b3a33d2806b100d78e', 28], ['0x82b2ba28e76b3d761093aaded1b1cdad4960b3af30212b343fb2e6cdfa4e3d54', 27]],
  ['order with cloid', order({ limit: { tif: 'Gtc' } }, '0x00000000000000000000000000000001'), null, ['0x41ae18e8239a56cacbc5dad94d45d0b747e5da11ad564077fcac71277a946e3', 27], ['0xeba0664bed2676fc4e5a743bf89e5c7501aa6d870bdb9446e122c9466c5cd16d', 28]],
  ['vault', { type: 'dummy', num: 100000000000 }, '0x1719884eb866cb12b2287399b15f7db5e7d775ea', ['0x3c548db75e479f8012acf3000ca3a6b05606bc2ec0c29c50c515066a326239', 28], ['0xe281d2fb5c6e25ca01601f878e4d69c965bb598b88fac58e475dd1f5e56c362b', 27]],
  ['tpsl trigger', order({ trigger: { isMarket: true, triggerPx: '103', tpsl: 'sl' } }), null, ['0x98343f2b5ae8e26bb2587daad3863bc70d8792b09af1841b6fdd530a2065a3f9', 27], ['0x971c554d917c44e0e1b6cc45d8f9404f32172a9d3b3566262347d0302896a2e4', 28]],
  ['createSubAccount', { type: 'createSubAccount', name: 'example' }, null, ['0x51096fe3239421d16b671e192f574ae24ae14329099b6db28e479b86cdd6caa7', 27], ['0xa699e3ed5c2b89628c746d3298b5dc1cca604694c2c855da8bb8250ec8014a5b', 28]],
  ['subAccountTransfer', { type: 'subAccountTransfer', subAccountUser: '0x1d9470d4b963f552e6f671a81619d395877bf409', isDeposit: true, usd: 10 }, null, ['0x43592d7c6c7d816ece2e206f174be61249d651944932b13343f4d13f306ae602', 28], ['0xe26574013395ad55ee2f4e0575310f003c5bb3351b5425482e2969fa51543927', 28]],
  ['scheduleCancel', { type: 'scheduleCancel' }, null, ['0x6cdfb286702f5917e76cd9b3b8bf678fcc49aec194c02a73e6d4f16891195df9', 27], ['0xc75bb195c3f6a4e06b7d395acc20bbb224f6d23ccff7c6a26d327304e6efaeed', 28]],
  ['scheduleCancel time', { type: 'scheduleCancel', time: 123456789 }, null, ['0x609cb20c737945d070716dcc696ba030e9976fcf5edad87afa7d877493109d55', 28], ['0x4e4f2dbd4107c69783e251b7e1057d9f2b9d11cee213441ccfa2be63516dc5bc', 27]],
];

let failed = 0;
const same = (a, b) => BigInt(a) === BigInt(b);
const check = (label, ok) => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
};

// The phantom agent of a real production order.
const prod = {
  type: 'order',
  orders: [{ a: 4, b: true, p: '1670.1', s: '0.0147', r: false, t: { limit: { tif: 'Ioc' } } }],
  grouping: 'na',
};
check('production connectionId', toHex(actionHash(prod, null, 1677777606040, null)) === '0x0fcbeda5ae3c4950a548021552a4fea2226858c4453571bf3f24ba017eac2908');

for (const [name, action, vault, main, test] of L1) {
  for (const [mainnet, [r, v]] of [[true, main], [false, test]]) {
    const sig = sign(l1Digest(action, { vaultAddress: vault, nonce: 0, mainnet }), KEY);
    check(`${name} ${mainnet ? 'mainnet' : 'testnet'}`, same(sig.r, r) && sig.v === v);
  }
}

const transfer = { destination: '0x5e9ee1089755c3435139848e47e6635505d5a13a', amount: '1', time: 1687816341423 };
const userSigned = [
  ['usdSend', '0x637b37dd731507cdd24f46532ca8ba6eec616952c56218baeff04144e4a77073', 27],
  ['withdraw3', '0x8363524c799e90ce9bc41022f7c39b4e9bdba786e5f9c72b20e43e1462c37cf9', 28],
];
for (const [type, r, v] of userSigned) {
  const action = { type, signatureChainId: '0x66eee', hyperliquidChain: 'Testnet', ...transfer };
  const sig = sign(userSignedDigest(action), KEY);
  check(`${type} testnet`, same(sig.r, r) && sig.v === v);
}

console.log(`address of the test key: ${addressOf(KEY)}`);
console.log(failed === 0 ? 'all vectors match' : `${failed} vectors differ`);
process.exitCode = failed === 0 ? 0 : 1;
