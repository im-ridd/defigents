import type { ExplorePool, ProtocolChoice, ProtocolTier, YieldSuggestion } from '@defigents/api-contract';
import { useState, type JSX, type ReactNode } from 'react';
import { CardLogo } from '@/components/earn/card-logo.tsx';
import { Badge, cn } from '@/components/ui.tsx';
import { formatAmount, formatPercent } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';

/** Changes the workspace's choice on a protocol (null forgets it); absent for viewers. */
export type ChooseProtocol = (protocol: string, choice: ProtocolChoice | null) => Promise<void>;

const TIERS: Readonly<Record<ProtocolTier, { label: string; tone: 'good' | 'neutral' | 'warn'; edge: string }>> = {
  'blue-chip': { label: 'Blue chip', tone: 'good', edge: 'border-l-emerald-400/70' },
  established: { label: 'Established', tone: 'neutral', edge: 'border-l-zinc-500' },
  emerging: { label: 'Emerging', tone: 'warn', edge: 'border-l-amber-400/80' },
};

/** "4.43% in BOLD, CRV" when part of the rate comes as reward tokens. */
function rewardPart(s: ExplorePool): string | null {
  if (s.apyReward === null || Number(s.apyReward) === 0) return null;
  const tokens = s.rewardSymbols.length > 0 ? s.rewardSymbols.join(', ') : 'reward tokens';
  return `${formatPercent(s.apyReward)} in ${tokens}`;
}

/**
 * The tokens to deposit: both of a liquidity pool ("USDC + WETH"), else the one the pool takes.
 * `fallback` names the coin when the pool's token has no known symbol.
 */
export function tokensLabel(s: ExplorePool, fallback: string | null = null): string {
  const tokens = depositTokens(s);
  if (tokens.length > 1) return tokens.join(' + ');
  return s.tokenSymbol ?? fallback ?? '?';
}

/** The distinct tokens of a pool (some markets list the same token twice). */
const depositTokens = (s: ExplorePool): string[] => [...new Set(s.poolTokens)];

/** What has to happen first, in full: nothing, a bridge, or a swap to the other stablecoin. */
function stepFirst(s: YieldSuggestion): string | null {
  if (s.distance === 'other-network') return `Bridge from ${s.heldChainNames.join(', ')}`;
  if (s.distance === 'similar-coin') return `Swap ${s.symbol ?? '?'} to ${s.tokenSymbol ?? '?'}`;
  return null;
}

/** The same step in two words, for the closed card. */
function stepShort(s: YieldSuggestion): string | null {
  if (s.distance === 'other-network') return 'needs a bridge';
  if (s.distance === 'similar-coin') return 'needs a swap';
  return null;
}

function held(s: YieldSuggestion): string {
  const where = s.distance === 'same-network' ? ` on ${s.chainName}` : '';
  return `${formatAmount(s.heldAmount)} ${s.symbol ?? ''}${where}`;
}

function TierBadge({ pool: s }: Readonly<{ pool: ExplorePool }>): JSX.Element {
  if (s.trusted) return <Badge tone="good">Trusted by you</Badge>;
  const tier = TIERS[s.tier];
  return <Badge tone={tier.tone}>{tier.label}</Badge>;
}

const external = 'inline-flex items-center gap-1 font-medium text-emerald-300 hover:text-emerald-200';

/** Opens in a new tab. */
export function ExternalIcon(): JSX.Element {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-3" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="M6 3H3.5A1.5 1.5 0 0 0 2 4.5v8A1.5 1.5 0 0 0 3.5 14h8a1.5 1.5 0 0 0 1.5-1.5V10" />
      <path d="M9 2h5v5M14 2 7.5 8.5" />
    </svg>
  );
}

function Chevron({ open }: Readonly<{ open: boolean }>): JSX.Element {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className={cn('size-3 transition', open && 'rotate-180')}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path d="m4 6 4 4 4-4" />
    </svg>
  );
}

/**
 * Where to look before depositing, in a new tab: the pool's page, then the pool on the protocol's
 * own app when known (ADR 0036), else the protocol's site.
 */
function Links({ pool: s }: Readonly<{ pool: ExplorePool }>): JSX.Element {
  const protocol = s.depositUrl ?? s.protocolUrl;
  return (
    <>
      {s.poolUrl ? (
        <a href={s.poolUrl} target="_blank" rel="noopener noreferrer" className={external}>
          View pool <ExternalIcon />
        </a>
      ) : null}
      {protocol ? (
        <a href={protocol} target="_blank" rel="noopener noreferrer" className={external}>
          {s.depositUrl ? 'Deposit on' : 'Open'} {s.protocolName} <ExternalIcon />
        </a>
      ) : null}
    </>
  );
}

function Actions({ pool: s, onChoose }: Readonly<{ pool: ExplorePool; onChoose: ChooseProtocol }>): JSX.Element {
  const link = 'text-zinc-500 hover:text-zinc-200';
  return (
    <span className="ml-auto flex gap-3">
      {s.tier === 'emerging' && !s.trusted ? (
        <button
          type="button"
          className={link}
          title={`Trust ${s.protocolName}: its ideas lose the warnings`}
          onClick={() => void onChoose(s.protocol, 'trusted')}
        >
          Trust
        </button>
      ) : null}
      <button
        type="button"
        className={link}
        title={`Hide every idea on ${s.protocolName}`}
        onClick={() => void onChoose(s.protocol, 'hidden')}
      >
        Hide
      </button>
    </span>
  );
}

