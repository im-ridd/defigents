const dateTime = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' });

export function formatDateTime(iso: string | null): string {
  return iso === null ? '—' : dateTime.format(new Date(iso));
}

const BROWSERS: [RegExp, string][] = [
  [/Edg\//, 'Edge'],
  [/OPR\//, 'Opera'],
  [/Firefox\//, 'Firefox'],
  [/Chrome\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];
const SYSTEMS: [RegExp, string][] = [
  [/Windows/, 'Windows'],
  [/Android/, 'Android'],
  [/iPhone|iPad/, 'iOS'],
  [/Mac OS X/, 'macOS'],
  [/Linux/, 'Linux'],
];

/** Short, human description of a User-Agent ("Chrome on Windows"). */
export function describeDevice(userAgent: string | null): string {
  if (!userAgent) return 'Unknown device';
  const browser = BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1] ?? 'Browser';
  const system = SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1];
  return system ? `${browser} on ${system}` : browser;
}

const EVENT_LABELS: Readonly<Record<string, string>> = {
  'account.created': 'Account created',
  'login.passkey': 'Signed in with passkey',
  'login.recovery': 'Signed in with recovery code',
  reauth: 'Identity confirmed',
  'passkey.added': 'Passkey added',
  'passkey.removed': 'Passkey removed',
  'recovery_codes.regenerated': 'New recovery codes',
  'session.revoked': 'Session ended',
  logout: 'Signed out',
  'workspace.created': 'Workspace created',
  'wallet.added': 'Wallet added',
  'wallet.updated': 'Wallet updated',
  'wallet.removed': 'Wallet removed',
  'invite.created': 'Invite created',
  'device_link.created': 'Device link created',
  'login.device-link': 'Signed in on a new device',
  'invite.revoked': 'Invite revoked',
  'signup.opened': 'Sign-up opened to everyone',
  'signup.closed': 'Sign-up closed',
};

export function eventLabel(type: string): string {
  return EVENT_LABELS[type] ?? type;
}

export function sessionMethodLabel(method: string): string {
  switch (method) {
    case 'passkey':
      return 'passkey';
    case 'recovery':
      return 'recovery code';
    case 'setup':
      return 'first sign-in';
    case 'device-link':
      return 'device link';
    default:
      return method;
  }
}

/** What values are shown in: dollars, or euros and bitcoin at their rate (display only). */
export type Currency = 'usd' | 'eur' | 'btc';

/** How much room the figure has: in full, short on chart axes, or small amounts kept readable. */
export type MoneyStyle = 'full' | 'compact' | 'fine';

type NumberOptions = Omit<Intl.NumberFormatOptions, 'notation'> & { notation?: 'compact' };

const fiat = (currency: 'USD' | 'EUR'): Record<MoneyStyle, NumberOptions> => ({
  full: { style: 'currency', currency },
  compact: { style: 'currency', currency, notation: 'compact', maximumFractionDigits: 1 },
  fine: { style: 'currency', currency, maximumSignificantDigits: 3 },
});
const MONEY_OPTIONS: Readonly<Record<Currency, Record<MoneyStyle, NumberOptions>>> = {
  usd: fiat('USD'),
  eur: fiat('EUR'),
  btc: {
    full: { minimumFractionDigits: 2, maximumSignificantDigits: 6 },
    compact: { maximumSignificantDigits: 3 },
    fine: { maximumSignificantDigits: 3 },
  },
};

/** What is written before the number, and how the number is: Intl has no sign for bitcoin. */
export interface MoneyFormat {
  readonly prefix: string;
  readonly options: NumberOptions;
}

/** How an amount already in `currency` is written: `formatMoney` in two parts, for a figure whose digits move. */
export function moneyFormat(currency: Currency, amount: number, style: MoneyStyle = 'full'): MoneyFormat {
  // Below one unit, cents would hide the change of a cheap coin.
  const written = style === 'fine' && currency !== 'btc' && Math.abs(amount) >= 1 ? 'full' : style;
  return { prefix: currency === 'btc' ? '₿' : '', options: MONEY_OPTIONS[currency][written] };
}

/** One formatter per way of writing: building an `Intl.NumberFormat` is slow, long lists call this a lot. */
const formatters = new Map<NumberOptions, Intl.NumberFormat>();

function formatterOf(options: NumberOptions): Intl.NumberFormat {
  let formatter = formatters.get(options);
  if (!formatter) {
    formatter = new Intl.NumberFormat('en-US', options);
    formatters.set(options, formatter);
  }
  return formatter;
}

/**
 * An amount already in `currency`. Display only: values travel as exact decimal strings (ADR 0003)
 * and become numbers here, at the very last step, for Intl formatting. Never do arithmetic on the
 * result.
 */
export function formatMoney(currency: Currency, amount: number, style: MoneyStyle = 'full'): string {
  const { prefix, options } = moneyFormat(currency, amount, style);
  return `${prefix}${formatterOf(options).format(amount)}`;
}

export function formatUsd(value: string | null, compact = false): string {
  if (value === null) return '—';
  return formatMoney('usd', Number(value), compact ? 'compact' : 'full');
}

/** A result in dollars with its sign: "+$3.20", "−$1.77", "$0.00". */
export function signedUsd(value: number): string {
  let sign = '';
  if (value > 0) sign = '+';
  else if (value < 0) sign = '−';
  return `${sign}${formatUsd(String(Math.abs(value)))}`;
}

/** A dollar amount that may be tiny (the change of a $0.07 price): cents above a dollar, 3 digits below. */
export function formatUsdFine(value: string): string {
  return formatMoney('usd', Number(value), 'fine');
}

const percent = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

/** A percentage given in percent ("12.17" → "12.17%"). */
export function formatPercent(value: string): string {
  return `${percent.format(Number(value))}%`;
}

const amountFormat = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 6 });
const priceFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumSignificantDigits: 6 });

