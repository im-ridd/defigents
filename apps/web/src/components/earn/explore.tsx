'use client';

import type {
  EarnMechanism,
  ExploreKind,
  ExploreMinTvl,
  ExplorePool,
  ExploreRisk,
  IncentiveCampaign,
} from '@defigents/api-contract';
import { useCallback, useState, type JSX } from 'react';
import { PoolCard, poolKey, type ChooseProtocol } from '@/components/earn/idea-card.tsx';
import { Alert, Card, cn, SectionTitle, Toggle } from '@/components/ui.tsx';
import { CampaignCard } from '@/components/earn/campaign-card.tsx';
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
  { value: 'bnb', label: 'BNB' },
  { value: 'avalanche', label: 'AVAX' },
  { value: 'polygon', label: 'POL' },
  { value: 'tron', label: 'TRX' },
  { value: 'toncoin', label: 'TON' },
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

interface Filters {
  readonly kind: ExploreKind;
  /** Any token by symbol, instead of the kind. */
  readonly symbol: string;
  readonly chainId: string;
  readonly mechanism: EarnMechanism | '';
  readonly risk: ExploreRisk;
  readonly minTvl: ExploreMinTvl;
  readonly priceRisk: boolean;
}

const START: Filters = {
  kind: 'stablecoins',
  symbol: '',
  chainId: '',
  mechanism: '',
  risk: 'all',
  minTvl: '1m',
  priceRisk: false,
};

const SIZES: readonly { value: ExploreMinTvl; label: string }[] = [
  { value: '1m', label: 'From $1M' },
  { value: '10m', label: 'From $10M' },
  { value: '100m', label: 'From $100M' },
];

/** Any token by its symbol: applied on Enter or with the button, cleared with the cross. */
function SymbolSearch({ value, onSearch }: Readonly<{ value: string; onSearch: (symbol: string) => void }>) {
  const [text, setText] = useState(value);
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        onSearch(text.trim().toUpperCase());
      }}
    >
      <input
        value={text}
        onChange={(event) => {
          setText(event.target.value);
        }}
        placeholder="Any token: CAKE, ARB…"
        aria-label="Token symbol"
        maxLength={20}
        className="w-40 rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 text-sm text-zinc-100 placeholder:text-zinc-600"
      />
      <button
        type="submit"
        className="rounded-md bg-zinc-800 px-2 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
      >
        Search
      </button>
      {value ? (
        <button
          type="button"
          className="text-xs text-zinc-500 hover:text-zinc-200"
          onClick={() => {
            setText('');
            onSearch('');
          }}
        >
          Clear {value}
        </button>
      ) : null}
    </form>
  );
}

function ExploreFilters({
  filters,
  networks,
  onChange,
}: Readonly<{
  filters: Filters;
  networks: readonly { chainId: string; name: string }[];
  onChange: (next: Partial<Filters>) => void;
}>): JSX.Element {
  const networkOptions = [
    { value: '', label: 'All networks' },
    ...networks.map((n) => ({ value: n.chainId, label: n.name })),
  ];
  const mechanisms = [
    { value: '' as const, label: 'All' },
    ...MECHANISMS.map((t) => ({ value: t.mechanism, label: t.label })),
  ];
  return (
    <Card>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <Toggle
            label="Coin"
            options={KINDS}
            value={filters.kind}
            // Another kind of coin lives on other networks; a kind replaces a search.
            onChange={(kind) => {
              onChange({ kind, symbol: '', chainId: '' });
            }}
            className={cn('max-w-full overflow-x-auto', filters.symbol ? 'opacity-50' : '')}
          />
          <SymbolSearch
            // A kind chosen clears the search box too.
            key={filters.symbol}
            value={filters.symbol}
            onSearch={(symbol) => {
              onChange({ symbol, chainId: '' });
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Select
            label="Network"
            value={filters.chainId}
            options={networkOptions}
            onChange={(chainId) => {
              onChange({ chainId });
            }}
          />
          <Select
            label="How"
            value={filters.mechanism}
            options={mechanisms}
            onChange={(mechanism) => {
              onChange({ mechanism });
            }}
          />
          <Select
            label="Risk"
            value={filters.risk}
            options={RISKS}
            onChange={(risk) => {
              onChange({ risk });
            }}
          />
          <Select
            label="Pools"
            value={filters.minTvl}
            options={SIZES}
            onChange={(minTvl) => {
              onChange({ minTvl });
            }}
          />
          <label
            className="flex items-center gap-2 text-xs text-zinc-400"
            title="Pools of two tokens that can drift apart in price: you can get back less than holding them would be worth."
          >
            <input
              type="checkbox"
              checked={filters.priceRisk}
              onChange={(event) => {
                onChange({ priceRisk: event.target.checked });
              }}
              className="size-4 accent-amber-500"
            />
            Farms with impermanent loss
          </label>
        </div>
      </div>
    </Card>
  );
}

/**
 * The Explore tab (blocks 3e-4 and 3g): the best pools for a kind of coin or any token, held or
 * not, by network, mechanism, risk accepted and pool size; farms with impermanent loss only when
 * asked. The workspace's trusted and hidden protocols apply.
 */
export function Explore({
  tenantId,
  onChoose,
}: Readonly<{ tenantId: string; onChoose: ChooseProtocol | undefined }>): JSX.Element {
  const [filters, setFilters] = useState<Filters>(START);
  const { kind, symbol, chainId, mechanism, risk, minTvl, priceRisk } = filters;
  const load = useCallback(
    () =>
      api.explore(tenantId, {
        kind,
        symbol: symbol === '' ? undefined : symbol,
        chainId: chainId === '' ? undefined : chainId,
        mechanism: mechanism === '' ? undefined : mechanism,
        risk,
        minTvl,
        priceRisk: priceRisk ? 'true' : 'false',
      }),
    [tenantId, kind, symbol, chainId, mechanism, risk, minTvl, priceRisk],
  );
  const explore = useApiData(
    load,
    cacheKey('explore', tenantId, kind, symbol, chainId, mechanism, risk, minTvl, String(priceRisk)),
  );
  const reload = explore.reload;
  const choose: ChooseProtocol | undefined = onChoose
    ? async (protocol, choice) => {
        await onChoose(protocol, choice);
        await reload();
      }
    : undefined;
  return (
    <div className="space-y-4">
      <p className="text-sm text-zinc-400">
        The best pools for a kind of coin or any token, whether you hold it or not, ranked by the lower of today&apos;s
        rate and the 30-day average. Information, not advice.
      </p>
      <ExploreFilters
        filters={filters}
        networks={explore.data?.networks ?? []}
        onChange={(next) => {
          setFilters({ ...filters, ...next });
        }}
      />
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
      <Campaigns campaigns={explore.data?.campaigns ?? []} />
    </div>
  );
}

/** Incentive campaigns for the same coins (block 3h), apart from the pools: they end. */
function Campaigns({ campaigns }: Readonly<{ campaigns: readonly IncentiveCampaign[] }>): JSX.Element | null {
  // Read once per render of the list: the "ends in" lines only need the day.
  const [now] = useState(() => Date.now());
  if (campaigns.length === 0) return null;
  return (
    <section className="pt-4">
      <SectionTitle
        title="Incentive campaigns"
        count={campaigns.length}
        hint="Rewards in tokens that a protocol or its partners pay for a limited time, on top of the pool's own rate. From Merkl; campaigns paying points are left for the airdrops."
      />
      <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {campaigns.map((c) => (
          <CampaignCard key={c.id} campaign={c} now={now} />
        ))}
      </div>
    </section>
  );
}
