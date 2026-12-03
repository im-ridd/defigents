import { assetId, chainId, type AssetId, type ChainId } from '../ids/caip.ts';
import type { DecimalString } from '../decimal.ts';

/**
 * Centralised exchanges, read-only (Fase 8a, ADR 0027): each exchange is a "chain" of the `cex`
 * namespace (`cex:htx`), its coins are tokens named by the exchange's symbol (`cex:htx/token:BTC`),
 * an exchange account is a wallet `cex` whose address is `<exchange>-<account id>`.
 */
export const EXCHANGES = ['htx', 'binance', 'bybit', 'okx'] as const;
export type ExchangeId = (typeof EXCHANGES)[number];

export const CEX_NAMESPACE = 'cex';

export function isExchangeId(value: string): value is ExchangeId {
  return (EXCHANGES as readonly string[]).includes(value);
}

export function cexChainId(exchange: ExchangeId): ChainId {
  return chainId(CEX_NAMESPACE, exchange);
}

/** A coin held on an exchange, by the exchange's own symbol (upper case). */
export function cexAssetId(exchange: ExchangeId, symbol: string): AssetId {
  return assetId(cexChainId(exchange), 'token', symbol.toUpperCase());
}

/** The wallet address of an exchange account: `htx-<id without dashes>`. */
export function cexWalletAddress(exchange: ExchangeId, accountId: string): string {
  return `${exchange}-${accountId.replaceAll('-', '').toLowerCase()}`;
}

/** The exchange of a `cex` wallet address, or undefined. */
export function exchangeOfAddress(address: string): ExchangeId | undefined {
  const prefix = address.split('-')[0] ?? '';
  return isExchangeId(prefix) ? prefix : undefined;
}

export interface ExchangeCredentials {
  readonly apiKey: string;
  readonly secret: string;
  /** OKX only. */
  readonly passphrase?: string | undefined;
}

/** What an API key may do, as the exchange says. */
export interface ExchangePermissions {
  readonly read: boolean;
  readonly trade: boolean;
  readonly withdraw: boolean;
}

/** Where coins sit on the exchange: free to trade, or in an earning product. */
export type ExchangePlace = 'spot' | 'earn';

export interface ExchangeHolding {
  /** The exchange's symbol, upper case (`BTC`, `USDT`). */
  readonly symbol: string;
  /** Exact decimal amount as the exchange gives it (never a float). */
  readonly amount: DecimalString;
  readonly place: ExchangePlace;
}

/** Read-only access to one exchange with the user's API key (one adapter per exchange). */
export interface ExchangeReader {
  readonly exchange: ExchangeId;
  permissions(credentials: ExchangeCredentials): Promise<ExchangePermissions>;
  /** Every non-zero holding of the account, per symbol and place. */
  holdings(credentials: ExchangeCredentials): Promise<ExchangeHolding[]>;
}
