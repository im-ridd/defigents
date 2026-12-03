'use client';

import type { EarnMechanism, ExploreKind, ExplorePool, ExploreRisk } from '@defigents/api-contract';
import { useCallback, useState, type JSX } from 'react';
import { PoolCard, poolKey, type ChooseProtocol } from '@/components/earn/idea-card.tsx';
import { Alert, Card, Toggle } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { MECHANISM_TABS } from '@/lib/earn-view.ts';
import { formatUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

const KINDS: readonly { value: ExploreKind; label: string }[] = [
  { value: 'stablecoins', label: 'Stablecoins' },
  { value: 'ethereum', label: 'ETH' },
  { value: 'bitcoin', label: 'BTC' },
  { value: 'solana', label: 'SOL' },
];

const RISKS: readonly { value: ExploreRisk; label: string }[] = [
  { value: 'all', label: 'Any protocol' },
  { value: 'established', label: 'Blue chip and established' },
  { value: 'blue-chip', label: 'Blue chip only' },
];

/** Pools take coins through these: delegations are paid by accounts, not pools. */
const MECHANISMS = MECHANISM_TABS.filter((t) => t.mechanism !== 'delegation');

function Select<T extends string>({
  label,
  value,
  options,
  onChange,
}: Readonly<{
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}>): JSX.Element {
  return (
    <label className="flex min-w-0 items-center gap-2 text-xs text-zinc-400">
      {label}
      <select
        value={value}
        onChange={(event) => {
          const picked = options.find((o) => o.value === event.target.value);
          if (picked) onChange(picked.value);
        }}
        className="min-w-0 rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 text-sm text-zinc-100"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function ExploreCard({ pool, onChoose }: Readonly<{ pool: ExplorePool; onChoose: ChooseProtocol | undefined }>) {
  const mechanism = MECHANISM_TABS.find((t) => t.mechanism === pool.mechanism);
  return (
    <PoolCard
      pool={pool}
      subtitle={`${pool.tokenSymbol ?? '?'} · ${pool.chainName}`}
      aside={`${formatUsd(pool.tvlUsd, true)} deposited`}
      onChoose={onChoose}
      mechanism={mechanism}
    />
  );
}

/**
 * The Explore tab (block 3e-4): the best pools for stablecoins, ETH, BTC or SOL, held or not, by
 * network, mechanism and the risk accepted. The workspace's trusted and hidden protocols apply.
 */
export function Explore({
  tenantId,
  onChoose,
}: Readonly<{ tenantId: string; onChoose: ChooseProtocol | undefined }>): JSX.Element {
  const [kind, setKind] = useState<ExploreKind>('stablecoins');
  const [chainId, setChainId] = useState('');
  const [mechanism, setMechanism] = useState<EarnMechanism | ''>('');
  const [risk, setRisk] = useState<ExploreRisk>('all');
  const load = useCallback(
    () =>
      api.explore(tenantId, {
        kind,
        chainId: chainId === '' ? undefined : chainId,
        mechanism: mechanism === '' ? undefined : mechanism,
        risk,
      }),
    [tenantId, kind, chainId, mechanism, risk],
  );
  const explore = useApiData(load, cacheKey('explore', tenantId, kind, chainId, mechanism, risk));
  const reload = explore.reload;
  const choose: ChooseProtocol | undefined = onChoose
    ? async (protocol, choice) => {
        await onChoose(protocol, choice);
        await reload();
      }
    : undefined;
  const networks = [
    { value: '', label: 'All networks' },
    ...(explore.data?.networks ?? []).map((n) => ({ value: n.chainId, label: n.name })),
  ];
  const mechanisms = [
    { value: '' as const, label: 'All' },
    ...MECHANISMS.map((t) => ({ value: t.mechanism, label: t.label })),
  ];
  return (
    <div className="space-y-4">
      <p className="text-sm text-zinc-400">
        The best large pools for a kind of coin, whether you hold it or not, ranked by the lower of today&apos;s rate
        and the 30-day average. Information, not advice.
      </p>
      <Card>
        <div className="flex flex-wrap items-center gap-3">
          <Toggle
            label="Coin"
            options={KINDS}
            value={kind}
            onChange={(next) => {
              setKind(next);
              // Another kind of coin lives on other networks.
              setChainId('');
            }}
            className="overflow-x-auto"
          />
          <Select label="Network" value={chainId} options={networks} onChange={setChainId} />
          <Select label="How" value={mechanism} options={mechanisms} onChange={setMechanism} />
          <Select label="Risk" value={risk} options={RISKS} onChange={setRisk} />
        </div>
      </Card>
      {explore.error === undefined ? null : <Alert tone="error">{errorMessage(explore.error)}</Alert>}
      {explore.data ? null : <p className="text-sm text-zinc-500">Loading…</p>}
      {explore.data?.pools.length === 0 ? (
        <p className="text-sm text-zinc-500">No pool of this kind with these filters.</p>
      ) : null}
      <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {(explore.data?.pools ?? []).map((pool) => (
          <ExploreCard key={poolKey(pool)} pool={pool} onChoose={choose} />
        ))}
      </div>
    </div>
  );
}
