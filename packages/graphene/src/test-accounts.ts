/** Public, well-known accounts used by the recorded fixtures. Never the user's accounts (fase-1 rules). */
export const PUBLIC_ACCOUNTS = { steem: 'steemit', hive: 'hiveio' } as const;

/** An account name that exists on neither chain (used for the directory fixtures). */
export const MISSING_ACCOUNT = 'zz9-no-such-acct';

/** Public exchange accounts (many transfers) for the history fixtures; never the user's accounts. */
export const HISTORY_ACCOUNTS = { steem: 'huobi-pro', hive: 'blocktrades' } as const;
