import type {
  ProtocolChoice,
  ProtocolPreference,
  ProtocolTier,
  SuggestionDistance,
  YieldSuggestion,
} from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Badge, Card, Toggle } from '@/components/ui.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { formatAmount, formatPercent, formatUsd } from '@/lib/format.ts';

type Filter = 'all' | SuggestionDistance;

const FILTERS: readonly { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'same-network', label: 'Your networks' },
  { value: 'other-network', label: 'Other networks' },
  { value: 'similar-coin', label: 'Similar coins' },
];

const TIERS: Readonly<Record<ProtocolTier, { label: string; tone: 'good' | 'neutral' | 'warn' }>> = {
  'blue-chip': { label: 'Blue chip', tone: 'good' },
  established: { label: 'Established', tone: 'neutral' },
  emerging: { label: 'Emerging', tone: 'warn' },
};

/** Changes the workspace's choice on a protocol (null forgets it); absent for viewers. */
export type ChooseProtocol = (protocol: string, choice: ProtocolChoice | null) => Promise<void>;

/** Rate split into base and rewards when both are known ("4.1% + 1.3% rewards"). */
function rateParts(s: YieldSuggestion): string | null {
  if (s.apyReward === null || Number(s.apyReward) === 0) return null;
  return `${formatPercent(s.apyBase ?? '0')} + ${formatPercent(s.apyReward)} in reward tokens`;
}

/** What has to happen first: nothing, a bridge, or a swap to the other stablecoin. */
function stepFirst(s: YieldSuggestion): string | null {
  if (s.distance === 'other-network') return `Bridge from ${s.heldChainNames.join(', ')}`;
  if (s.distance === 'similar-coin') return `Swap ${s.symbol ?? '?'} to ${s.tokenSymbol ?? '?'}`;
  return null;
}

function heldLine(s: YieldSuggestion): string {
  const where = s.distance === 'same-network' ? ` on ${s.chainName}` : '';
  return `You hold ${formatAmount(s.heldAmount)} ${s.symbol ?? ''}${where} (${formatUsd(s.heldUsd)})`;
}

function TierBadge({ suggestion: s }: Readonly<{ suggestion: YieldSuggestion }>): JSX.Element {
  if (s.trusted) return <Badge tone="good">Trusted by you</Badge>;
  const tier = TIERS[s.tier];
  return <Badge tone={tier.tone}>{tier.label}</Badge>;
}

function RowActions({
  suggestion: s,
  onChoose,
}: Readonly<{ suggestion: YieldSuggestion; onChoose: ChooseProtocol }>): JSX.Element {
  const link = 'text-xs text-zinc-500 hover:text-zinc-200';
  return (
    <p className="mt-1 flex gap-3">
      {s.tier === 'emerging' && !s.trusted ? (
        <button type="button" className={link} onClick={() => void onChoose(s.protocol, 'trusted')}>
          Trust {s.protocolName}
        </button>
      ) : null}
      <button type="button" className={link} onClick={() => void onChoose(s.protocol, 'hidden')}>
        Hide {s.protocolName}
      </button>
    </p>
  );
}

function SuggestionRow({
  suggestion: s,
  onChoose,
}: Readonly<{ suggestion: YieldSuggestion; onChoose: ChooseProtocol | undefined }>): JSX.Element {
  const parts = rateParts(s);
  const step = stepFirst(s);
  const token = s.tokenSymbol ?? s.symbol ?? '?';
  return (
    <li className="flex items-start justify-between gap-4 border-t border-zinc-800 py-3 first:border-t-0">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 font-medium text-zinc-100">
          <span className="truncate">
            {token} on {s.protocolName}
          </span>
          <TierBadge suggestion={s} />
        </p>
        <p className="text-xs text-zinc-500">
          {s.chainName} · {s.poolSymbol} pool · {formatUsd(s.tvlUsd, true)} deposited
        </p>
        <p className="text-xs text-zinc-500">{heldLine(s)}</p>
        {step ? (
          <p className="mt-1">
            <Badge>{step}</Badge>
          </p>
        ) : null}
        {s.warnings.map((w) => (
          <p key={w} className="mt-1 text-xs text-amber-300/90">
            ⚠ {w}
          </p>
        ))}
        {onChoose ? <RowActions suggestion={s} onChoose={onChoose} /> : null}
      </div>
      <div className="shrink-0 text-right">
        <p className="font-medium tabular-nums text-emerald-300">{formatPercent(s.apy)} APR</p>
        <p className="text-xs tabular-nums text-zinc-400">about {formatUsd(s.yearlyUsd)} a year</p>
        {parts ? <p className="text-xs text-zinc-500">{parts}</p> : null}
      </div>
    </li>
  );
}