/** A market price, at most 6 significant digits, no cents added ("$95,000", "$3,412.5", "$0.42135"). */
export function formatPrice(value: string): string {
  return priceFormat.format(Number(value));
}

/** Token quantity, at most 6 significant digits ("0.0012345", "1,234.57"). */
export function formatAmount(value: string): string {
  return amountFormat.format(Number(value));
}

const day = new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'short' });
const dayTime = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

export function formatDay(iso: string, withTime = false): string {
  return (withTime ? dayTime : day).format(new Date(iso));
}

const time = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit' });

/** Time of day ("02:00 PM"), for charts of a single day. */
export function formatTime(iso: string): string {
  return time.format(new Date(iso));
}

const fullDate = new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
const monthYear = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' });

/** Day with the year ("Apr 1, 2026"). */
export function formatDate(iso: string): string {
  return fullDate.format(new Date(iso));
}

/** A moment of a chart: day and year ("Dec 4, 2026"), with the time when the points are hours. */
export function formatMoment(iso: string, withTime: boolean): string {
  return (withTime ? dateTime : fullDate).format(new Date(iso));
}

/** Month and year ("Apr 2026"), for axes spanning years. */
export function formatMonth(iso: string): string {
  return monthYear.format(new Date(iso));
}

const FAMILY_LABELS: Readonly<Record<string, string>> = {
  eip155: 'EVM',
  solana: 'Solana',
  steem: 'Steem',
  hive: 'Hive',
  bip122: 'Bitcoin',
  tron: 'Tron',
  ton: 'TON',
  cosmos: 'Cosmos',
  kaspa: 'Kaspa',
  manual: 'Manual',
  cex: 'Exchange',
};

/**
 * Bitcoin, Litecoin and Dogecoin share the bip122 family (ADR 0023, 0029): Dogecoin's addresses
 * start with D, A or 9; Litecoin's with L, M or ltc1, its account keys with Ltub or Mtub.
 */
const DOGECOIN_ADDRESS = /^[DA9]/;
const LITECOIN_ADDRESS = /^(L|M|ltc1)/;

/** Exchange accounts' wallets are `<exchange>-<id>` (Fase 8a). */
const EXCHANGE_NAMES: Readonly<Record<string, string>> = { htx: 'HTX', binance: 'Binance', bybit: 'Bybit', okx: 'OKX' };

/** Cosmos chains by the prefix of their addresses (ADR 0024). */
const COSMOS_PREFIXES: Readonly<Record<string, string>> = {
  cosmos: 'Cosmos Hub',
  thor: 'THORChain',
  cro: 'Cronos POS',
};

/** The network family of a wallet, told apart by the address where the family holds several. */
export function familyLabel(family: string, address?: string): string {
  if (address === undefined) return FAMILY_LABELS[family] ?? family;
  if (family === 'bip122' && DOGECOIN_ADDRESS.test(address)) return 'Dogecoin';
  if (family === 'bip122' && LITECOIN_ADDRESS.test(address)) return 'Litecoin';
  if (family === 'cosmos') return COSMOS_PREFIXES[address.split('1')[0] ?? ''] ?? 'Cosmos';
  if (family === 'cex') return EXCHANGE_NAMES[address.split('-')[0] ?? ''] ?? 'Exchange';
  return FAMILY_LABELS[family] ?? family;
}

/** "1 wallet", "3 wallets". */
export const plural = (count: number, noun: string): string => `${String(count)} ${noun}${count === 1 ? '' : 's'}`;

/** "0x1234…cdef": enough to recognise an address without showing it whole. */
export function shortAddress(address: string): string {
  return address.length <= 16 ? address : `${address.slice(0, 8)}…${address.slice(-6)}`;
}

/** How long ago, roughly: "just now", "12 min ago", "3 h ago", "2 d ago"; "—" without a date. */
export function formatAgo(iso: string | null, now: number = Date.now()): string {
  if (iso === null) return '—';
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${String(minutes)} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${String(hours)} h ago`;
  return `${String(Math.round(hours / 24))} d ago`;
}
