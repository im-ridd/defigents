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
  'eip155:25': 'https://explorer.cronos.org/tx/',
  'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp': 'https://solscan.io/tx/',
  'hive:beeab0de000000000000000000000000': 'https://hivehub.dev/tx/',
  'bip122:000000000019d6689c085ae165831e93': 'https://mempool.space/tx/',
  'bip122:1a91e3dace36e2be3bf030a65679fe82': 'https://blockchair.com/dogecoin/transaction/',
  'bip122:12a765e31ffd4059bada1e25190f6e98': 'https://litecoinspace.org/tx/',
  'cosmos:cosmoshub-4': 'https://www.mintscan.io/cosmos/tx/',
  'cosmos:crypto-org-chain-mainnet-1': 'https://www.mintscan.io/crypto-org/tx/',
  'kaspa:mainnet': 'https://explorer.kaspa.org/txs/',
  'tron:728126428': 'https://tronscan.org/#/transaction/',
  'ton:-239': 'https://tonviewer.com/transaction/',
};

/** Explorers that open blocks: Steem's of choice (SteemWorld), and Hive's for virtual operations. */
const BLOCK_URL: Readonly<Record<string, string>> = {
  'steem:00000000000000000000000000000000': 'https://steemworld.org/block/',
  'hive:beeab0de000000000000000000000000': 'https://hivehub.dev/b/',
};

/** Steem is always opened by block: the block holds the transaction. */
const BLOCK_ONLY: ReadonlySet<string> = new Set(['steem:00000000000000000000000000000000']);

export function explorerTxUrl(chainId: string, hash: string, block: string): string | undefined {
  // Virtual entries (savings withdrawals, balance changes found by the check) have no transaction, only a block.
  const virtual = hash.startsWith('virtual-');
  const blockBase = BLOCK_URL[chainId] ?? evmBlockUrl(chainId);
  if (blockBase !== undefined && (virtual || BLOCK_ONLY.has(chainId))) return `${blockBase}${block}`;
  const base = TX_URL[chainId];
  return base === undefined || virtual ? undefined : `${base}${hash}`;
}

/** Where an EVM explorer lists what a wallet received: its tokens, or the network's own coin paid by a contract. */
export function explorerArrivalsUrl(chainId: string, address: string, native: boolean): string | undefined {
  const base = TX_URL[chainId];
  if (!chainId.startsWith('eip155:') || base?.endsWith('/tx/') !== true) return undefined;
  return `${base.slice(0, -3)}address/${address}#${native ? 'internaltx' : 'tokentxns'}`;
}

/** EVM explorers open blocks at `/block/` next to `/tx/`. */
function evmBlockUrl(chainId: string): string | undefined {
  const base = TX_URL[chainId];
  return chainId.startsWith('eip155:') && base?.endsWith('/tx/') === true ? `${base.slice(0, -3)}block/` : undefined;
}
