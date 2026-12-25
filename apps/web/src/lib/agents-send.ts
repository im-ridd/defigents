import type {
  AgentOperationStatus,
  ManagedWalletView,
  PortfolioResponse,
  WalletSummary,
  WithdrawalAddressView,
  WithdrawalFamily,
} from '@defigents/api-contract';

/** A coin or token a managed wallet can send (Agents 2): what its last scan found on one network. */
export interface SendableAsset {
  family: WithdrawalFamily;
  chain: string;
  chainName: string;
  asset: string;
  symbol: string;
  decimals: number;
  /** Held at the last scan, as a decimal: the quote reads the chain again. */
  amount: string;
  /** The token's contract (or mint); null for the network's own coin. */
  contract: string | null;
  logoUrl: string | null;
  /** Price of one coin, and what the amount held was worth; null without a price. */
  priceUsd: string | null;
  valueUsd: string | null;
}

/** Where a managed wallet may send: a usable address of the book, or another managed wallet. */
export interface Destination {
  address: string;
  label: string;
  kind: 'book' | 'wallet';
}

const FAMILY_OF: Readonly<Record<string, WithdrawalFamily>> = { eip155: 'eip155', solana: 'solana' };

function familyOf(chain: string): WithdrawalFamily | undefined {
  return FAMILY_OF[chain.split(':')[0] ?? ''];
}

/** The contract or mint of a token's asset id (`…/erc20:0x…`, `…/token:mint`); null for a native coin. */
function contractOf(assetId: string): string | null {
  const [namespace, reference] = (assetId.split('/')[1] ?? '').split(':');
  return namespace === 'slip44' || reference === undefined ? null : reference;
}

const isPositive = (value: string): boolean => /[1-9]/u.test(value) && !value.startsWith('-');

/**
 * What a managed wallet holds on EVM networks and Solana, from the portfolio of Agents: its
 * networks' coins and the tokens with a price, never spam; highest value first (the order of the
 * portfolio).
 */
export function sendableAssets(
  portfolio: Pick<PortfolioResponse, 'assets' | 'byChain'>,
  readWallets: readonly WalletSummary[],
): SendableAsset[] {
  const ids = new Set(readWallets.map((w) => w.id));
  const names = new Map(portfolio.byChain.map((c) => [c.chainId, c.name]));
  return portfolio.assets.flatMap((holding) => {
    const family = familyOf(holding.chainId);
    const held = holding.wallets.find((w) => ids.has(w.walletId));
    const contract = contractOf(holding.assetId);
    // A token needs a price: the market knows it. Spam and airdropped junk have none.
    const official = !holding.spam && (contract === null || holding.priceUsd !== null);
    if (family === undefined || !official || holding.decimals === null || !held || !isPositive(held.amount)) {
      return [];
    }
    return [
      {
        family,
        chain: holding.chainId,
        chainName: names.get(holding.chainId) ?? holding.chainId,
        asset: holding.assetId,
        symbol: holding.symbol ?? 'Unknown token',
        decimals: holding.decimals,
        amount: held.amount,
        contract,
        logoUrl: holding.logoUrl,
        priceUsd: holding.priceUsd,
        valueUsd: held.valueUsd,
      },
    ];
  });
}

const sameAddress = (family: WithdrawalFamily, a: string, b: string): boolean =>
  family === 'eip155' ? a.toLowerCase() === b.toLowerCase() : a === b;

function addressOf(wallet: ManagedWalletView, family: WithdrawalFamily): string | null {
  return family === 'eip155' ? wallet.evmAddress : wallet.solanaAddress;
}

/**
 * The destinations the signer accepts for `from` on a network family: the other active managed
 * wallets first, then the usable addresses of the book. An address in both is listed once.
 */
