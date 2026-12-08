'use client';

import type { TraderResponse } from '@defigents/api-contract';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useState, type JSX } from 'react';
import { Feed } from '@/components/smart-money/feed.tsx';
import { FollowButton } from '@/components/smart-money/follow-button.tsx';
import {
  AccountChart,
  AnalysisCard,
  ManageCard,
  PositionsCard,
  SmartMoneyCard,
  TokensCard,
  VaultCard,
} from '@/components/smart-money/trader-parts.tsx';
import { Alert, Badge, Button, Card, Stat } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { shortAddress } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { signed, tone } from '@/lib/pnl.ts';
import { DIRECTION_LABELS, fractionPercent, noPerpAccount, plainPercent, STYLE_LABELS } from '@/lib/smart-money.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

function CopyAddress({ address }: Readonly<{ address: string }>): JSX.Element {
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    navigator.clipboard.writeText(address).then(
      () => {
        setCopied(true);
      },
      () => {
        setCopied(false);
      },
    );
  };
  return (
    <div className="flex items-center gap-2">
      <code className="min-w-0 break-all font-mono text-xs text-zinc-400">{address}</code>
      <Button variant="ghost" className="shrink-0 px-2 py-0.5 text-xs" onClick={copy}>
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}

function name(trader: TraderResponse): string {
  return trader.followed?.label ?? publicName(trader) ?? shortAddress(trader.address);
}

/** The name the trader has in public: the vault's, the venue's, or a provider's label. */
function publicName(trader: TraderResponse): string | null {
  return trader.vault?.name ?? trader.displayName ?? trader.smartMoney[0]?.label ?? null;
}

/** The figures at the top: the account now, the month, and the track record when analysed. */
function Figures({ trader }: Readonly<{ trader: TraderResponse }>): JSX.Element {
  const money = useMoney();
  const { perp, analysis, leaderboard, evm } = trader;
  const monthUsd = leaderboard?.pnlMonth ?? null;
  const month = monthUsd === null ? null : money.convert(monthUsd);
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat label="Hyperliquid" value={perp ? money.format(perp.accountValue) : '—'} hint="Account value" />
      {evm ? (
        <Stat label="EVM tokens" value={money.format(evm.valueUsd)} hint={`${String(evm.balances.length)} tokens`} />
      ) : (
        <Stat
          label="PnL 30 days"
          value={<span className={tone(month)}>{signed(month, money, 'compact')}</span>}
          hint="Leaderboard"
        />
      )}
      <Stat
        label="90-day return"
        value={fractionPercent(analysis?.return90d) || '—'}
        hint={analysis ? `30 days ${fractionPercent(analysis.return30d) || '—'}` : 'Not analysed'}
      />
      <Stat
        label="Largest fall"
        value={plainPercent(analysis?.maxDrawdown)}
        hint={analysis ? `${String(analysis.positiveFortnights)} of ${String(analysis.fortnights)} fortnights up` : ''}
      />
    </div>
  );
}

function Header({
  trader,
  tenantId,
  canEdit,
  onFollowed,
}: Readonly<{ trader: TraderResponse; tenantId: string; canEdit: boolean; onFollowed: () => Promise<void> }>) {
  const { analysis } = trader;
  return (
    <header className="space-y-3">
      <Link href="/smart-money" className="text-sm text-zinc-400 hover:text-zinc-100">
        ← Smart Money
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="min-w-0 truncate text-2xl font-semibold tracking-tight">{name(trader)}</h1>
        <FollowButton
          tenantId={tenantId}
          address={trader.address}
          name={publicName(trader)}
          followedId={trader.followed?.id ?? null}
          canEdit={canEdit}
          onFollowed={onFollowed}
        />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {trader.vault ? <Badge>Vault</Badge> : null}
        {analysis ? <Badge>{STYLE_LABELS[analysis.style]}</Badge> : null}
        {analysis ? <Badge>{DIRECTION_LABELS[analysis.direction]}</Badge> : null}
        {trader.smartMoney.length > 0 ? <Badge tone="good">Nansen smart money</Badge> : null}
      </div>
      <CopyAddress address={trader.address} />
    </header>
  );
}

function TraderView({ address }: Readonly<{ address: string }>): JSX.Element {
  const { tenant } = useSession();
  const load = useCallback(
    () => (tenant ? api.trader(tenant.id, address) : Promise.resolve(undefined)),
    [tenant, address],
  );
  const trader = useApiData(load, cacheKey('smart-trader', tenant?.id, address));
  if (!tenant) return <p className="text-sm text-zinc-500">Loading…</p>;
  if (trader.error !== undefined) return <Alert tone="error">{errorMessage(trader.error)}</Alert>;
  const data = trader.data;
  if (!data) return <p className="text-sm text-zinc-500">Reading the account…</p>;
  const canEdit = tenant.role === 'owner' || tenant.role === 'admin';
  const { perp, followed } = data;
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Header trader={data} tenantId={tenant.id} canEdit={canEdit} onFollowed={trader.reload} />
      {data.error ? <Alert tone="warning">The last reading failed: {data.error}</Alert> : null}
      <Figures trader={data} />
      {perp === null ? (
        <Alert>
          {followed ? 'The Hyperliquid account has not been read yet.' : 'Hyperliquid could not be read right now.'}
        </Alert>
      ) : null}
      {perp !== null && noPerpAccount(perp) ? <Alert>No account on Hyperliquid for this address.</Alert> : null}
      {perp !== null && !noPerpAccount(perp) ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="min-w-0 lg:col-span-2">
            <AccountChart perp={perp} />
          </div>
          <PositionsCard perp={perp} />
        </div>
      ) : null}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <VaultCard trader={data} />
        <AnalysisCard trader={data} />
        <SmartMoneyCard trader={data} />
        {data.evm ? <TokensCard evm={data.evm} /> : null}
        {followed && canEdit ? <ManageCard tenantId={tenant.id} followed={followed} onSaved={trader.reload} /> : null}
      </div>
      {followed ? (
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-zinc-100">Moves</h2>
          <Feed
            tenantId={tenant.id}
            followedId={followed.id}
            empty={
              <Card>
                <p className="text-sm text-zinc-400">
                  No moves yet. Trades show up within a few minutes; EVM moves from the day you followed this wallet.
                </p>
              </Card>
            }
          />
        </section>
      ) : (
        <p className="text-sm text-zinc-500">
          Moves are recorded from the day you follow this trader. Following never moves any money.
        </p>
      )}
    </div>
  );
}

function Trader(): JSX.Element {
  const address = useSearchParams().get('address') ?? '';
  if (!ADDRESS.test(address)) return <Alert tone="error">This is not a 0x address.</Alert>;
  return <TraderView key={address} address={address.toLowerCase()} />;
}

/** A trader's page (ADR 0032): followed or found in Discover, by address (`?address=0x…`). */
export default function TraderPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Trader />
    </Suspense>
  );
}
