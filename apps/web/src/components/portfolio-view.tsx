'use client';

import type { AssetHolding, HistoryRange, PortfolioResponse } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, useState, type JSX } from 'react';
import { Alert, Badge, Card, cn } from '@/components/ui.tsx';
import { ValueChart, type ChartPoint } from '@/components/value-chart.tsx';
import { api } from '@/lib/api.ts';
import { formatAmount, formatDateTime, formatUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useFlagPreference } from '@/lib/preferences.ts';
import { useApiData } from '@/lib/use-api-data.ts';
import { walletHref } from '@/lib/wallet-scope.ts';
import { TokenLogo } from './token-logo.tsx';

const RANGES: { value: HistoryRange; label: string }[] = [
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
  { value: '1y', label: '1 year' },
];

/** Change over the range, as signed percentage: display only. */
function Change({ points }: Readonly<{ points: ChartPoint[] }>): JSX.Element | null {
  const first = Number(points[0]?.totalUsd ?? '0');
  const last = Number(points.at(-1)?.totalUsd ?? '0');
  if (points.length < 2 || first === 0) return null;
  const change = ((last - first) / first) * 100;
  const up = change >= 0;
  return (
    <span className={cn('text-sm font-medium', up ? 'text-emerald-300' : 'text-red-300')}>
      {up ? '▲' : '▼'} {Math.abs(change).toLocaleString('en-US', { maximumFractionDigits: 2 })}%
      <span className="ml-1 font-normal text-zinc-500">in this period</span>
    </span>
  );
}

function RangePicker({
  value,
  onChange,
}: Readonly<{ value: HistoryRange; onChange: (r: HistoryRange) => void }>): JSX.Element {
  return (
    <div role="group" aria-label="Period" className="flex flex-wrap gap-1">
      {RANGES.map((range) => (
        <button
          key={range.value}
          type="button"
          aria-pressed={value === range.value}
          onClick={() => {
            onChange(range.value);
          }}
          className={cn(
            'rounded-md px-3 py-1.5 text-sm',
            value === range.value
              ? 'bg-zinc-800 font-medium text-zinc-100'
              : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100',
          )}
        >
          {range.label}
        </button>
      ))}
    </div>
  );
}

interface BarRow {
  key: string;
  label: string;
  valueUsd: string;
  href?: string;
}

