const dateTime = new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'short' });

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

/** Short, human description of a User-Agent ("Chrome su Windows"). */
export function describeDevice(userAgent: string | null): string {
  if (!userAgent) return 'Dispositivo sconosciuto';
  const browser = BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1] ?? 'Browser';
  const system = SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1];
  return system ? `${browser} su ${system}` : browser;
}

const EVENT_LABELS: Readonly<Record<string, string>> = {
  'account.created': 'Account creato',
  'login.passkey': 'Accesso con passkey',
  'login.recovery': 'Accesso con codice di recupero',
  reauth: 'Identità confermata',
  'passkey.added': 'Passkey aggiunta',
  'passkey.removed': 'Passkey rimossa',
  'recovery_codes.regenerated': 'Nuovi codici di recupero',
  'session.revoked': 'Sessione terminata',
  logout: 'Uscita',
  'workspace.created': 'Workspace creato',
  'wallet.added': 'Wallet aggiunto',
  'wallet.updated': 'Wallet modificato',
  'wallet.removed': 'Wallet rimosso',
};

export function eventLabel(type: string): string {
  return EVENT_LABELS[type] ?? type;
}

export function sessionMethodLabel(method: string): string {
  switch (method) {
    case 'passkey':
      return 'passkey';
    case 'recovery':
      return 'codice di recupero';
    case 'setup':
      return 'primo accesso';
    default:
      return method;
  }
}

/**
 * Display only: values travel as exact decimal strings (ADR 0003) and become numbers here, at the
 * very last step, for Intl formatting. Never do arithmetic on the result.
 */
const usd = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'USD' });
const usdCompact = new Intl.NumberFormat('it-IT', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 1,
});

export function formatUsd(value: string | null, compact = false): string {
  if (value === null) return '—';
  return (compact ? usdCompact : usd).format(Number(value));
}

const amountFormat = new Intl.NumberFormat('it-IT', { maximumSignificantDigits: 6 });

/** Token quantity, at most 6 significant digits ("0,0012345", "1.234,57"). */
export function formatAmount(value: string): string {
  return amountFormat.format(Number(value));
}

const day = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
const dayTime = new Intl.DateTimeFormat('it-IT', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

export function formatDay(iso: string, withTime = false): string {
  return (withTime ? dayTime : day).format(new Date(iso));
}

const FAMILY_LABELS: Readonly<Record<string, string>> = {
  eip155: 'EVM',
  solana: 'Solana',
  steem: 'Steem',
  hive: 'Hive',
  bip122: 'Bitcoin',
  tron: 'Tron',
  ton: 'TON',
};

export function familyLabel(family: string): string {
  return FAMILY_LABELS[family] ?? family;
}

/** "0x1234…cdef": enough to recognise an address without showing it whole. */
export function shortAddress(address: string): string {
  return address.length <= 16 ? address : `${address.slice(0, 8)}…${address.slice(-6)}`;
}
