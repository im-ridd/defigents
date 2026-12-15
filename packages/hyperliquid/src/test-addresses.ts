/**
 * Public addresses used by fixtures and tests. An HLP strategy account: part of Hyperliquid's own
 * community vault, it trades all day, so it always has positions and fills. Never a user's wallet.
 */
export const HLP_STRATEGY = '0x010461c14e146ac35fe42271bdc1134ee31c703a';

/**
 * A testnet withdrawal nobody signed: the signature parts are made up, so the venue refuses it
 * ("Unable to recover signer"). Recorded once to have the venue's own refusal in the fixtures.
 */
export const UNSIGNED_WITHDRAWAL = {
  action: {
    type: 'withdraw3',
    signatureChainId: '0x66eee',
    hyperliquidChain: 'Testnet',
    destination: HLP_STRATEGY,
    amount: '1',
    time: 1_797_336_000_000,
  },
  nonce: 1_797_336_000_000,
  signature: { r: `0x${'1'.repeat(64)}`, s: `0x${'2'.repeat(64)}`, v: 27 },
  expiresAfter: null,
};
