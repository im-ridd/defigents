import type { ExplorePool, IncentiveCampaign, ProtocolChoice, YieldSuggestion } from '@defigents/api-contract';
import type { JSX } from 'react';
import { ListTable, ListTableFold, type ColumnTitle } from '@/components/list-table.tsx';
import { TokenLogo } from '@/components/token-logo.tsx';
import { mechanismTab } from '@/lib/earn-view.ts';
import { formatPercent, plural } from '@/lib/format.ts';
import { useMoney, type Money } from '@/lib/money.tsx';
import {
  cautionsOf,
  depositTokens,
  endsLine,
  heldText,
  rewardPart,
  riskLabel,
  stepFirst,
  stepShort,
  tokensLabel,
} from '@/lib/pool-view.ts';

/** Changes the workspace's choice on a protocol (null forgets it); absent for viewers. */
export type ChooseProtocol = (protocol: string, choice: ProtocolChoice | null) => Promise<void>;

/** Without room for every column, how it earns and the average wait inside the row. */
const COLUMNS =
  '@xl:grid-cols-[minmax(0,1fr)_10rem_9rem_0.75rem] @4xl:grid-cols-[minmax(0,1fr)_9rem_12rem_8rem_9rem_0.75rem]';
const WIDE = 'hidden @4xl:block';

const head = (how: string, average: string, rate: string): readonly ColumnTitle[] => [
  { label: 'Protocol' },
  { label: how, align: 'left', className: WIDE },
  { label: 'Risk', align: 'left' },
  { label: average, className: WIDE },
  { label: rate },
];
const POOL_HEAD = head('How', '30-day average', 'Rate now');
const CAMPAIGN_HEAD = head('Paid in', 'Ends', 'Extra rate');

/** Opens in a new tab. */
function ExternalIcon(): JSX.Element {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-3" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="M6 3H3.5A1.5 1.5 0 0 0 2 4.5v8A1.5 1.5 0 0 0 3.5 14h8a1.5 1.5 0 0 0 1.5-1.5V10" />
      <path d="M9 2h5v5M14 2 7.5 8.5" />
    </svg>
  );
}

function External({ href, children }: Readonly<{ href: string; children: string }>): JSX.Element {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 font-medium text-accent hover:text-ink"
    >
      {children} <ExternalIcon />
    </a>
  );
}

/** How far the protocol can be trusted and how many cautions there are, amber when there are any. */
function Risk({ pool, notes }: Readonly<{ pool: Pick<ExplorePool, 'tier' | 'trusted'>; notes: number }>): JSX.Element {
  return (
    <>
      <span className="text-sub">{riskLabel(pool)}</span>
      {notes > 0 ? <span className="text-warn"> · {plural(notes, 'note')}</span> : null}
    </>
  );
}

interface RowFact {
  readonly label: string;
  readonly value: string;
  /** Only where its column is not there. */
  readonly folded?: boolean;
}

