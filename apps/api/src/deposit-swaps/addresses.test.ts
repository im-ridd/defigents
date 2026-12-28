import { DEPOSIT_SWAP_COINS } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { canReceive } from './addresses.ts';

const { btc, ltc, eth, usdcArbitrum, sol, usdcSolana, usdtTron, xmr } = DEPOSIT_SWAP_COINS;
// Well-known public addresses.
const BITCOIN = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa';
const LITECOIN = 'LVg2kJoFNg45Nbpy53h7Fe1wKyeXVRhMH9';
const EVM = '0x52908400098527886E0F7030069857D2E4169EE7';
const SOLANA = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1';
const TRON = 'TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G';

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
    expect(canReceive(coin.asset, address)).toBe(true);
  });

  it('refuses the address of another network, however similar', () => {
    expect(canReceive(btc.asset, LITECOIN)).toBe(false);
    expect(canReceive(ltc.asset, BITCOIN)).toBe(false);
    expect(canReceive(sol.asset, TRON)).toBe(false);
    expect(canReceive(usdtTron.asset, EVM)).toBe(false);
    expect(canReceive(eth.asset, SOLANA)).toBe(false);
  });

  it('refuses a typo, and a coin whose network it cannot check', () => {
    expect(canReceive(btc.asset, BITCOIN.replace('fNa', 'fNb'))).toBe(false);
    expect(canReceive(eth.asset, EVM.slice(0, -1))).toBe(false);
    expect(canReceive(xmr.asset, EVM)).toBe(false);
  });

  it('refuses an EVM address whose capitals do not add up, the empty one and a token contract', () => {
    const mixed = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
    expect(canReceive(eth.asset, mixed)).toBe(true);
    expect(canReceive(eth.asset, mixed.toLowerCase())).toBe(true);
    expect(canReceive(eth.asset, mixed.replace('BeA', 'BEA'))).toBe(false);
    expect(canReceive(eth.asset, mixed.replace('6053', '6054'))).toBe(false);
    expect(canReceive(eth.asset, `0x${'0'.repeat(40)}`)).toBe(false);
    expect(canReceive(usdcArbitrum.asset, '0xaf88d065e77c8cC2239327C5EDb3A432268e5831')).toBe(false);
    expect(canReceive(usdcSolana.asset, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')).toBe(false);
    expect(canReceive(usdtTron.asset, 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t')).toBe(false);
  });
});
