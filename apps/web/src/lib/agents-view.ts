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

/** The logos named after their network, not after its id. */
const NAMED_CHAIN_LOGOS: ReadonlyMap<string, string> = new Map([
  ['bip122:000000000019d6689c085ae165831e93', 'bitcoin'],
  ['bip122:12a765e31ffd4059bada1e25190f6e98', 'litecoin'],
  ['bip122:1a91e3dace36e2be3bf030a65679fe82', 'dogecoin'],
  ['bip122:000000000000000000651ef99cb9fcbe', 'bitcoin-cash'],
  ['bip122:00000ffd590b1485b3caadc19b22e637', 'dash'],
  ['bip122:00040fe8ec8471911baa1db1266ea15d', 'zcash'],
  ['aptos:1', 'aptos'],
  ['cip34:1-764824073', 'cardano'],
  ['near:mainnet', 'near'],
  ['starknet:SN_MAIN', 'starknet'],
  ['xrpl:0', 'xrp'],
  ['stellar:pubnet', 'stellar'],
  ['sui:mainnet', 'sui'],
  ['ton:-239', 'ton'],
  ['tron:728126428', 'tron'],
]);

/** The EVM networks whose logos are ours to serve (`public/chains`). */
const CHAIN_LOGOS: ReadonlySet<string> = new Set([
  'eip155:1',
  'eip155:10',
  'eip155:25',
  'eip155:56',
  'eip155:100',
  'eip155:130',
  'eip155:137',
  'eip155:143',
  'eip155:146',
  'eip155:196',
  'eip155:288',
  'eip155:324',
  'eip155:360',
  'eip155:480',
  'eip155:747',
  'eip155:988',
  'eip155:999',
  'eip155:1088',
  'eip155:1672',
  'eip155:1868',
  'eip155:2020',
  'eip155:2741',
  'eip155:2818',
  'eip155:4217',
  'eip155:4326',
  'eip155:4663',
  'eip155:5000',
  'eip155:5031',
  'eip155:5042',
  'eip155:8453',
  'eip155:9745',
  'eip155:33139',
  'eip155:34443',
  'eip155:42018',
  'eip155:42161',
  'eip155:42220',
  'eip155:43114',
  'eip155:48900',
  'eip155:57073',
  'eip155:59144',
  'eip155:60808',
  'eip155:80094',
  'eip155:81457',
  'eip155:97477',
  'eip155:98866',
  'eip155:99901',
  'eip155:534352',
  'eip155:685689',
  'eip155:747474',
  'eip155:7777777',
]);

/** The path of a network's logo, or undefined when there is none: its initials show instead. */
export function chainLogo(chainId: string): string | undefined {
  if (chainId.startsWith('solana:')) return '/chains/solana.webp';
  const name = NAMED_CHAIN_LOGOS.get(chainId) ?? (CHAIN_LOGOS.has(chainId) ? chainId.replace(':', '-') : undefined);
  return name === undefined ? undefined : `/chains/${name}.webp`;
}

/** The initials of a network without a logo. */
export function chainInitials(name: string): string {
  const initials = name
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .trim()
    .slice(0, 2)
    .toUpperCase();
  return initials === '' ? '?' : initials;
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