export function allowedDestinations(
  from: ManagedWalletView,
  family: WithdrawalFamily,
  wallets: readonly ManagedWalletView[],
  book: readonly WithdrawalAddressView[],
): Destination[] {
  const own = addressOf(from, family);
  const list: Destination[] = [];
  const add = (address: string, label: string, kind: Destination['kind']): void => {
    if (own !== null && sameAddress(family, address, own)) return;
    if (list.some((d) => sameAddress(family, d.address, address))) return;
    list.push({ address, label, kind });
  };
  for (const wallet of wallets) {
    const address = addressOf(wallet, family);
    if (wallet.state === 'active' && address !== null) add(address, wallet.name, 'wallet');
  }
  for (const entry of book) if (entry.family === family && entry.active) add(entry.address, entry.label, 'book');
  return list;
}

/** The name of an address in the log: a managed wallet, an entry of the book, or nothing known. */
export function destinationLabel(
  address: string,
  wallets: readonly ManagedWalletView[],
  book: readonly WithdrawalAddressView[],
): string | undefined {
  const lower = address.toLowerCase();
  const wallet = wallets.find((w) => w.evmAddress?.toLowerCase() === lower || w.solanaAddress === address);
  if (wallet) return wallet.name;
  return book.find((e) => (e.family === 'eip155' ? e.address.toLowerCase() === lower : e.address === address))?.label;
}

/**
 * A typed amount in base units (ADR 0003: exact, never through a float), or null when it is not a
 * positive number with at most `decimals` decimals. Accepts "1,5" as "1.5".
 */
export function toBaseUnits(typed: string, decimals: number): string | null {
  const match = /^(\d*)(?:[.,](\d*))?$/u.exec(typed.trim());
  if (!match) return null;
  const whole = match[1] ?? '';
  const fraction = match[2] ?? '';
  if (whole === '' && fraction === '') return null;
  if (fraction.length > decimals) return null;
  const raw = BigInt(whole + fraction.padEnd(decimals, '0'));
  return raw > 0n ? raw.toString() : null;
}

/** Base units as an exact decimal, without trailing zeros. */
export function fromBaseUnits(raw: string, decimals: number): string {
  const digits = raw.padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals);
  let fraction = digits.slice(digits.length - decimals);
  while (fraction.endsWith('0')) fraction = fraction.slice(0, -1);
  return fraction === '' ? whole : `${whole}.${fraction}`;
}

/** The coins fees are paid in, on the networks Agents sends from. */
const NATIVE_SYMBOL: Readonly<Record<string, string>> = {
  'eip155:25': 'CRO',
  'eip155:56': 'BNB',
  'eip155:100': 'xDAI',
  'eip155:137': 'POL',
  'eip155:146': 'S',
  'eip155:999': 'HYPE',
  'eip155:43114': 'AVAX',
  'eip155:80094': 'BERA',
};

/** The coin a network's fees are paid in: ETH unless listed, SOL on Solana. */
export function feeCoin(chain: string): { symbol: string; decimals: number } {
  if (chain.startsWith('solana:')) return { symbol: 'SOL', decimals: 9 };
  return { symbol: NATIVE_SYMBOL[chain] ?? 'ETH', decimals: 18 };
}

export interface OperationStatusView {
  readonly label: string;
  readonly tone: 'neutral' | 'good' | 'warn' | 'bad';
  /** It cannot change any more. */
  readonly done: boolean;
}

const STATUS: Readonly<Record<AgentOperationStatus, OperationStatusView>> = {
  preparing: { label: 'Preparing', tone: 'neutral', done: false },
  sent: { label: 'Waiting for confirmation', tone: 'warn', done: false },
  confirmed: { label: 'Confirmed', tone: 'good', done: true },
  failed: { label: 'Failed', tone: 'bad', done: true },
  dropped: { label: 'Not sent', tone: 'bad', done: true },
};

/** How an operation's status is shown, and whether it can still change. */
export function operationStatus(status: AgentOperationStatus): OperationStatusView {
  return STATUS[status];
}
