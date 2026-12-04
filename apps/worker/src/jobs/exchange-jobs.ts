import {
  amount,
  cexAssetId,
  cexChainId,
  parseUnits,
  type AssetInfo,
  type Balance,
  type ChainId,
  type ExchangeCredentials,
  type ExchangeHolding,
  type ExchangeId,
  type ExchangeReader,
  type Position,
} from '@defigents/core';
import type { RoutedBalanceReport } from '@defigents/providers';
import { failureReason, ProviderError, type Clock } from '@defigents/providers';
import { credentialsPlace, open } from '@defigents/secrets';
import { z } from 'zod';
import type { ExchangeCheck, ExchangeStore, StoredExchangeAccount } from '../exchange-store.ts';
import type { WalletRef } from '../store.ts';

const CredentialsSchema = z.object({
  apiKey: z.string().min(1),
  secret: z.string().min(1),
  passphrase: z.string().optional(),
});

/** Exchange amounts carry at most 18 decimals: every coin of an exchange is stored with 18. */
const CEX_DECIMALS = 18;

const NAMES: Readonly<Record<ExchangeId, string>> = { htx: 'HTX', binance: 'Binance', bybit: 'Bybit', okx: 'OKX' };

export interface ExchangeDeps {
  readonly store: ExchangeStore;
  readonly readers: ReadonlyMap<ExchangeId, ExchangeReader>;
  /** The worker's private key (ADR 0027); without it accounts stay unchecked and unread. */
  readonly privateKey: string | undefined;
  readonly clock: Clock;
}

export class ExchangeUnavailableError extends ProviderError {}

function credentialsOf(account: StoredExchangeAccount, privateKey: string): ExchangeCredentials {
  const plain = open(privateKey, account.credentials, credentialsPlace(account.tenantId, account.id));
  return CredentialsSchema.parse(JSON.parse(plain));
}

function readerOf(account: StoredExchangeAccount, deps: ExchangeDeps): ExchangeReader {
  const reader = deps.readers.get(account.exchange);
  if (!reader) throw new ExchangeUnavailableError(account.exchange, 'rejected', 'exchange not supported yet');
  return reader;
}

/** What the key may do decides: withdrawal refused, trading allowed with a warning (ADR 0027). */
export function verdict(permissions: { read: boolean; trade: boolean; withdraw: boolean }): ExchangeCheck {
  if (permissions.withdraw) {
    return { status: 'refused', permissions, detail: 'This key can withdraw funds: create a read-only key instead.' };
  }
  if (!permissions.read) {
    return { status: 'refused', permissions, detail: 'This key cannot read the account: enable reading.' };
  }
  const detail = permissions.trade ? 'This key can also trade: a read-only key is safer.' : null;
  return { status: 'ok', permissions, detail };
}

/**
 * Checks an exchange account just added (Fase 8a): asks the exchange what the key may do and, if
 * it is acceptable, gives the account its wallet. Returns the wallet to snapshot, if any.
 */
export async function checkExchangeAccount(
  ref: { tenantId: string; accountId: string },
  deps: ExchangeDeps,
): Promise<{ status: string; walletId?: string | undefined }> {
  const account = await deps.store.account(ref.tenantId, ref.accountId);
  if (!account) return { status: 'missing' };
  if (deps.privateKey === undefined || account.credentials === '') return { status: account.status };
  let check: ExchangeCheck;
  try {
    check = verdict(await readerOf(account, deps).permissions(credentialsOf(account, deps.privateKey)));
  } catch (error) {
    // Temporary failures are retried by the queue; a refused key is the user's to fix.
    if (error instanceof ProviderError && error.kind !== 'auth' && error.kind !== 'rejected') throw error;
    check = {
      status: 'error',
      permissions: null,
      detail:
        error instanceof ProviderError && error.kind === 'auth'
          ? `${NAMES[account.exchange]} refused the key: check it, and that its IP list allows this server.`
          : failureReason(error),
    };
  }
  await deps.store.saveCheck(account, check, new Date(deps.clock.now()));
  if (check.status !== 'ok') return { status: check.status };
  return { status: check.status, walletId: await deps.store.ensureWallet(account) };
}

function toAmount(holding: ExchangeHolding): bigint {
  const [whole, fraction = ''] = holding.amount.split('.');
  return parseUnits(`${whole ?? '0'}.${fraction.slice(0, CEX_DECIMALS) || '0'}`, CEX_DECIMALS).raw;
}

/** Holdings in an earning product as one position per exchange (Earn tab, lending). */
function earnPosition(exchange: ExchangeId, holdings: readonly ExchangeHolding[]): Position | undefined {
  const earning = holdings.filter((h) => h.place === 'earn');
  if (earning.length === 0) return undefined;
  return {
    chainId: cexChainId(exchange),
    key: 'earn',
    kind: 'lending',
    protocol: `${exchange}-earn`,
    label: `${NAMES[exchange]} Earn`,
    lines: earning.map((h) => ({
      role: 'supplied',
      assetId: cexAssetId(exchange, h.symbol),
      amount: amount(toAmount(h), CEX_DECIMALS),
    })),
    entries: [],
  };
}

/**
 * The balances of an exchange account's wallet (Fase 8a): every coin, spot and Earn added up per
 * symbol, as tokens of the exchange's chain; Earn also as a position.
 */
export async function readExchangeWallet(
  ref: WalletRef,
  deps: ExchangeDeps,
): Promise<{ report: RoutedBalanceReport; positions: Position[] }> {
  const account = await deps.store.accountOfWallet(ref);
  if (!account) throw new ExchangeUnavailableError('exchange', 'rejected', 'exchange account removed');
  const chainId = cexChainId(account.exchange);
  const privateKey = deps.privateKey;
  // A key not accepted (or no key to open it): the previous balances stay, the reason is kept.
  if (account.status !== 'ok' || privateKey === undefined) return unread(chainId, 'exchange key not usable');
  const fetchedAt = new Date(deps.clock.now());
  const provenance = { source: account.exchange, fetchedAt };
  try {
    const holdings = await readerOf(account, deps).holdings(credentialsOf(account, privateKey));
    const totals = new Map<string, bigint>();
    for (const h of holdings) totals.set(h.symbol, (totals.get(h.symbol) ?? 0n) + toAmount(h));
    const balances: Balance[] = [...totals]
      .filter(([, raw]) => raw > 0n)
      .map(([symbol, raw]) => ({
        chainId,
        assetId: cexAssetId(account.exchange, symbol),
        amount: amount(raw, CEX_DECIMALS),
        provenance,
      }));
    // No name: the coin's full name comes with its logo from the price round (CoinGecko).
    const assets: AssetInfo[] = balances.map((b) => {
      const symbol = b.assetId.slice(b.assetId.lastIndexOf(':') + 1);
      return { assetId: b.assetId, decimals: CEX_DECIMALS, symbol, spam: false, provenance };
    });
    const position = earnPosition(account.exchange, holdings);
    return {
      report: { balances, assets, covered: [chainId], failed: [], sources: { [chainId]: account.exchange } },
      positions: position ? [position] : [],
    };
  } catch (error) {
    if (error instanceof ProviderError && error.kind !== 'auth') throw error;
    return unread(chainId, failureReason(error));
  }
}

function unread(chainId: ChainId, reason: string): { report: RoutedBalanceReport; positions: Position[] } {
  return {
    report: { balances: [], assets: [], covered: [], failed: [{ chainId, reason }], sources: {} },
    positions: [],
  };
}
