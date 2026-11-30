/**
 * Public data used by the recorded fixtures, never the user's wallets (fase-1 rules):
 * - the genesis block address (publicly known, still receiving dust);
 * - the account key of the official BIP84 test vector (mnemonic "abandon ... about"), whose
 *   addresses are public and have been used by many people for tests.
 */
export const GENESIS_ADDRESS = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa';
export const BIP84_TEST_ZPUB =
  'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs';
