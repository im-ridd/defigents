import { describe, expect, it } from 'vitest';
import { looksLikeSpam } from './spam.ts';

describe('looksLikeSpam', () => {
  it.each([
    { symbol: 'Claim $ENS rewards at https://enstoken.io', name: '$ enstoken.io' },
    { symbol: 'TRUMP | t.me/s/USAclaim | *Claim within 7 days', name: '✅$TRUMP AIRDROP' },
    { symbol: 'DeBank Badge - Redeem: t.ly/debank', name: 'DeBank Badge: t.ly/debank' },
    { symbol: 'MetaMoon', name: 'MetaMoon.io' },
    { symbol: 'GIFT', name: 'Visit www.example.org' },
    { symbol: '🎁', name: 'Free' },
    { symbol: 'app.uniswap.cab', name: 'UNI' },
    { symbol: 'sandbox.claims', name: 'Sandbox.claims' },
    { symbol: 'wRDNT', name: '# RADIANTCAPITAL.US' },
    { symbol: 'xdai.worldcoin.pm', name: 'worldcoin.pm' },
    { symbol: 'LZ', name: 'lzero.lat' },
    // Address-poisoning lookalikes seen live (2026-11-30).
    { symbol: 'EꓔH.', name: null },
    { symbol: 'U⁯S⁯DΤ', name: null },
    { symbol: 'ሀ‌‍S‌‍Ꭰ‍Τ', name: null },
    { symbol: 'USḌ₮0', name: null },
    { symbol: 'EṬH', name: null },
    { symbol: 'ÚSDС', name: null },
    { symbol: 'ꓴꓢꓓ⊤', name: null },
  ])('flags $symbol', (token) => {
    expect(looksLikeSpam(token)).toBe(true);
  });

  it.each([
    { symbol: 'USDC', name: 'USD Coin' },
    { symbol: 'aArbUSDCn', name: 'Aave v3 USDC' },
    { symbol: 'WBTC', name: 'Arbitrum Bridged WBTC (Arbitrum One)' },
    { symbol: 'id', name: 'SPACE ID' },
    { symbol: 'ETH', name: null },
    { symbol: 'RDNT', name: 'Radiant Capital' },
    { symbol: 'CHIP', name: 'USD.AI' },
    { symbol: 'variableDebtArbWBTC', name: 'Aave Arbitrum Variable Debt WBTC' },
    { symbol: '中国制造', name: '中国制造' },
    // The real Tether on Arbitrum and other plain or non-Latin tickers.
    { symbol: 'USD₮0', name: 'USD₮0' },
    { symbol: 'POL', name: 'Pokémon Coin' },
    { symbol: 'СБЕР', name: null },
    {},
  ])('keeps $symbol', (token) => {
    expect(looksLikeSpam(token)).toBe(false);
  });
});