/** The protocols trusted or hidden, each with a way back. */
function Choices({
  preferences,
  onChoose,
}: Readonly<{ preferences: readonly ProtocolPreference[]; onChoose: ChooseProtocol | undefined }>): JSX.Element | null {
  const [open, setOpen] = useState(false);
  if (preferences.length === 0) return null;
  const hidden = preferences.filter((p) => p.choice === 'hidden').length;
  const trusted = preferences.length - hidden;
  const summary = [hidden > 0 ? `${String(hidden)} hidden` : '', trusted > 0 ? `${String(trusted)} trusted` : '']
    .filter(Boolean)
    .join(', ');
  return (
    <div className="mt-4 text-xs text-zinc-500">
      <button
        type="button"
        className="hover:text-zinc-300"
        onClick={() => {
          setOpen(!open);
        }}
      >
        Protocols: {summary} · {open ? 'Close' : 'Manage'}
      </button>
      {open ? (
        <ul className="mt-2 space-y-1">
          {preferences.map((p) => (
            <li key={p.protocol} className="flex items-center gap-3">
              <span className="text-zinc-300">{p.name}</span>
              <span>{p.choice === 'hidden' ? 'hidden' : 'trusted'}</span>
              {onChoose ? (
                <button type="button" className="hover:text-zinc-200" onClick={() => void onChoose(p.protocol, null)}>
                  {p.choice === 'hidden' ? 'Show again' : 'Stop trusting'}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export interface YieldIdeas {
  readonly suggestions: readonly YieldSuggestion[];
  readonly preferences: readonly ProtocolPreference[];
  readonly onChoose?: ChooseProtocol | undefined;
}

/**
 * Where the coins held could earn through one mechanism (ADR 0020): on their networks, on other
 * networks, or as a similar stablecoin, each protocol with its risk tier and warnings.
 * Information, not advice.
 */
export function YieldSuggestions({ suggestions, preferences, onChoose }: YieldIdeas): JSX.Element | null {
  const [filter, setFilter] = useState<Filter>('all');
  const [error, setError] = useState<unknown>(undefined);
  if (suggestions.length === 0 && preferences.length === 0) return null;
  const present = new Set(suggestions.map((s) => s.distance));
  const options = FILTERS.filter((f) => f.value === 'all' || present.has(f.value));
  const shown = filter === 'all' ? suggestions : suggestions.filter((s) => s.distance === filter);
  const choose: ChooseProtocol | undefined = onChoose
    ? async (protocol, choice) => {
        setError(undefined);
        try {
          await onChoose(protocol, choice);
        } catch (failure) {
          setError(failure);
        }
      }
    : undefined;
  return (
    <Card
      title="Ideas for the coins you hold"
      description="Large pools, by how far their protocols can be trusted. Information, not advice: rates change every day, bridges and swaps cost fees, and every protocol has its own risks."
      actions={
        options.length > 2 ? (
          <Toggle label="Where" options={options} value={filter} onChange={setFilter} className="overflow-x-auto" />
        ) : null
      }
      className="mt-6"
    >
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      {shown.length === 0 ? <p className="text-sm text-zinc-500">Nothing of this kind.</p> : null}
      <ul className="text-sm">
        {shown.map((s) => (
          <SuggestionRow
            key={`${s.coinKey}|${s.chainId}|${s.assetId}|${s.protocol}|${s.poolSymbol}`}
            suggestion={s}
            onChoose={choose}
          />
        ))}
      </ul>
      <Choices preferences={preferences} onChoose={choose} />
    </Card>
  );
}