function RowFacts({ facts }: Readonly<{ facts: readonly RowFact[] }>): JSX.Element {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 @xl:grid-cols-4">
      {facts.map((fact) => (
        <div key={fact.label} className={fact.folded === true ? '@4xl:hidden' : ''}>
          <dt className="text-xs text-mute">{fact.label}</dt>
          <dd className="tabular-nums text-ink">{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Cautions({ notes }: Readonly<{ notes: readonly string[] }>): JSX.Element | null {
  if (notes.length === 0) return null;
  return (
    <ul className="space-y-1 text-warn">
      {notes.map((note) => (
        <li key={note}>⚠ {note}</li>
      ))}
    </ul>
  );
}

/** The choices on the protocol, for every one of its ideas. */
function Choose({ pool, onChoose }: Readonly<{ pool: ExplorePool; onChoose: ChooseProtocol }>): JSX.Element {
  const link = 'text-mute hover:text-ink';
  return (
    <span className="ml-auto flex gap-4">
      {pool.tier === 'emerging' && !pool.trusted ? (
        <button
          type="button"
          className={link}
          title={`Trust ${pool.protocolName}: its ideas lose the warnings`}
          onClick={() => void onChoose(pool.protocol, 'trusted')}
        >
          Trust {pool.protocolName}
        </button>
      ) : null}
      <button
        type="button"
        className={link}
        title={`Hide every idea on ${pool.protocolName}`}
        onClick={() => void onChoose(pool.protocol, 'hidden')}
      >
        Hide {pool.protocolName}
      </button>
    </span>
  );
}

const isIdea = (pool: ExplorePool | YieldSuggestion): pool is YieldSuggestion => 'yearlyUsd' in pool;

function poolFacts(pool: ExplorePool | YieldSuggestion, money: Money): RowFact[] {
  const tokens = depositTokens(pool);
  const rewards = rewardPart(pool);
  return [
    { label: 'How', value: mechanismTab(pool.mechanism)?.label ?? pool.mechanism, folded: true },
    { label: '30-day average', value: pool.apyMean30d === null ? 'Not known' : formatPercent(pool.apyMean30d) },
    ...(isIdea(pool) ? [{ label: 'Your amount', value: `${money.format(pool.heldUsd)} (${heldText(pool)})` }] : []),
    { label: 'Deposited in the pool', value: money.format(pool.tvlUsd, 'compact') },
    ...(tokens.length > 1 ? [{ label: 'You deposit', value: `${tokens.join(' and ')}, in the pool's ratio` }] : []),
    ...(rewards === null ? [] : [{ label: 'Paid as rewards', value: rewards }]),
  ];
}

/**
 * Everything else, on request: the figures behind the rate, the step needed first, every caution, and where
 * to look before depositing: the pool's page, then the pool on the protocol's own app when known (ADR 0036),
 * else the protocol's site.
 */
function PoolDetails({
  pool,
  onChoose,
}: Readonly<{ pool: ExplorePool | YieldSuggestion; onChoose: ChooseProtocol | undefined }>): JSX.Element {
  const money = useMoney();
  const step = isIdea(pool) ? stepFirst(pool) : null;
  const protocol = pool.depositUrl ?? pool.protocolUrl;
  return (
    <div className="space-y-3">
      <RowFacts facts={poolFacts(pool, money)} />
      {step === null ? null : <p className="text-sub">First: {step}</p>}
      <Cautions notes={cautionsOf(pool)} />
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {pool.poolUrl === null ? null : <External href={pool.poolUrl}>View pool</External>}
        {protocol === null ? null : (
          <External
            href={protocol}
          >{`${pool.depositUrl === null ? 'Open' : 'Deposit on'} ${pool.protocolName}`}</External>
        )}
        {onChoose ? <Choose pool={pool} onChoose={onChoose} /> : null}
      </div>
    </div>
  );
}

/** The coin's logo, the protocol, then the coin and the network; the risk too where it has no column. */
function Protocol({
  pool,
  symbol,
  where,
  notes,
}: Readonly<{
  pool: Pick<ExplorePool, 'logoUrl' | 'protocolName' | 'tier' | 'trusted'>;
  symbol: string | null;
  where: string;
  notes: number;
}>): JSX.Element {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <TokenLogo url={pool.logoUrl} symbol={symbol} />
      <div className="min-w-0">
        <span className="block truncate font-medium text-ink">{pool.protocolName}</span>
        <span className="block text-xs text-mute">{where}</span>
        <span className="block text-xs @xl:hidden">
          <Risk pool={pool} notes={notes} />
        </span>
      </div>
    </div>
  );
}

/** The rate, white: it is a promise, not something earned. */
function Rate({ value, under }: Readonly<{ value: string; under: string }>): JSX.Element {
  return (
    <div className="text-right tabular-nums">
      <div className="text-base font-medium text-ink">{value}</div>
      <div className="text-xs text-mute">{under}</div>
    </div>
  );
}

function PoolRow({
  pool,
  onChoose,
}: Readonly<{ pool: ExplorePool | YieldSuggestion; onChoose: ChooseProtocol | undefined }>): JSX.Element {
  const money = useMoney();
  const idea = isIdea(pool) ? pool : null;
  const notes = cautionsOf(pool).length;
  const where = [tokensLabel(pool, idea?.symbol ?? null), pool.chainName, idea && stepShort(idea)].filter(Boolean);
  return (
    <ListTableFold
      columns={COLUMNS}
      label={`${pool.protocolName}, ${where.join(', ')}`}
      details={<PoolDetails pool={pool} onChoose={onChoose} />}
    >
      <Protocol pool={pool} symbol={pool.tokenSymbol} where={where.join(' · ')} notes={notes} />
      <span className={`${WIDE} text-sub`}>{mechanismTab(pool.mechanism)?.label}</span>
      <span className="hidden @xl:block">
        <Risk pool={pool} notes={notes} />
      </span>
      <span className={`${WIDE} text-right tabular-nums text-sub`}>
        {pool.apyMean30d === null ? '—' : formatPercent(pool.apyMean30d)}
      </span>
      <Rate
        value={formatPercent(pool.apy)}
        under={idea ? `≈ ${money.format(idea.yearlyUsd)} a year` : `${money.format(pool.tvlUsd, 'compact')} deposited`}
      />
    </ListTableFold>
  );
}

/** One pool can be an idea for two coins, and a protocol can have two pools of the same token. */
const keyOf = (pool: ExplorePool | YieldSuggestion): string =>
  isIdea(pool) ? `${pool.coinKey}|${pool.poolId}` : pool.poolId;

/**
 * Pools as a table: protocol, coin and network, how they earn, the risk, the average and today's rate.
 * For a coin held also what to do first and what a year would bring; opened, the rest.
 */
export function PoolRows({
  pools,
  onChoose,
}: Readonly<{
  pools: readonly (ExplorePool | YieldSuggestion)[];
  onChoose?: ChooseProtocol | undefined;
}>): JSX.Element {
  return (
    <ListTable columns={COLUMNS} head={POOL_HEAD}>
      {pools.map((pool) => (
        <PoolRow key={keyOf(pool)} pool={pool} onChoose={onChoose} />
      ))}
    </ListTable>
  );
}

function CampaignDetails({ campaign: c }: Readonly<{ campaign: IncentiveCampaign }>): JSX.Element {
  const money = useMoney();
  return (
    <div className="space-y-3">
      <p className="text-sub">{c.name}</p>
      <RowFacts
        facts={[
          { label: 'Paid in', value: c.rewardSymbols.join(', '), folded: true },
          ...(c.nativeApr === null ? [] : [{ label: "The pool's own rate", value: formatPercent(c.nativeApr) }]),
          { label: 'Deposited in the pool', value: money.format(c.tvlUsd, 'compact') },
        ]}
      />
      <Cautions notes={c.warnings} />
      {c.url === null ? null : <External href={c.url}>Open the campaign</External>}
    </div>
  );
}

function CampaignRow({ campaign: c, now }: Readonly<{ campaign: IncentiveCampaign; now: number }>): JSX.Element {
  const ends = endsLine(c.endsAt, now);
  return (
    <ListTableFold
      columns={COLUMNS}
      label={`${c.protocolName}, ${c.tokenSymbol}, ${c.chainName}`}
      details={<CampaignDetails campaign={c} />}
    >
      <Protocol pool={c} symbol={c.tokenSymbol} where={`${c.tokenSymbol} · ${c.chainName}`} notes={c.warnings.length} />
      <span className={`${WIDE} truncate text-sub`}>{c.rewardSymbols.join(', ')}</span>
      <span className="hidden @xl:block">
        <Risk pool={c} notes={c.warnings.length} />
      </span>
      <span className={`${WIDE} text-right text-sub`}>{ends}</span>
      <div className="text-right tabular-nums">
        <div className="text-base font-medium text-ink">+{formatPercent(c.apr)}</div>
        <div className="text-xs text-mute @4xl:hidden">{ends}</div>
      </div>
    </ListTableFold>
  );
}

/** Incentive campaigns (block 3h): what they pay on top of a pool's own rate, in what, and until when. */
export function CampaignRows({
  campaigns,
  now,
}: Readonly<{ campaigns: readonly IncentiveCampaign[]; now: number }>): JSX.Element {
  return (
    <ListTable columns={COLUMNS} head={CAMPAIGN_HEAD}>
      {campaigns.map((c) => (
        <CampaignRow key={c.id} campaign={c} now={now} />
      ))}
    </ListTable>
  );
}
