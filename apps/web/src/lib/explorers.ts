/** Block explorers per chain, to open a transaction (display only). */
const TX_URL: Readonly<Record<string, string>> = {
  'eip155:1': 'https://etherscan.io/tx/',
  'eip155:42161': 'https://arbiscan.io/tx/',
  'eip155:8453': 'https://basescan.org/tx/',
  'eip155:10': 'https://optimistic.etherscan.io/tx/',
  'eip155:56': 'https://bscscan.com/tx/',
  'eip155:137': 'https://polygonscan.com/tx/',
  'eip155:43114': 'https://snowtrace.io/tx/',
  'eip155:59144': 'https://lineascan.build/tx/',
  'eip155:534352': 'https://scrollscan.com/tx/',
  'eip155:324': 'https://explorer.zksync.io/tx/',
  'eip155:146': 'https://sonicscan.org/tx/',
  'eip155:80094': 'https://berascan.com/tx/',
  'eip155:999': 'https://hyperevmscan.io/tx/',
  'eip155:130': 'https://uniscan.xyz/tx/',
  'eip155:81457': 'https://blastscan.io/tx/',
  'eip155:100': 'https://gnosisscan.io/tx/',
  'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp': 'https://solscan.io/tx/',
  'hive:beeab0de000000000000000000000000': 'https://hiveblocks.com/tx/',
};

/** Steem: SteemWorld opens blocks (the user's explorer of choice); the block holds the transaction. */
const BLOCK_URL: Readonly<Record<string, string>> = {
  'steem:00000000000000000000000000000000': 'https://steemworld.org/block/',
};

/** Steem/Hive daily totals (witness rewards, claimed rewards): many blocks, nothing single to open. */
const DAILY_TOTALS: Readonly<Record<string, string>> = {
  'witness-rewards-': 'Witness rewards (day)',
  'claimed-rewards-': 'Rewards claimed (day)',
};

/** The title of a daily total, or undefined for a single transaction. */
export function dailyTotalTitle(hash: string): string | undefined {
  return Object.entries(DAILY_TOTALS).find(([prefix]) => hash.startsWith(prefix))?.[1];
}

export function isDailyTotal(hash: string): boolean {
  return dailyTotalTitle(hash) !== undefined;
}

export function explorerTxUrl(chainId: string, hash: string, block: string): string | undefined {
  if (isDailyTotal(hash)) return undefined;
  const blockBase = BLOCK_URL[chainId];
  if (blockBase !== undefined) return `${blockBase}${block}`;
  const base = TX_URL[chainId];
  // Virtual operations of Steem/Hive (rewards, interest) have no transaction to open.
  return base === undefined || hash.startsWith('virtual-') ? undefined : `${base}${hash}`;
}
