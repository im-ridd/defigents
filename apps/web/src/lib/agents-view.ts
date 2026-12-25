import type { ManagedWalletView, PortfolioResponse } from '@defigents/api-contract';

/** The page of one managed wallet: its balances, profit, activity and sends. */
export function agentHref(walletId: string): string {
  return `/agents/wallet?${new URLSearchParams({ id: walletId }).toString()}`;
}

/** FNV-1a over the text: the same wallet always gets the same colours, on every device. */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (const char of text) {
    value ^= char.codePointAt(0) ?? 0;
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value;
}

/** Two colours of a wallet's avatar and card, drawn from its address (or id before it has one). */
export function avatarColors(seed: string): readonly [string, string] {
  const value = hash(seed.toLowerCase());
  const first = value % 360;
  // The second hue 60–150° away: a gradient, never two shades of the same colour.
  const second = (first + 60 + ((value >>> 9) % 90)) % 360;
  return [`hsl(${String(first)} 80% 60%)`, `hsl(${String(second)} 75% 45%)`];
}

/** What a wallet's colours are drawn from: its EVM address, else Solana, else its id. */
export function avatarSeed(wallet: Pick<ManagedWalletView, 'id' | 'evmAddress' | 'solanaAddress'>): string {
  return wallet.evmAddress ?? wallet.solanaAddress ?? wallet.id;
}

/** Short mark and colour of the networks Agents sends on; others get their initials in grey. */
const CHAIN_MARKS: Readonly<Record<string, { mark: string; color: string }>> = {
  'eip155:1': { mark: 'Ξ', color: '#627eea' },
  'eip155:10': { mark: 'OP', color: '#ff0420' },
  'eip155:56': { mark: 'BN', color: '#f0b90b' },
  'eip155:100': { mark: 'GN', color: '#04795b' },
  'eip155:137': { mark: 'PO', color: '#8247e5' },
  'eip155:146': { mark: 'S', color: '#1c4ed8' },
  'eip155:8453': { mark: 'B', color: '#0052ff' },
  'eip155:42161': { mark: 'AR', color: '#28a0f0' },
  'eip155:43114': { mark: 'AV', color: '#e84142' },
  'eip155:59144': { mark: 'LI', color: '#61dfff' },
  'eip155:534352': { mark: 'SC', color: '#eeb96f' },
  'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp': { mark: 'SO', color: '#9945ff' },
};

/** The mark of a network on its chip: known ones in their colour, the rest by their name's initials. */
export function chainMark(chainId: string, name: string): { mark: string; color: string } {
  const known = CHAIN_MARKS[chainId];
  if (known) return known;
  const initials = name
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .trim()
    .slice(0, 2)
    .toUpperCase();
  return { mark: initials === '' ? '?' : initials, color: '#52525b' };
}

/** The networks a wallet holds something on, the largest first (the order of the portfolio). */
export function heldNetworks(portfolio: Pick<PortfolioResponse, 'byChain'>): PortfolioResponse['byChain'] {
  return portfolio.byChain.filter((c) => /[1-9]/u.test(c.valueUsd));
}

/** An exact decimal as a digit string and its count of decimals. */
function scaled(value: string): { digits: bigint; places: number } {
  const negative = value.startsWith('-');
  const [whole = '0', fraction = ''] = (negative ? value.slice(1) : value).split('.');
  const digits = BigInt(whole + fraction);
  return { digits: negative ? -digits : digits, places: fraction.length };
}

/**
 * The product of two exact decimals, exact (ADR 0003: never through a float), cut to `places`
 * decimals towards zero: an amount times its price, for the dollar value next to a typed amount.
 */
export function multiplyDecimals(a: string, b: string, places = 2): string {
  const x = scaled(a);
  const y = scaled(b);
  const product = x.digits * y.digits;
  const extra = x.places + y.places - places;
  const cut = extra >= 0 ? product / 10n ** BigInt(extra) : product * 10n ** BigInt(-extra);
  const negative = cut < 0n;
  const text = (negative ? -cut : cut).toString().padStart(places + 1, '0');
  const whole = text.slice(0, text.length - places);
  const fraction = text.slice(text.length - places);
  const sign = negative && /[1-9]/u.test(text) ? '-' : '';
  return places === 0 ? `${sign}${whole}` : `${sign}${whole}.${fraction}`;
}

/** The difference of two exact decimals, exact, with the decimals of the longer one. */
export function subtractDecimals(a: string, b: string): string {
  const x = scaled(a);
  const y = scaled(b);
  const places = Math.max(x.places, y.places);
  const difference = x.digits * 10n ** BigInt(places - x.places) - y.digits * 10n ** BigInt(places - y.places);
  const text = (difference < 0n ? -difference : difference).toString().padStart(places + 1, '0');
  const sign = difference < 0n ? '-' : '';
  const whole = text.slice(0, text.length - places);
  return places === 0 ? `${sign}${whole}` : `${sign}${whole}.${text.slice(text.length - places)}`;
}

/** The ways to put funds in a managed wallet: one address per network family it has. */
export interface ReceiveAddress {
  family: 'eip155' | 'solana';
  label: string;
  address: string;
  /** Where that address works. */
  networks: string;
}

export function receiveAddresses(wallet: Pick<ManagedWalletView, 'evmAddress' | 'solanaAddress'>): ReceiveAddress[] {
  const list: ReceiveAddress[] = [];
  if (wallet.evmAddress) {
    list.push({
      family: 'eip155',
      label: 'EVM',
      address: wallet.evmAddress,
      networks: 'Ethereum, Arbitrum, Base, Optimism, Polygon, BNB Chain and every other EVM network',
    });
  }
  if (wallet.solanaAddress) {
    list.push({ family: 'solana', label: 'Solana', address: wallet.solanaAddress, networks: 'Solana only' });
  }
  return list;
}

/** What a wallet's card shows besides its value: where it holds something and the day's change. */
export interface WalletGlance {
  /** Networks with some value, the largest first. */
  chains: { chainId: string; name: string }[];
  /** The change of the last 24 hours from price moves, in USD (display only); null without prices. */
  changeUsd: number | null;
}

/**
 * The glance of the read wallets `walletIds` (one managed wallet) in the portfolio of Agents. Each
 * asset's change is split by the share of its value they hold. Display only: the figures are
 * rounded floats, the exact ones are on the wallet's page.
 */
export function walletGlance(
  portfolio: Pick<PortfolioResponse, 'assets' | 'byChain'>,
  walletIds: ReadonlySet<string>,
): WalletGlance {
  const names = new Map(portfolio.byChain.map((c) => [c.chainId, c.name]));
  const perChain = new Map<string, number>();
  let change: number | null = null;
  for (const asset of portfolio.assets) {
    const held = asset.wallets
      .filter((w) => walletIds.has(w.walletId))
      .reduce((sum, w) => sum + Number(w.valueUsd ?? '0'), 0);
    if (held <= 0) continue;
    perChain.set(asset.chainId, (perChain.get(asset.chainId) ?? 0) + held);
    const total = Number(asset.valueUsd ?? '0');
    if (asset.change24hUsd !== null && total > 0) change = (change ?? 0) + (Number(asset.change24hUsd) * held) / total;
  }
  const chains = [...perChain.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([chainId]) => ({ chainId, name: names.get(chainId) ?? chainId }));
  return { chains, changeUsd: change };
}
