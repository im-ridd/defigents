'use client';

import type { AssetHolding, HistoryRange, PortfolioResponse } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, useState, type JSX } from 'react';
import { Alert, Badge, Card, cn } from '@/components/ui.tsx';
import { ValueChart, type ChartPoint } from '@/components/value-chart.tsx';
import { api } from '@/lib/api.ts';
import { formatAmount, formatDateTime, formatUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { useApiData } from '@/lib/use-api-data.ts';

const RANGES: { value: HistoryRange; label: string }[] = [
  { value: '7d', label: '7 giorni' },
  { value: '30d', label: '30 giorni' },
  { value: '90d', label: '90 giorni' },
  { value: '1y', label: '1 anno' },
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
      {up ? '▲' : '▼'} {Math.abs(change).toLocaleString('it-IT', { maximumFractionDigits: 2 })}%
      <span className="ml-1 font-normal text-zinc-500">nel periodo</span>
    </span>
  );
}

function RangePicker({
  value,
  onChange,
}: Readonly<{ value: HistoryRange; onChange: (r: HistoryRange) => void }>): JSX.Element {
  return (
    <div role="group" aria-label="Periodo" className="flex flex-wrap gap-1">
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

/** Horizontal bars of one magnitude: label and value as text, a thin bar for the proportion. */
function BarList({ rows }: Readonly<{ rows: { key: string; label: string; valueUsd: string }[] }>): JSX.Element {
  const max = Math.max(...rows.map((r) => Number(r.valueUsd)), 0);
  if (rows.length === 0) return <p className="text-sm text-zinc-500">Nessun valore.</p>;
  return (
    <ul className="space-y-3">
      {rows.map((row) => (
        <li key={row.key}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate text-zinc-200">{row.label}</span>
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

function AssetName({ asset }: Readonly<{ asset: AssetHolding }>): JSX.Element {
  return (
    <div className="flex items-center gap-2">
      {asset.logoUrl ? (
        // Remote logos from the providers; blocked or broken images simply disappear.
        // eslint-disable-next-line @next/next/no-img-element -- arbitrary remote hosts, not worth next/image config
        <img src={asset.logoUrl} alt="" width={20} height={20} className="size-5 rounded-full" loading="lazy" />
      ) : (
        <span className="size-5 rounded-full bg-zinc-800" />
      )}
      <span className="font-medium text-zinc-100">{asset.symbol ?? '?'}</span>
      {asset.spam === true ? <Badge tone="bad">spam</Badge> : null}
    </div>
  );
}

function AssetTable({
  assets,
  chains,
}: Readonly<{ assets: AssetHolding[]; chains: Map<string, string> }>): JSX.Element {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-left text-sm">
        <thead className="text-xs uppercase text-zinc-500">
          <tr>
            <th className="py-2 pr-4">Asset</th>
            <th className="py-2 pr-4">Rete</th>
            <th className="py-2 pr-4 text-right">Quantità</th>
            <th className="py-2 pr-4 text-right">Prezzo</th>
            <th className="py-2 text-right">Valore</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-800">
          {assets.map((asset) => (
            <tr key={asset.assetId}>
              <td className="py-2 pr-4">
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

function Breakdown({ portfolio }: Readonly<{ portfolio: PortfolioResponse }>): JSX.Element {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card title="Per rete">
        <BarList rows={portfolio.byChain.map((c) => ({ key: c.chainId, label: c.name, valueUsd: c.valueUsd }))} />
      </Card>
      <Card title="Per wallet">
        <BarList rows={portfolio.byWallet.map((w) => ({ key: w.walletId, label: w.label, valueUsd: w.valueUsd }))} />
      </Card>
    </div>
  );
}

function EmptyState(): JSX.Element {
  return (
    <Card title="Nessun wallet" description="Aggiungi un indirizzo per vedere saldi e patrimonio su tutte le reti.">
      <Link href="/wallets" className="text-sm text-emerald-400 hover:underline">
        Aggiungi un wallet →
      </Link>
    </Card>
  );
}

export default function PortfolioPage(): JSX.Element {
  const { tenant } = useSession();
  const tenantId = tenant?.id;
  const [range, setRange] = useState<HistoryRange>('30d');
  const [includeSpam, setIncludeSpam] = useState(false);

  const loadPortfolio = useCallback(
    () => (tenantId ? api.portfolio(tenantId, includeSpam) : Promise.resolve(undefined)),
    [tenantId, includeSpam],
  );
  const loadHistory = useCallback(
    () => (tenantId ? api.history(tenantId, range) : Promise.resolve(undefined)),
    [tenantId, range],
  );
  const loadWallets = useCallback(() => (tenantId ? api.wallets(tenantId) : Promise.resolve(undefined)), [tenantId]);
  const portfolio = useApiData(loadPortfolio);
  const history = useApiData(loadHistory);
  const wallets = useApiData(loadWallets);

  const failure = portfolio.error ?? history.error ?? wallets.error;
  if (failure !== undefined) return <Alert tone="error">{errorMessage(failure)}</Alert>;
  if (wallets.data?.wallets.length === 0) return <EmptyState />;
  const data = portfolio.data;
  const points = history.data?.points ?? [];
  const pending = wallets.data?.wallets.some((w) => w.lastSnapshotAt === null) === true;
  const chainNames = new Map((data?.byChain ?? []).map((c) => [c.chainId, c.name]));

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm text-zinc-400">Patrimonio totale</p>
        <p className="mt-1 text-5xl font-semibold tracking-tight text-zinc-50">
          {data ? formatUsd(data.totalUsd) : '…'}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
          <Change points={points} />
          {data?.asOf ? (
            <span className="text-xs text-zinc-500">Dati aggiornati almeno al {formatDateTime(data.asOf)}</span>
          ) : null}
        </div>
      </section>
      {pending ? (
        <Alert tone="info">
          Primo controllo dei wallet appena aggiunti in corso: i saldi arrivano tra qualche minuto.
        </Alert>
      ) : null}
      <RangePicker value={range} onChange={setRange} />
      <Card title="Valore nel tempo">
        <ValueChart points={points} busy={history.data?.range !== range} />
      </Card>
      {data ? <Breakdown portfolio={data} /> : null}
      <Card
        title="Asset"
        description={
          data && data.unpriced > 0
            ? `${String(data.unpriced)} asset senza prezzo non sono contati nel totale.`
            : undefined
        }
        actions={
          <label className="flex items-center gap-2 text-sm text-zinc-400">
            <input
              type="checkbox"
              checked={includeSpam}
              onChange={(event) => {
                setIncludeSpam(event.target.checked);
              }}
              className="size-4 accent-emerald-500"
            />
            Mostra token spam
            {data && !includeSpam && data.hiddenSpam > 0 ? ` (${String(data.hiddenSpam)} nascosti)` : ''}
          </label>
        }
      >
        {data ? (
          <AssetTable assets={data.assets} chains={chainNames} />
        ) : (
          <p className="text-sm text-zinc-500">Caricamento…</p>
        )}
      </Card>
    </div>
  );
}
