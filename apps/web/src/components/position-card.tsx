import type { PositionRoleView, PositionView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { Card } from '@/components/ui.tsx';
import { formatAmount, formatDate, formatPercent } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';

const ROLE_LABEL: Readonly<Record<PositionRoleView, string>> = {
  staked: 'Staked',
  'delegated-out': 'Delegated to others',
  'delegated-in': 'Received from others',
  unclaimed: 'Rewards to claim',
  unstaking: 'Unstaking',
  supplied: 'Supplied',
  borrowed: 'Borrowed',
};

/** Below 1 the position can be liquidated: red under 1.1, amber under 1.5. */
function healthTone(factor: number): string {
  if (factor < 1.1) return 'text-red-300';
  return factor < 1.5 ? 'text-amber-300' : 'text-emerald-300';
}

/** How a chain's own staking speaks: Steem/Hive Power, Cosmos validators, THORChain nodes. */
interface Wording {
  readonly staked: string;
  readonly next: string;
  /** What the counterparties are, singular and plural; `@` before account names. */
  readonly entries: readonly [string, string];
  readonly at: string;
  readonly yieldLabel: string;
  readonly note: string | null;
}

const LOAN_NOTE =
  'What the deposits earn minus what the loan costs, on what is yours after the debt. The yield a token carries by itself (staked SOL or ETH, JLP) may not be counted.';

const DEFAULT_WORDING: Wording = {
  staked: 'Staked',
  next: 'Next change',
  entries: ['account', 'accounts'],
  at: '',
  yieldLabel: 'Yearly return',
  note: null,
};
/** Steem/Hive Power: its rate is the chain's base yield, without curation or paid delegations. */
const POWER_WORDING: Wording = {
  staked: 'Own',
  next: 'Power down',
  entries: ['account', 'accounts'],
  at: '@',
  yieldLabel: 'Base staking yield',
  note: 'What power earns by itself from the chain’s inflation, without curating or delegating.',
};
const VALIDATOR_WORDING: Wording = {
  staked: 'Staked',
  next: 'Unbonding',
  entries: ['validator', 'validators'],
  at: '',
  yieldLabel: 'Staking yield',
  note: 'The chain’s rate before the validator’s commission (usually 5–10% of the rewards).',
};
/** Solana's DEXs: the rate is the pace of one day, and says nothing of the prices. */
const POOL_WORDING: Wording = {
  ...DEFAULT_WORDING,
  yieldLabel: 'Yearly return from fees',
  note: 'At the pace of the last 24 hours. What the two tokens gain or lose in price is not counted.',
};
const WORDING: Readonly<Record<string, Wording>> = {
  'orca-dex': POOL_WORDING,
  'raydium-amm': POOL_WORDING,
  'meteora-dlmm': POOL_WORDING,
  'steem-power': POWER_WORDING,
  'hive-power': POWER_WORDING,
  'cosmos-staking': VALIDATOR_WORDING,
  'cro-staking': VALIDATOR_WORDING,
  'thor-bond': { ...DEFAULT_WORDING, staked: 'Bonded', entries: ['node', 'nodes'] },
  'tron-staking': {
    ...DEFAULT_WORDING,
    next: 'Unstaking',
    entries: ['representative voted', 'representatives voted'],
    yieldLabel: 'Staking yield',
    note: 'The chain’s voting and block rewards before the representative’s share (usually 0–20%).',
  },
  'solana-staking': {
    ...DEFAULT_WORDING,
    entries: ['validator', 'validators'],
    yieldLabel: 'Staking yield',
    note: 'The chain’s inflation paid to stakers, before the validator’s commission (usually 0–10%).',
  },
  'ton-staking': {
    ...DEFAULT_WORDING,
    entries: ['pool', 'pools'],
    yieldLabel: 'Staking yield',
    note: 'The rate of your pools, from their last rounds (TonAPI).',
  },
};

function lineLabel(role: PositionRoleView, position: PositionView, wording: Wording): string {
  if (role === 'staked') return wording.staked;
  // In a pool they are fees, with or without rewards.
  if (role === 'unclaimed' && position.kind === 'liquidity') return 'To collect';
  return ROLE_LABEL[role];
}

/** Nothing earned is not good news: a pool position out of its price range, for one. */
function returnTone(rate: number): string {
  if (rate === 0) return 'text-zinc-400';
  return rate < 0 ? 'text-red-300' : 'text-emerald-300';
}

/** A line's rate: what it earns, or on a loan what it costs. */
function LineRate({ role, apy }: Readonly<{ role: PositionRoleView; apy: string }>): JSX.Element {
  return role === 'borrowed' ? (
    <span className="ml-2 text-xs text-amber-300">costs {formatPercent(apy)}</span>
  ) : (
    <span className={`ml-2 text-xs ${returnTone(Number(apy))}`}>{formatPercent(apy)}</span>
  );
}

/** The yearly return of the position; with a loan, what is left after its cost. */
function YearlyReturn({
  position,
  wording,
}: Readonly<{ position: PositionView; wording: Wording }>): JSX.Element | null {
  const loan = position.lines.some((l) => l.role === 'borrowed');
  if (position.apy === null) {
    return loan ? (
      <p className="text-xs text-zinc-500">
        No yearly return: the rate of a deposit or the cost of a loan here is not known.
      </p>
    ) : null;
  }
  const note = loan ? LOAN_NOTE : wording.note;
  return (
    <>
      <div className="flex items-baseline justify-between gap-4">
        <dt className="text-zinc-400">{loan ? 'Yearly return after the loan' : wording.yieldLabel}</dt>
        <dd className={`text-right font-medium tabular-nums ${returnTone(Number(position.apy))}`}>
          {formatPercent(position.apy)} APR
        </dd>
      </div>
      {note === null ? null : <p className="text-xs text-zinc-500">{note}</p>}
    </>
  );
}

const shown = (a: { amount: string; symbol: string | null }): string =>
  `${formatAmount(a.amount)} ${a.symbol ?? ''}`.trim();

/**
 * A position: own, delegated and received power, the yearly return of paid delegations, rewards to
 * claim, power down in progress; supplied and borrowed with the health factor for loans.
 */
export function PositionCard({
  position,
  delegations = true,
}: Readonly<{
  position: PositionView;
  /** False on the Staking tab: the accounts delegated to are listed on the Delegations tab. */
  delegations?: boolean;
}>): JSX.Element {
  const money = useMoney();
  const { next } = position;
  const wording = WORDING[position.protocol] ?? DEFAULT_WORDING;
  const delegatedOut = position.lines.some((l) => l.role === 'delegated-out');
  const entries = delegations || !delegatedOut ? position.entries : [];
  return (
    <Card title={position.label} description={`${position.chainName} · ${position.walletLabel}`}>
      <dl className="space-y-2 text-sm">
        {position.lines.map((line, i) => (
          <div key={`${line.role}-${line.assetId}-${String(i)}`} className="flex items-baseline justify-between gap-4">
            <dt className="text-zinc-400">{lineLabel(line.role, position, wording)}</dt>
            <dd className="text-right tabular-nums text-zinc-100">
              {shown(line)}
              {line.valueUsd === null ? null : (
                <span className="ml-2 text-xs text-zinc-500">{money.format(line.valueUsd)}</span>
              )}
              {line.apy === null ? null : <LineRate role={line.role} apy={line.apy} />}
            </dd>
          </div>
        ))}
        {entries.flatMap((e) =>
          e.apr === null
            ? []
            : [
                <div key={`apr-${e.name}`} className="flex items-baseline justify-between gap-4">
                  <dt className="min-w-0 truncate text-zinc-400">
                    Return from {wording.at}
                    {e.name}
                  </dt>
                  <dd className="shrink-0 text-right tabular-nums text-emerald-300">{formatPercent(e.apr)} APR</dd>
                </div>,
              ],
        )}
        <YearlyReturn position={position} wording={wording} />
        {position.health ? (
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-zinc-400">Health factor</dt>
            <dd
              className={`text-right tabular-nums ${position.health.factor === null ? 'text-zinc-100' : healthTone(Number(position.health.factor))}`}
            >
              {position.health.factor ?? 'No debt'}
            </dd>
          </div>
        ) : null}
        {next ? (
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-zinc-400">{wording.next}</dt>
            <dd className="text-right tabular-nums text-zinc-100">
              {shown(next)} <span className="text-xs text-zinc-500">next on {formatDate(next.at)}</span>
            </dd>
          </div>
        ) : null}
      </dl>
      {entries.length > 0 ? (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer text-zinc-400">
            {delegatedOut ? 'Delegated to ' : ''}
            {entries.length} {entries.length === 1 ? wording.entries[0] : wording.entries[1]}
          </summary>
          <ul className="mt-2 space-y-1">
            {entries.map((e) => (
              <li key={e.name} className="flex justify-between gap-4 tabular-nums">
                {/* min-w-0: a long validator address is cut, instead of widening the card on phones. */}
                <span className="min-w-0 truncate text-zinc-300">
                  {wording.at}
                  {e.name}
                </span>
                <span className="shrink-0 text-zinc-100">{shown(e)}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <p className="mt-4 text-xs text-zinc-500">Updated {formatDate(position.updatedAt)}</p>
    </Card>
  );
}
