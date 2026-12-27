/**
 * Public accounts used by the fixtures: the exchange's own market maker, which it names in its API; and
 * the address of the well-known test phrase ("abandon … about"), which has nothing. Never a user's wallet.
 */
export const TRADING_ACCOUNT = 'd4f54d5b7d1900044ae28e878bc6f1ffb1bb6767ea71322bc03d2f1dd7768044';
export const NO_ACCOUNT = 'cc8a4bc64d897bddc5fbc2f670f7a8ba0b386779106cf1223c6fc5d7cd6fc115';
/** Made up: they stand for two public accounts whose orders and positions were recorded without a name. */
export const TRADER = 'a1'.repeat(32);
export const ISOLATED_TRADER = 'b2'.repeat(32);