function Fact({ label, children }: Readonly<{ label: string; children: string }>): JSX.Element {
  return (
    <div>
      <dt className="text-zinc-500">{label}</dt>
      <dd className="tabular-nums text-zinc-200">{children}</dd>
    </div>
  );
}

/** Everything else, on request: the figures behind the rate, the step, the cautions, links and choices. */
function Details({
  pool: s,
  cautions,
  facts,
  step,
  onChoose,
}: Readonly<{
  pool: ExplorePool;
  cautions: readonly string[];
  facts: ReactNode;
  step: string | null;
  onChoose: ChooseProtocol | undefined;
}>) {
  const money = useMoney();
  const rewards = rewardPart(s);
  return (
    <div className="space-y-3 border-t border-zinc-800 px-3 py-3 text-xs">
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
        <Fact label="30-day average">{s.apyMean30d === null ? 'Not known' : formatPercent(s.apyMean30d)}</Fact>
        <Fact label="Deposited in the pool">{money.format(s.tvlUsd, 'compact')}</Fact>
        {depositTokens(s).length > 1 ? (
          <Fact label="You deposit">{`${depositTokens(s).join(' and ')}, in the pool's ratio`}</Fact>
        ) : null}
        {facts}
        {rewards ? <Fact label="Paid as rewards">{rewards}</Fact> : null}
      </dl>
      {step ? <p className="text-zinc-300">First: {step}</p> : null}
      {cautions.length > 0 ? (
        <ul className="space-y-1 text-amber-200/90">
          {cautions.map((c) => (
            <li key={c}>⚠ {c}</li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Links pool={s} />
        {onChoose ? <Actions pool={s} onChoose={onChoose} /> : null}
      </div>
    </div>
  );
}

export interface PoolCardProps {
  readonly pool: ExplorePool;
  /** Token, network and what to do first, on one line. */
  readonly subtitle: string;
  /** Under the rate: what a year brings, or the pool's size. */
  readonly aside: string;
  /** More figures in the details. */
  readonly facts?: ReactNode;
  /** The step needed first, in full. */
  readonly step?: string | null | undefined;
  readonly onChoose?: ChooseProtocol | undefined;
  /** Shown where pools of every mechanism sit together. */
  readonly mechanism?: { label: string; accent: string } | undefined;
}

/**
 * A pool, closed: protocol, token and network, today's rate and one more figure, the risk tier and
 * how many cautions. Opened: the figures behind the rate, the step needed first, every caution,
 * links to look at it before depositing, and the choices on the protocol.
 */
export function PoolCard({
  pool: s,
  subtitle,
  aside,
  facts,
  step = null,
  onChoose,
  mechanism,
}: PoolCardProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const cautions = [...s.rateNotes, ...s.warnings];
  return (
    <article
      className={cn(
        'relative isolate overflow-hidden rounded-xl border border-l-2 border-zinc-800 bg-zinc-950/50',
        TIERS[s.tier].edge,
      )}
    >
      <CardLogo url={s.logoUrl} />
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
        className="block w-full rounded-xl p-3 text-left hover:bg-zinc-900/60"
      >
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="flex items-center gap-2 font-semibold text-zinc-50">
              {mechanism ? (
                <span aria-hidden title={mechanism.label} className={cn('size-2 rounded-full', mechanism.accent)} />
              ) : null}
              <span className="truncate">{s.protocolName}</span>
            </span>
            <span className="block truncate text-xs text-zinc-400">{subtitle}</span>
          </span>
          <span className="shrink-0 text-right">
            <span className="block text-lg leading-6 font-semibold tabular-nums text-emerald-300">
              {formatPercent(s.apy)}
            </span>
            <span className="block text-[11px] text-zinc-500">{aside}</span>
          </span>
        </span>
        <span className="mt-2 flex items-center gap-2 text-[11px]">
          <TierBadge pool={s} />
          {cautions.length > 0 ? (
            <span className="text-amber-300/90">
              ⚠ {cautions.length === 1 ? '1 note' : `${String(cautions.length)} notes`}
            </span>
          ) : null}
          <span className="ml-auto flex items-center gap-1 text-zinc-500">
            {open ? 'Less' : 'Details'} <Chevron open={open} />
          </span>
        </span>
      </button>
      {open ? <Details pool={s} cautions={cautions} facts={facts} step={step ?? null} onChoose={onChoose} /> : null}
    </article>
  );
}

/** An idea for a coin held: the pool, what to do first, and what it would bring on what is held. */
export function IdeaCard({
  suggestion: s,
  onChoose,
  mechanism,
}: Readonly<{
  suggestion: YieldSuggestion;
  onChoose?: ChooseProtocol | undefined;
  mechanism?: { label: string; accent: string } | undefined;
}>): JSX.Element {
  const money = useMoney();
  return (
    <PoolCard
      pool={s}
      subtitle={[tokensLabel(s, s.symbol), s.chainName, stepShort(s)].filter(Boolean).join(' · ')}
      aside={`≈ ${money.format(s.yearlyUsd)} a year`}
      facts={<Fact label="Your amount">{`${money.format(s.heldUsd)} (${held(s)})`}</Fact>}
      step={stepFirst(s)}
      onChoose={onChoose}
      mechanism={mechanism}
    />
  );
}

/** React keys: the provider's pool id (a protocol can have two pools of the same token on a network). */
export const ideaKey = (s: YieldSuggestion): string => `${s.coinKey}|${s.poolId}`;

export const poolKey = (s: ExplorePool): string => s.poolId;
