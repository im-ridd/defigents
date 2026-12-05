/**
 * Public data used by the recorded fixtures, never the user's wallets (fase-1 rules):
 * - the genesis block address (publicly known, still receiving dust);
 * - the account key of the official BIP84 test vector (mnemonic "abandon ... about"), whose
 *   addresses are public and have been used by many people for tests.
 */
export const GENESIS_ADDRESS = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa';
export const BIP84_TEST_ZPUB =
  'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs';
/**
 * Dogecoin: the largest public address on the rich lists (an exchange's cold wallet, read
 * 2026-12-03), still receiving often. Public data only.
 */
export const DOGE_RICH_ADDRESS = 'DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L';
/**
 * Litecoin: the payout address of a large public mining pool (coinbase of the tip block, read
 * 2026-12-05), receiving every few minutes. Public data only.
 */
export const LTC_POOL_ADDRESS = 'LfdYLbP9F9CpmCX6atZnHZb8KkS8T6x4DK';
