import { secp256k1 } from '@noble/curves/secp256k1';
import { describe, expect, it } from 'vitest';
import { toHex } from '../../keys/bytes.ts';
import { msgpack, type Packable } from './msgpack.ts';
import { actionHash, l1Digest, signDigest, userSignedDigest, type HyperliquidNetwork } from './signing.ts';

/**
 * The signing vectors of Hyperliquid's Python SDK (`tests/signing_test.py`), already replayed in the
 * spike of 3-2. The SDK's public test key is built here rather than written out.
 */
const KEY = Uint8Array.from(Buffer.from(`${'0123456789'.repeat(6)}0123`, 'hex'));

const order = (t: Packable, c?: string): Packable => ({
  type: 'order',
  orders: [{ a: 1, b: true, p: '100', s: '100', r: false, t, ...(c ? { c } : {}) }],
  grouping: 'na',
});

type Vector = [name: string, action: Packable, mainnet: [r: string, v: number], testnet: [r: string, v: number]];

const L1: Vector[] = [
  [
    'dummy',
    { type: 'dummy', num: 100_000_000_000 },
    ['0x53749d5b30552aeb2fca34b530185976545bb22d0b3ce6f62e31be961a59298', 27],
    ['0x542af61ef1f429707e3c76c5293c80d01f74ef853e34b76efffcb57e574f9510', 28],
  ],
  [
    'order',
    order({ limit: { tif: 'Gtc' } }),
    ['0xd65369825a9df5d80099e513cce430311d7d26ddf477f5b3a33d2806b100d78e', 28],
    ['0x82b2ba28e76b3d761093aaded1b1cdad4960b3af30212b343fb2e6cdfa4e3d54', 27],
  ],
  [
    'order with cloid',
    order({ limit: { tif: 'Gtc' } }, '0x00000000000000000000000000000001'),
    ['0x41ae18e8239a56cacbc5dad94d45d0b747e5da11ad564077fcac71277a946e3', 27],
    ['0xeba0664bed2676fc4e5a743bf89e5c7501aa6d870bdb9446e122c9466c5cd16d', 28],
  ],
  [
    'trigger order',
    order({ trigger: { isMarket: true, triggerPx: '103', tpsl: 'sl' } }),
    ['0x98343f2b5ae8e26bb2587daad3863bc70d8792b09af1841b6fdd530a2065a3f9', 27],
    ['0x971c554d917c44e0e1b6cc45d8f9404f32172a9d3b3566262347d0302896a2e4', 28],
  ],
  [
    'scheduleCancel',
    { type: 'scheduleCancel' },
    ['0x6cdfb286702f5917e76cd9b3b8bf678fcc49aec194c02a73e6d4f16891195df9', 27],
    ['0xc75bb195c3f6a4e06b7d395acc20bbb224f6d23ccff7c6a26d327304e6efaeed', 28],
  ],
  [
    'scheduleCancel with a time',
    { type: 'scheduleCancel', time: 123_456_789 },
    ['0x609cb20c737945d070716dcc696ba030e9976fcf5edad87afa7d877493109d55', 28],
    ['0x4e4f2dbd4107c69783e251b7e1057d9f2b9d11cee213441ccfa2be63516dc5bc', 27],
  ],
];

const same = (a: string, b: string): boolean => BigInt(a) === BigInt(b);

describe('Hyperliquid signing', () => {
  it('hashes a real production order as the SDK does', () => {
    const action = {
      type: 'order',
      orders: [{ a: 4, b: true, p: '1670.1', s: '0.0147', r: false, t: { limit: { tif: 'Ioc' } } }],
      grouping: 'na',
    };
    expect(toHex(actionHash(action, 1_677_777_606_040, null))).toBe(
      '0fcbeda5ae3c4950a548021552a4fea2226858c4453571bf3f24ba017eac2908',
    );
  });

  for (const [name, action, mainnet, testnet] of L1) {
    for (const [network, [r, v]] of [
      ['mainnet', mainnet],
      ['testnet', testnet],
    ] as [HyperliquidNetwork, [string, number]][]) {
      it(`signs the L1 action "${name}" on ${network} like the SDK`, () => {
        const signature = signDigest(l1Digest(action, 0, null, network), KEY);
        expect(same(signature.r, r)).toBe(true);
        expect(signature.v).toBe(v);
      });
    }
  }

  it('signs user-signed transfers like the SDK', () => {
    const fields = {
      hyperliquidChain: 'Testnet',
      destination: '0x5e9ee1089755c3435139848e47e6635505d5a13a',
      amount: '1',
      time: 1_687_816_341_423n,
    };
    const send = signDigest(userSignedDigest('usdSend', 0x66eeen, fields), KEY);
    expect(same(send.r, '0x637b37dd731507cdd24f46532ca8ba6eec616952c56218baeff04144e4a77073')).toBe(true);
    expect(send.v).toBe(27);
    const withdraw = signDigest(userSignedDigest('withdraw3', 0x66eeen, fields), KEY);
    expect(same(withdraw.r, '0x8363524c799e90ce9bc41022f7c39b4e9bdba786e5f9c72b20e43e1462c37cf9')).toBe(true);
    expect(withdraw.v).toBe(28);
  });

  it('hashes a spot/perp transfer as EIP-712 does (digests from viem)', () => {
    const fields = { hyperliquidChain: 'Testnet', amount: '1', nonce: 1_687_816_341_423n };
    const toPerp = userSignedDigest('usdClassTransfer', 0x66eeen, { ...fields, toPerp: true });
    expect(toHex(toPerp)).toBe('5149dfa9ac9a951c7236ba72dd42984ff953a7c61ac8bd3c15cb5976aa33bf67');
    const toSpot = userSignedDigest('usdClassTransfer', 0x66eeen, { ...fields, toPerp: false });
    expect(toHex(toSpot)).toBe('8f66712dd03639196efdd793941e4a8f0c85b2f14f3cd3dd847aba86d9e37341');
    expect(() => userSignedDigest('usdClassTransfer', 0x66eeen, { ...fields, toPerp: 'true' })).toThrow(RangeError);
  });

  it('gives a signature from which the key address is recovered', () => {
    const digest = userSignedDigest('approveAgent', 0xa4b1n, {
      hyperliquidChain: 'Mainnet',
      agentAddress: '0x5e9ee1089755c3435139848e47e6635505d5a13a',
      agentName: 'defigents',
      nonce: 1n,
    });
    const { r, s, v } = signDigest(digest, KEY);
    const recovered = new secp256k1.Signature(BigInt(r), BigInt(s)).addRecoveryBit(v - 27).recoverPublicKey(digest);
    expect(toHex(recovered.toRawBytes(true))).toBe(toHex(secp256k1.getPublicKey(KEY, true)));
  });

  it('packs integers in their smallest form and keeps the key order', () => {
    expect(toHex(msgpack({ b: 1, a: 300 }))).toBe('82a16201a161cd012c');
    expect(toHex(msgpack([null, true, false, 2 ** 40]))).toBe('94c0c3c2cf0000010000000000');
    expect(() => msgpack(1.5)).toThrow(RangeError);
    expect(() => msgpack(-1)).toThrow(RangeError);
  });
});
