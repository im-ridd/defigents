'use client';

import type {
  CoinHolding,
  EarnMechanism,
  ExploreKind,
  ExploreMinTvl,
  ExplorePool,
  ExploreRisk,
  IncentiveCampaign,
} from '@defigents/api-contract';
import { useCallback, useState, type JSX } from 'react';
import { usePageState } from '@/lib/preferences.ts';
import { ChainDot } from '@/components/agents/look.tsx';
import { PoolCard, poolKey, tokensLabel, type ChooseProtocol } from '@/components/earn/idea-card.tsx';
import { FilterPicker, type Choice } from '@/components/picker.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Card, cn, Empty, SectionTitle, Toggle } from '@/components/ui.tsx';
import { CampaignCard } from '@/components/earn/campaign-card.tsx';
import { api } from '@/lib/api.ts';
import { useMoney } from '@/lib/money.tsx';
import { MECHANISM_TABS } from '@/lib/earn-view.ts';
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

const RISKS: readonly Choice<ExploreRisk>[] = [
  { value: 'all', label: 'Any protocol', short: 'Any' },
  { value: 'established', label: 'Blue chip and established', short: 'Established' },
  { value: 'blue-chip', label: 'Blue chip only', short: 'Blue chip' },
];

/** Pools take coins through these: delegations are paid by accounts, not pools. */
const MECHANISMS = MECHANISM_TABS.filter((t) => t.mechanism !== 'delegation');

