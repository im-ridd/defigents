import {
  cexAssetId,
  decimal,
  cexChainId,
  type ExchangeCredentials,
  type ExchangeHolding,
  type ExchangePermissions,
  type ExchangeReader,
} from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import { ManualClock } from '@defigents/providers/testing';
import { credentialsPlace, generateSealKeys, seal } from '@defigents/secrets';
import { describe, expect, it } from 'vitest';
import type { ExchangeCheck, ExchangeStore, StoredExchangeAccount } from '../src/exchange-store.ts';
import { checkExchangeAccount, readExchangeWallet, verdict } from '../src/jobs/exchange-jobs.ts';

const keys = generateSealKeys();
const TENANT = '00000000-0000-4000-8000-000000000001';
const ACCOUNT = '00000000-0000-4000-8000-000000000003';
const WALLET = '00000000-0000-4000-8000-000000000004';
const CREDENTIALS: ExchangeCredentials = { apiKey: 'key-1234', secret: 'secret-5678' };

class MemoryExchangeStore implements ExchangeStore {
  account_: StoredExchangeAccount;
  checks: ExchangeCheck[] = [];

  constructor(status = 'pending', walletId: string | null = null) {
    this.account_ = {
      tenantId: TENANT,
      id: ACCOUNT,
      exchange: 'htx',
      label: 'Main HTX',
      credentials: seal(keys.publicKey, JSON.stringify(CREDENTIALS), credentialsPlace(TENANT, ACCOUNT)),
      status,
      walletId,
    };
  }

  account = () => Promise.resolve(this.account_);
  accountOfWallet = () => Promise.resolve(this.account_);
  saveCheck = (_account: StoredExchangeAccount, check: ExchangeCheck) => {
    this.checks.push(check);
    this.account_ = {
      ...this.account_,
      status: check.status,
      credentials: check.status === 'refused' ? '' : this.account_.credentials,
    };
    return Promise.resolve();
  };
  ensureWallet = () => Promise.resolve(WALLET);
}

function reader(permissions: ExchangePermissions | Error, holdings: ExchangeHolding[] | Error = []): ExchangeReader {
  const answer =
    <T>(value: T | Error, seen: (c: ExchangeCredentials) => void) =>
    (c: ExchangeCredentials) => {
      seen(c);
      return value instanceof Error ? Promise.reject(value) : Promise.resolve(value);
    };
  const check = (c: ExchangeCredentials): void => {
    expect(c).toEqual(CREDENTIALS);
  };
  return { exchange: 'htx', permissions: answer(permissions, check), holdings: answer(holdings, check) };
}

const deps = (store: ExchangeStore, htx: ExchangeReader) => ({
  store,
  readers: new Map([['htx' as const, htx]]),
  privateKey: keys.privateKey,
  clock: new ManualClock(),
});

describe('exchange key check (ADR 0027)', () => {
  it('refuses keys that can withdraw and warns about trading', () => {
    expect(verdict({ read: true, trade: false, withdraw: true }).status).toBe('refused');
    expect(verdict({ read: false, trade: false, withdraw: false }).status).toBe('refused');
    const trading = verdict({ read: true, trade: true, withdraw: false });
    expect(trading.status).toBe('ok');
    expect(trading.detail).toContain('trade');
    expect(verdict({ read: true, trade: false, withdraw: false })).toMatchObject({ status: 'ok', detail: null });
  });

  it('accepts a read-only key, opening it with the worker key, and gives the account its wallet', async () => {
    const store = new MemoryExchangeStore();
    const result = await checkExchangeAccount(
      { tenantId: TENANT, accountId: ACCOUNT },
      deps(store, reader({ read: true, trade: false, withdraw: false })),
    );
    expect(result).toEqual({ status: 'ok', walletId: WALLET });
  });

  it('erases a key that can withdraw', async () => {
    const store = new MemoryExchangeStore();
    const result = await checkExchangeAccount(
      { tenantId: TENANT, accountId: ACCOUNT },
      deps(store, reader({ read: true, trade: true, withdraw: true })),
    );
    expect(result).toEqual({ status: 'refused' });
    expect(store.account_.credentials).toBe('');
  });

  it('marks a key the exchange refuses, and lets the queue retry an outage', async () => {
    const store = new MemoryExchangeStore();
    const refused = await checkExchangeAccount(
      { tenantId: TENANT, accountId: ACCOUNT },
      deps(store, reader(new ProviderError('htx', 'auth', 'error api-signature-not-valid'))),
    );
    expect(refused).toEqual({ status: 'error' });
    expect(store.checks[0]?.detail).toContain('refused the key');
    await expect(
      checkExchangeAccount(
        { tenantId: TENANT, accountId: ACCOUNT },
        deps(new MemoryExchangeStore(), reader(new ProviderError('htx', 'transient', 'HTTP 502'))),
      ),
    ).rejects.toThrow(/502/);
  });
});

describe('exchange wallet snapshot', () => {
  const ref = { tenantId: TENANT, walletId: WALLET };

  it("adds spot and Earn up per coin as the exchange's tokens, Earn also as a position", async () => {
    const store = new MemoryExchangeStore('ok', WALLET);
    const { report, positions } = await readExchangeWallet(
      ref,
      deps(
        store,
        reader({ read: true, trade: false, withdraw: false }, [
          { symbol: 'USDT', place: 'spot', amount: decimal('100.5') },
          { symbol: 'USDT', place: 'earn', amount: decimal('250') },
          { symbol: 'BTC', place: 'spot', amount: decimal('0.000000000000000000123') },
        ]),
      ),
    );
    expect(report.covered).toEqual([cexChainId('htx')]);
    expect(report.balances.map((b) => [b.assetId, b.amount.raw])).toEqual([
      [cexAssetId('htx', 'USDT'), 350_500_000_000_000_000_000n],
    ]);
    expect(report.assets[0]).toMatchObject({ symbol: 'USDT', decimals: 18, spam: false });
    expect(positions).toMatchObject([{ key: 'earn', kind: 'lending', protocol: 'htx-earn', label: 'HTX Earn' }]);
  });

  it('keeps the previous balances when the key is refused or not usable', async () => {
    const refused = await readExchangeWallet(
      ref,
      deps(
        new MemoryExchangeStore('ok', WALLET),
        reader({ read: true, trade: false, withdraw: false }, new ProviderError('htx', 'auth', 'error 1003')),
      ),
    );
    expect(refused.report).toMatchObject({ covered: [], failed: [{ chainId: cexChainId('htx') }] });
    const pending = await readExchangeWallet(
      ref,
      deps(new MemoryExchangeStore('pending', WALLET), reader(new Error('x'))),
    );
    expect(pending.report.failed).toHaveLength(1);
  });
});
