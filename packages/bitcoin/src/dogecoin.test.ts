import { describe, expect, it } from 'vitest';
import { BITCOIN_MAINNET } from './chain.ts';
import { LITECOIN_MAINNET } from './network.ts';
import { bip122ChainsOf, DOGECOIN_MAINNET, isValidBip122Wallet, isValidDogecoinAddress } from './dogecoin.ts';
import { BIP84_TEST_ZPUB, DOGE_RICH_ADDRESS, GENESIS_ADDRESS } from './test-wallets.ts';

describe('Dogecoin addresses', () => {
  it('accepts mainnet addresses with a valid checksum only', () => {
    expect(isValidDogecoinAddress(DOGE_RICH_ADDRESS)).toBe(true);
    // One character changed: the checksum fails.
    expect(isValidDogecoinAddress(`${DOGE_RICH_ADDRESS.slice(0, -1)}M`)).toBe(false);
    expect(isValidDogecoinAddress(GENESIS_ADDRESS)).toBe(false);
  });

  it('tells the chain of a bip122 wallet from its address', () => {
    expect(bip122ChainsOf(DOGE_RICH_ADDRESS)).toEqual([DOGECOIN_MAINNET]);
    expect(bip122ChainsOf(GENESIS_ADDRESS)).toEqual([BITCOIN_MAINNET]);
    expect(bip122ChainsOf('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq')).toEqual([BITCOIN_MAINNET]);
    // A key with a Bitcoin prefix may be a Litecoin account too: both are looked at.
    expect(bip122ChainsOf(BIP84_TEST_ZPUB)).toEqual([BITCOIN_MAINNET, LITECOIN_MAINNET]);
  });

  it('accepts Bitcoin wallets and Dogecoin addresses in the bip122 family', () => {
    expect(isValidBip122Wallet(DOGE_RICH_ADDRESS)).toBe(true);
    expect(isValidBip122Wallet(GENESIS_ADDRESS)).toBe(true);
    expect(isValidBip122Wallet(BIP84_TEST_ZPUB)).toBe(true);
    expect(isValidBip122Wallet('Dnotanaddress')).toBe(false);
  });
});
