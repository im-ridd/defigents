/**
 * Public addresses used by fixtures and tests. An HLP strategy account: part of Hyperliquid's own
 * community vault, it trades all day, so it always has positions and fills. Never a user's wallet.
 */
export const HLP_STRATEGY = '0x010461c14e146ac35fe42271bdc1134ee31c703a';

/**
 * An account of the public leaderboard (it is in that fixture too) that deposited through the bridge
 * on 2026-02-10, and the day its ledger is read from.
 */
export const DEPOSITOR = '0x85ecf584f25db6f146718b86d493e33c5af72052';
export const DEPOSITS_SINCE = new Date('2026-02-10T00:00:00Z');

/**
 * A testnet withdrawal nobody signed: the signature parts are made up, so the venue refuses it
 * ("Unable to recover signer"). Recorded once to have the venue's own refusal in the fixtures.
 */
export const UNSIGNED_WITHDRAWAL = {
  account: HLP_STRATEGY,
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

/**
 * The throwaway account of the execution spike (Agents 3-2, run on the mainnet 2026-12-16): its key
 * stays outside the repository and the account was emptied after the run. Never a user's wallet.
 */
export const SPIKE_ACCOUNT = '0x6edfb6dd1d1069336bbf6304f51d6f3d8aec6bb5';
/** The spike's trading key (an approved API wallet of `SPIKE_ACCOUNT`, one day only): it signed the orders. */
export const SPIKE_AGENT = '0x18d61628b93ac914213cbaed87eddf87e93d5537';