/** Horizontal bars of one magnitude: label and value as text, a thin bar for the proportion. */
function BarList({ rows }: Readonly<{ rows: BarRow[] }>): JSX.Element {
  const max = Math.max(...rows.map((r) => Number(r.valueUsd)), 0);
  if (rows.length === 0) return <p className="text-sm text-zinc-500">Nothing valued yet.</p>;
  return (
    <ul className="space-y-3">
      {rows.map((row) => (
        <li key={row.key}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            {row.href ? (
              <Link href={row.href} className="truncate text-zinc-200 hover:text-emerald-300 hover:underline">
                {row.label}
              </Link>
            ) : (
              <span className="truncate text-zinc-200">{row.label}</span>
            )}
            <span className="tabular-nums text-zinc-300">{formatUsd(row.valueUsd)}</span>
          </div>
          <div className="mt-1 h-2 rounded-full bg-zinc-800">
            <div
              className="h-2 rounded-full bg-[#10b981]"
              style={{ width: `${max > 0 ? Math.max(1, (Number(row.valueUsd) / max) * 100) : 0}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Logo, name and ticker: the name first (what people recognize), the ticker under it. */
function AssetName({ asset }: Readonly<{ asset: AssetHolding }>): JSX.Element {
  const symbol = asset.symbol ?? '?';
  const name = asset.name && asset.name.toLowerCase() !== symbol.toLowerCase() ? asset.name : null;
  return (
    <div className="flex min-w-0 items-center gap-3">
      <TokenLogo url={asset.logoUrl} symbol={asset.symbol} load={!asset.spam} />
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="truncate font-medium text-zinc-100">{name ?? symbol}</span>
          {asset.spam ? <Badge tone="bad">spam</Badge> : null}
          {!asset.spam && asset.valueUsd === null ? <Badge>no price</Badge> : null}
        </div>
        {name ? <div className="truncate text-xs text-zinc-500">{symbol}</div> : null}
      </div>
    </div>
  );
}

function AssetTable({
  assets,
  chains,
}: Readonly<{ assets: AssetHolding[]; chains: Map<string, string> }>): JSX.Element {
  if (assets.length === 0) return <p className="text-sm text-zinc-500">No assets.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-left text-sm">
        <thead className="text-xs uppercase text-zinc-500">
          <tr>
            <th className="py-2 pr-4">Asset</th>
            <th className="py-2 pr-4">Network</th>
            <th className="py-2 pr-4 text-right">Amount</th>
            <th className="py-2 pr-4 text-right">Price</th>
            <th className="py-2 text-right">Value</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-800">
          {assets.map((asset) => (
            <tr key={asset.assetId}>
              <td className="max-w-64 py-2 pr-4">
                <AssetName asset={asset} />
              </td>
              <td className="py-2 pr-4 text-zinc-400">{chains.get(asset.chainId) ?? asset.chainId}</td>
              <td className="py-2 pr-4 text-right tabular-nums">{formatAmount(asset.amount)}</td>
              <td className="py-2 pr-4 text-right tabular-nums text-zinc-400">{formatUsd(asset.priceUsd)}</td>
              <td className="py-2 text-right tabular-nums">{formatUsd(asset.valueUsd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Balances under this value are folded away by default (display only, still counted in the total). */
const SMALL_BALANCE_USD = 1;

function isSmall(asset: AssetHolding): boolean {
  return asset.valueUsd !== null && Number(asset.valueUsd) < SMALL_BALANCE_USD;
}

function hiddenSummary(hidden: PortfolioResponse['hidden']): string {
  const parts = [
    hidden.spam > 0 ? `${String(hidden.spam)} spam` : '',
    hidden.unpriced > 0 ? `${String(hidden.unpriced)} without a price` : '',
  ].filter((part) => part !== '');
  return parts.join(', ');
}

/** Under the list: show or hide spam and unpriced tokens (never counted in the total). */
function HiddenTokensToggle({
  hidden,
  includeHidden,
  onToggle,
}: Readonly<{ hidden: PortfolioResponse['hidden']; includeHidden: boolean; onToggle: (on: boolean) => void }>) {
  const count = hidden.spam + hidden.unpriced;
  if (count === 0) return null;
  return (
    <button
      type="button"
      onClick={() => {
        onToggle(!includeHidden);
      }}
      className="mt-3 text-sm text-zinc-500 hover:text-zinc-200"
    >
      {includeHidden
        ? 'Hide spam and tokens without a price'
        : `Show ${String(count)} hidden tokens (${hiddenSummary(hidden)}) — never counted in the total`}
    </button>
  );
}

function AssetsCard({
  data,
  includeHidden,
  onToggle,
}: Readonly<{ data: PortfolioResponse | undefined; includeHidden: boolean; onToggle: (on: boolean) => void }>) {
  const [hideSmall, setHideSmall] = useFlagPreference('hide-small-balances', true);
  const chainNames = new Map((data?.byChain ?? []).map((c) => [c.chainId, c.name]));
  const assets = data?.assets ?? [];
  const shown = hideSmall ? assets.filter((a) => !isSmall(a)) : assets;
  const small = assets.length - shown.length;
  return (
    <Card
      title="Assets"
      description={
        data && data.unpriced > 0
          ? `${String(data.unpriced)} coin(s) not priced yet are not counted in the total.`
          : undefined
      }
      actions={
        <label className="flex items-center gap-2 text-sm text-zinc-400">
          <input
            type="checkbox"
            checked={hideSmall}
            onChange={(event) => {
              setHideSmall(event.target.checked);
            }}
            className="size-4 accent-emerald-500"
          />
          Hide balances under $1{hideSmall && small > 0 ? ` (${String(small)})` : ''}
        </label>
      }
    >
      {data ? (
        <>
          <AssetTable assets={shown} chains={chainNames} />
          <HiddenTokensToggle hidden={data.hidden} includeHidden={includeHidden} onToggle={onToggle} />
        </>
      ) : (
        <p className="text-sm text-zinc-500">Loading…</p>
      )}
    </Card>
  );
}

function Breakdown({ portfolio, perWallet }: Readonly<{ portfolio: PortfolioResponse; perWallet: boolean }>) {
  const chains = portfolio.byChain.map((c) => ({ key: c.chainId, label: c.name, valueUsd: c.valueUsd }));
  if (!perWallet) {
    return (
      <Card title="By network">
        <BarList rows={chains} />
      </Card>
    );
  }
  const wallets = portfolio.byWallet.map((w) => ({
    key: w.walletId,
    label: w.label,
    valueUsd: w.valueUsd,
    href: walletHref(w.walletId),
  }));
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card title="By network">
        <BarList rows={chains} />
      </Card>
      <Card title="By wallet">
        <BarList rows={wallets} />
      </Card>
    </div>
  );
}

export type PortfolioViewProps = Readonly<{
  tenantId: string;
  /** One wallet's page; the whole workspace when absent. */
  walletId?: string;
  totalLabel: string;
  /** A wallet's first snapshot is still running. */
  pending: boolean;
}>;

/** Total, history chart, breakdowns and assets of the workspace or of one wallet. */
export function PortfolioView({ tenantId, walletId, totalLabel, pending }: PortfolioViewProps): JSX.Element {
  const [range, setRange] = useState<HistoryRange>('30d');
  const [includeHidden, setIncludeHidden] = useState(false);
  const loadPortfolio = useCallback(
    () => api.portfolio(tenantId, { walletId, includeHidden: includeHidden ? 'true' : 'false' }),
    [tenantId, walletId, includeHidden],
  );
  const loadHistory = useCallback(() => api.history(tenantId, { walletId, range }), [tenantId, walletId, range]);
  const portfolio = useApiData(loadPortfolio);
  const history = useApiData(loadHistory);

  const failure = portfolio.error ?? history.error;
  if (failure !== undefined) return <Alert tone="error">{errorMessage(failure)}</Alert>;
  const data = portfolio.data;
  const points = history.data?.points ?? [];

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm text-zinc-400">{totalLabel}</p>
        <p className="mt-1 text-5xl font-semibold tracking-tight text-zinc-50">
          {data ? formatUsd(data.totalUsd) : '…'}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
          <Change points={points} />
          {data?.asOf ? (
            <span className="text-xs text-zinc-500">Data at least as recent as {formatDateTime(data.asOf)}</span>
          ) : null}
        </div>
      </section>
      {pending ? (
        <Alert tone="info">First check of newly added wallets in progress: balances arrive within a few minutes.</Alert>
      ) : null}
      <RangePicker value={range} onChange={setRange} />
      <Card title="Value over time">
        <ValueChart points={points} busy={history.data?.range !== range} />
      </Card>
      {data ? <Breakdown portfolio={data} perWallet={walletId === undefined} /> : null}
      <AssetsCard data={data} includeHidden={includeHidden} onToggle={setIncludeHidden} />
    </div>
  );
}
