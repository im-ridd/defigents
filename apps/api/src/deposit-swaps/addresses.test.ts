import { DEPOSIT_SWAP_COINS, SWAP_OWN_COINS, type AssetId } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { canReceive } from './addresses.ts';

const { btc, ltc, eth, usdcArbitrum, sol, usdcSolana, usdtTron, xmr } = DEPOSIT_SWAP_COINS;
// Well-known public addresses.
const BITCOIN = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa';
const LITECOIN = 'LVg2kJoFNg45Nbpy53h7Fe1wKyeXVRhMH9';
const EVM = '0x52908400098527886E0F7030069857D2E4169EE7';
const SOLANA = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1';
const TRON = 'TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G';

const DOGE = 'bip122:1a91e3dace36e2be3bf030a65679fe82/slip44:3' as AssetId;
const TON = 'ton:-239/slip44:607' as AssetId;
/** USDT on TON, whose contract is known by another spelling. */
const TON_USDT = 'ton:-239/jetton:0.b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe' as AssetId;
const BASE_USDC = 'eip155:8453/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' as AssetId;
const SUI_CONTRACT = '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7';
const SUI_USDC = `sui:mainnet/token:${SUI_CONTRACT}%3A%3Ausdc%3A%3AUSDC` as AssetId;
const COINS = [
  ...Object.values(DEPOSIT_SWAP_COINS),
  ...[SUI_USDC, DOGE, TON, TON_USDT, BASE_USDC].map((asset) => ({ asset })),
];
const takes = (asset: AssetId, address: string): boolean => canReceive(asset, address, COINS);