function ExploreCard({ pool, onChoose }: Readonly<{ pool: ExplorePool; onChoose: ChooseProtocol | undefined }>) {
  const money = useMoney();
  const mechanism = MECHANISM_TABS.find((t) => t.mechanism === pool.mechanism);
  return (
    <PoolCard
      pool={pool}
      subtitle={`${tokensLabel(pool)} · ${pool.chainName}`}
      aside={`${money.format(pool.tvlUsd, 'compact')} deposited`}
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
  readonly sort: 'apr' | 'tvl';
}

const START: Filters = {
  kind: 'stablecoins',
  symbol: '',
  chainId: '',
  mechanism: '',
  risk: 'all',
  minTvl: '1m',
  sort: 'apr',
  priceRisk: false,
};

const SIZES: readonly Choice<ExploreMinTvl>[] = [
  { value: '1m', label: 'From $1M', short: '$1M+' },
  { value: '10m', label: 'From $10M', short: '$10M+' },
  { value: '100m', label: 'From $100M', short: '$100M+' },
];

/** Any token by its symbol: applied on Enter or with the button, cleared with the cross. */
function SymbolSearch({ value, onSearch }: Readonly<{ value: string; onSearch: (symbol: string) => void }>) {
  const [text, setText] = useState(value);
  return (
    <form
      className="flex min-w-0 items-center gap-2"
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
        placeholder="Any coin: BTC, CAKE, ARB…"
        aria-label="Token symbol"
        maxLength={20}
        className="w-full min-w-0 rounded-md border border-line bg-page px-2 py-1 text-sm text-ink placeholder:text-mute sm:w-40"
      />
      <button
        type="submit"
        className="shrink-0 rounded-md bg-strong px-2 py-1 text-xs font-medium text-ink hover:bg-edge"
      >
        Search
      </button>
      {value ? (
        <button
          type="button"
          className="shrink-0 text-xs text-mute hover:text-ink"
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

const SORTS: readonly { value: 'apr' | 'tvl'; label: string }[] = [
  { value: 'apr', label: 'Best rate' },
  { value: 'tvl', label: 'Largest pools' },
];

/** The chips of the coins the wallets hold; other coins are found with the search. */
function heldKinds(coins: readonly CoinHolding[]): ExploreKind[] {
  const keys = new Set(coins.filter((c) => !c.spam).map((c) => c.key));
  return KINDS.filter((k) =>
    k.value === 'stablecoins' ? STABLE_KEYS.some((s) => keys.has(s)) : keys.has(k.value),
  ).map((k) => k.value);
}

const STABLE_KEYS = ['usd-coin', 'tether', 'dai'];

function ExploreFilters({
  filters,
  kinds,
  networks,
  onChange,
}: Readonly<{
  filters: Filters;
  /** The chips shown: the kinds of coins held. */
  kinds: readonly ExploreKind[];
  networks: readonly { chainId: string; name: string }[];
  onChange: (next: Partial<Filters>) => void;
}>): JSX.Element {
  const [open, setOpen] = useState(false);
  const networkOptions: Choice[] = [
    { value: '', label: 'All networks', short: 'All' },
    ...networks.map((n) => ({
      value: n.chainId,
      label: n.name,
      mark: <ChainDot chainId={n.chainId} name={n.name} size="lg" />,
    })),
  ];
  const mechanisms = [
    { value: '' as const, label: 'All' },
    ...MECHANISMS.map((t) => ({ value: t.mechanism, label: t.label })),
  ];
  const changed = changedFilters(filters);
  return (
    <Card>
      <div className="space-y-3">
        {kinds.length > 0 ? (
          <Toggle
            label="Coin"
            options={KINDS.filter((k) => kinds.includes(k.value))}
            value={filters.kind}
            // Another kind of coin lives on other networks; a kind replaces a search.
            onChange={(kind) => {
              onChange({ kind, symbol: '', chainId: '' });
            }}
            className={cn('max-w-full overflow-x-auto', filters.symbol ? 'opacity-50' : '')}
          />
        ) : null}
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1 sm:flex-none">
            <SymbolSearch
              // A kind chosen clears the search box too.
              key={filters.symbol}
              value={filters.symbol}
              onSearch={(symbol) => {
                onChange({ symbol, chainId: '' });
              }}
            />
          </div>
          {/* Phones: the other filters fold behind a button that counts the ones changed. */}
          <button
            type="button"
            aria-expanded={open}
            onClick={() => {
              setOpen(!open);
            }}
            className={cn(
              'shrink-0 rounded-md border px-2.5 py-1 text-xs font-medium sm:hidden',
              changed > 0 ? 'border-accent text-accent' : 'border-line text-sub',
            )}
          >
            Filters{changed > 0 ? ` · ${String(changed)}` : ''} {open ? '▴' : '▾'}
          </button>
        </div>
        <div
          className={cn('grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center', open ? '' : 'hidden sm:flex')}
        >
          <FilterPicker
            label="Network"
            search="Search a network"
            usual={START.chainId}
            value={filters.chainId}
            options={networkOptions}
            onChange={(chainId) => {
              onChange({ chainId });
            }}
          />
          <FilterPicker
            label="How"
            usual={START.mechanism}
            value={filters.mechanism}
            options={mechanisms}
            onChange={(mechanism) => {
              onChange({ mechanism });
            }}
          />
          <FilterPicker
            label="Risk"
            usual={START.risk}
            value={filters.risk}
            options={RISKS}
            onChange={(risk) => {
              onChange({ risk });
            }}
          />
          <FilterPicker
            label="Sort"
            usual={START.sort}
            value={filters.sort}
            options={SORTS}
            onChange={(sort) => {
              onChange({ sort });
            }}
          />
          <FilterPicker
            label="Pools"
            usual={START.minTvl}
            value={filters.minTvl}
            options={SIZES}
            onChange={(minTvl) => {
              onChange({ minTvl });
            }}
          />
          <label
            className="col-span-2 flex items-center gap-2 text-xs text-sub"
            title="Pools of two tokens that can drift apart in price: you can get back less than holding them would be worth."
          >
            <input
              type="checkbox"
              checked={filters.priceRisk}
              onChange={(event) => {
                onChange({ priceRisk: event.target.checked });
              }}
              className="size-4 accent-accent"
            />
            Farms with impermanent loss
          </label>
        </div>
      </div>
    </Card>
  );
}

/** Filters set away from where Explore starts (coin and search aside: they are always in view). */
function changedFilters(filters: Filters): number {
  const keys = ['chainId', 'mechanism', 'risk', 'minTvl', 'priceRisk', 'sort'] as const;
  return keys.filter((k) => filters[k] !== START[k]).length;
}

/**
 * The search of the Ideas tab (blocks 3e-4 and 3g): the best pools for a kind of coin or any token, held or
 * not, by network, mechanism, risk accepted and pool size; farms with impermanent loss only when
 * asked. The workspace's trusted and hidden protocols apply.
 */
export function Explore({
  tenantId,
  onChoose,
}: Readonly<{ tenantId: string; onChoose: ChooseProtocol | undefined }>): JSX.Element {
  // Kept for this browser tab: coming back finds the same filters.
  const [chosen, setFilters] = usePageState<Filters>('explore-filters', START);
  // The chips are the coins held (the same request as the home page); the rest is searched.
  const loadCoins = useCallback(() => api.portfolio(tenantId, { includeHidden: 'false' }), [tenantId]);
  const kinds = heldKinds(useApiData(loadCoins, cacheKey('portfolio', tenantId, undefined, false)).data?.coins ?? []);
  // Until a chip is chosen, the first coin held (stablecoins when none).
  const kind = kinds.includes(chosen.kind) || chosen.symbol !== '' ? chosen.kind : (kinds[0] ?? 'stablecoins');
  const filters = { ...chosen, kind };
  const { symbol, chainId, mechanism, risk, minTvl, priceRisk, sort } = filters;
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
        sort,
      }),
    [tenantId, kind, symbol, chainId, mechanism, risk, minTvl, priceRisk, sort],
  );
  const explore = useApiData(
    load,
    cacheKey('explore', tenantId, kind, symbol, chainId, mechanism, risk, minTvl, String(priceRisk), sort),
  );
  const reload = explore.reload;
  const choose: ChooseProtocol | undefined = onChoose
    ? async (protocol, choice) => {
        await onChoose(protocol, choice);
        await reload();
      }
    : undefined;
  return (
    <section className="space-y-4">
      <SectionTitle
        title="Find a pool"
        hint="The best pools for a kind of coin, or for any token you search, held or not. Information, not advice."
      />
      <ExploreFilters
        filters={filters}
        kinds={kinds}
        networks={explore.data?.networks ?? []}
        onChange={(next) => {
          setFilters({ ...filters, ...next });
        }}
      />
      <RefreshError requests={[explore]} />
      {explore.data === undefined && explore.error === undefined ? <p className="text-sm text-mute">Loading…</p> : null}
      {explore.data?.pools.length === 0 ? <Empty>No pool of this kind with these filters.</Empty> : null}
      <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {(explore.data?.pools ?? []).map((pool) => (
          <ExploreCard key={poolKey(pool)} pool={pool} onChoose={choose} />
        ))}
      </div>
      <Campaigns campaigns={explore.data?.campaigns ?? []} />
    </section>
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
      <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {campaigns.map((c) => (
          <CampaignCard key={c.id} campaign={c} now={now} />
        ))}
      </div>
    </section>
  );
}