describe('which address can receive a coin', () => {
  it.each([
    [btc, BITCOIN],
    [ltc, LITECOIN],
    [eth, EVM],
    [usdcArbitrum, EVM],
    [sol, SOLANA],
    [usdcSolana, SOLANA],
    [usdtTron, TRON],
  ])('takes an address of its own network: $symbol on $network', (coin, address) => {
    expect(takes(coin.asset, address)).toBe(true);
  });

  it('refuses the address of another network, however similar', () => {
    expect(takes(btc.asset, LITECOIN)).toBe(false);
    expect(takes(ltc.asset, BITCOIN)).toBe(false);
    expect(takes(sol.asset, TRON)).toBe(false);
    expect(takes(usdtTron.asset, EVM)).toBe(false);
    expect(takes(eth.asset, SOLANA)).toBe(false);
  });

  it('refuses a typo, and a coin whose network it cannot check', () => {
    expect(takes(btc.asset, BITCOIN.replace('fNa', 'fNb'))).toBe(false);
    expect(takes(eth.asset, EVM.slice(0, -1))).toBe(false);
    expect(takes(xmr.asset, EVM)).toBe(false);
  });

  it('refuses an EVM address whose capitals do not add up, the empty one and a token contract', () => {
    const mixed = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
    expect(takes(eth.asset, mixed)).toBe(true);
    expect(takes(eth.asset, mixed.toLowerCase())).toBe(true);
    expect(takes(eth.asset, mixed.replace('BeA', 'BEA'))).toBe(false);
    expect(takes(eth.asset, mixed.replace('6053', '6054'))).toBe(false);
    expect(takes(eth.asset, `0x${'0'.repeat(40)}`)).toBe(false);
    expect(takes(usdcArbitrum.asset, '0xaf88d065e77c8cC2239327C5EDb3A432268e5831')).toBe(false);
    expect(takes(usdcSolana.asset, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')).toBe(false);
    expect(takes(usdtTron.asset, 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t')).toBe(false);
  });

  it('knows the networks of the longer list', () => {
    expect(takes(BASE_USDC, EVM)).toBe(true);
    expect(takes(BASE_USDC, SOLANA)).toBe(false);
    const doge = 'DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L';
    expect(takes(DOGE, doge)).toBe(true);
    expect(takes(DOGE, BITCOIN)).toBe(false);
    expect(takes(btc.asset, doge)).toBe(false);
  });

  it('takes a TON address as wallets show it, and no contract of a token there', () => {
    const wallet = 'EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N';
    expect(takes(TON, wallet)).toBe(true);
    expect(takes(TON_USDT, wallet)).toBe(true);
    expect(takes(TON, wallet.replace('2N', '2M'))).toBe(false);
    // For the test network only.
    expect(takes(TON, 'kQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqKYH')).toBe(false);
    expect(takes(TON, 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs')).toBe(false);
    expect(takes(TON, EVM)).toBe(false);
  });

  // Examples of the specifications, and nobody's addresses.
  const CARDANO = 'addr1vx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzers66hrl8';
  const CARDANO_STAKING =
    'addr1qx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3n0d3vllmyqwsx5wktcd8cc3sq835lu7drv2xwl2wywfgse35a3x';
  const MOVE = `0x${'7d'.repeat(32)}`;
  /** The example of starknet.js. */
  const STARKNET = '0x02Fd23d9182193775423497fc0c472E156C57C69E4089A1967fb288A2d84e914';

  it.each([
    ['Cardano', SWAP_OWN_COINS.ada, [CARDANO, CARDANO_STAKING]],
    ['Sui', SWAP_OWN_COINS.sui, [MOVE]],
    ['Aptos', SWAP_OWN_COINS.apt, [MOVE]],
    ['Bitcoin Cash', SWAP_OWN_COINS.bch, ['bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a']],
    ['Dash', SWAP_OWN_COINS.dash, ['XagqqFetxiDb9wbartKDrXgnqLah6SqX2S']],
    ['Zcash', SWAP_OWN_COINS.zec, ['t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs']],
    ['NEAR', SWAP_OWN_COINS.near, ['alice.near', 'my-wallet_1.app.tg', '7d'.repeat(32)]],
    ['Starknet', SWAP_OWN_COINS.strk, [STARKNET, STARKNET.toLowerCase()]],
    ['XRP', SWAP_OWN_COINS.xrp, ['rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh', 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe']],
    ['Stellar', SWAP_OWN_COINS.xlm, ['GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7']],
  ])('knows the addresses of %s, and refuses all the others', (_name, asset, own) => {
    for (const address of own) expect(takes(asset, address), address).toBe(true);
    for (const address of [BITCOIN, LITECOIN, EVM, SOLANA, TRON]) expect(takes(asset, address), address).toBe(false);
  });

  it('refuses on Cardano a typo, a test address and one that only stakes', () => {
    expect(takes(SWAP_OWN_COINS.ada, CARDANO.replace('hrl8', 'hrl7'))).toBe(false);
    expect(takes(SWAP_OWN_COINS.ada, 'addr_test1vz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzerspjrlsz')).toBe(false);
    expect(takes(SWAP_OWN_COINS.ada, 'stake1uyehkck0lajq8gr28t9uxnuvgcqrc6070x3k9r8048z8y5gh6ffgw')).toBe(false);
  });

  it('refuses on Sui and Aptos a short address, one of the network and the contract of a coin', () => {
    for (const asset of [SWAP_OWN_COINS.sui, SWAP_OWN_COINS.apt]) {
      expect(takes(asset, MOVE.slice(0, -1))).toBe(false);
      expect(takes(asset, `0x${'2'.padStart(64, '0')}`)).toBe(false);
      expect(takes(asset, SUI_CONTRACT)).toBe(false);
    }
  });

  it('refuses on NEAR what is not a name or an account', () => {
    const bad = ['near', 'alice', 'Alice.near', '-a.near', 'a..near', 'a__b.near', 'alice.near.', 'x.near.com'];
    for (const address of [...bad, EVM.toLowerCase(), MOVE, `${'a'.repeat(60)}.near`]) {
      expect(takes(SWAP_OWN_COINS.near, address), address).toBe(false);
    }
  });

  it('refuses on Starknet a typo, a short address, zero, and an account of Sui', () => {
    const typo = STARKNET.replace('0x02F', '0x02f');
    const bad = [
      typo,
      STARKNET.toLowerCase().replace('0x0', '0x'),
      `0x${'0'.repeat(64)}`,
      `0x${'1'.padStart(64, '0')}`,
    ];
    for (const address of [...bad, MOVE, `0x${EVM.slice(2).padStart(64, '0')}`]) {
      expect(takes(SWAP_OWN_COINS.strk, address), address).toBe(false);
    }
  });

  it('refuses for XRP a typo, an account of nobody and one with a tag inside', () => {
    const bad = ['rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTi', 'rrrrrrrrrrrrrrrrrrrrBZbvji', 'rrrrrrrrrrrrrrrrrrrrrhoLvTp'];
    for (const address of [...bad, 'X7AcgcsBL6XDcUb289X4mJ8djcdyKaB5hJDWMArnXr61cqZ']) {
      expect(takes(SWAP_OWN_COINS.xrp, address), address).toBe(false);
    }
  });

  it('refuses on Stellar a typo, and an account with a memo inside', () => {
    const bad = [
      'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN6',
      'MA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJUAAAAAAAAAAAACJUQ',
    ];
    for (const address of bad) expect(takes(SWAP_OWN_COINS.xlm, address), address).toBe(false);
  });
});
