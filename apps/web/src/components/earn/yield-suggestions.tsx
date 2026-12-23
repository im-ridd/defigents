import type { ProtocolPreference, SuggestionDistance, YieldSuggestion } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { IdeaCard, ideaKey, type ChooseProtocol } from '@/components/earn/idea-card.tsx';
import { Alert, Card, ShowMore, Toggle } from '@/components/ui.tsx';
import { bestApy, firstOf, ideasByCoin, mechanismTab, type IdeaGroup } from '@/lib/earn-view.ts';
import { formatPercent } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';

export type { ChooseProtocol } from '@/components/earn/idea-card.tsx';

type Filter = 'all' | SuggestionDistance;

const FILTERS: readonly { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'same-network', label: 'Your networks' },
  { value: 'other-network', label: 'Other networks' },
  { value: 'similar-coin', label: 'Similar coins' },
];

/** Ideas shown per coin before "Show more": the three paying the most, one row on a wide screen. */
const PER_COIN = 3;

/** Coins shown before "Show more": those that would bring the most in a year. */
const COINS = 3;

/** The ideas for one coin held, the first few and the rest on request. */
function CoinIdeas({
  group,
  onChoose,
}: Readonly<{ group: IdeaGroup; onChoose: ChooseProtocol | undefined }>): JSX.Element {
  const [all, setAll] = useState(false);
  const { shown, hidden } = firstOf(group.ideas, PER_COIN, all);
  const count = group.ideas.length;
  return (
    <section className="border-t border-zinc-800 pt-5 first:border-t-0 first:pt-0">
      <header className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="font-semibold text-zinc-100">Your {group.symbol ?? 'coin'}</h3>
        <p className="text-xs text-zinc-400">
          {count === 1 ? '1 idea' : `${String(count)} ideas`} · up to {formatPercent(bestApy(group.ideas))} APR
        </p>
      </header>
      <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((s) => (
          <IdeaCard key={ideaKey(s)} suggestion={s} mechanism={mechanismTab(s.mechanism)} onChoose={onChoose} />
        ))}
      </div>
      <ShowMore
        hidden={hidden}
        open={all}
        onToggle={() => {
          setAll(!all);
        }}
        what={`for ${group.symbol ?? 'this coin'}`}
      />
    </section>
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
    <div className="mt-6 border-t border-zinc-800 pt-4 text-xs text-zinc-500">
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

/** Wraps the choice so a failure shows in the card instead of being lost. */
function useGuardedChoose(onChoose: ChooseProtocol | undefined): [ChooseProtocol | undefined, unknown] {
  const [error, setError] = useState<unknown>(undefined);
  if (!onChoose) return [undefined, error];
  const choose: ChooseProtocol = async (protocol, choice) => {
    setError(undefined);
    try {
      await onChoose(protocol, choice);
    } catch (failure) {
      setError(failure);
    }
  };
  return [choose, error];
}

/**
 * Where the coins held could earn (ADR 0020), one group per coin: on their
 * networks, on other networks, or as a similar stablecoin, each protocol with its risk tier,
 * warnings and links. Information, not advice.
 */
export function YieldSuggestions({ suggestions, preferences, onChoose }: YieldIdeas): JSX.Element {
  const [filter, setFilter] = useState<Filter>('all');
  const [choose, error] = useGuardedChoose(onChoose);
  const [all, setAll] = useState(false);
  const present = new Set(suggestions.map((s) => s.distance));
  const options = FILTERS.filter((f) => f.value === 'all' || present.has(f.value));
  const matching = filter === 'all' ? suggestions : suggestions.filter((s) => s.distance === filter);
  const { shown, hidden } = firstOf(ideasByCoin(matching), COINS, all);
  return (
    <Card
      title="Ideas for your coins"
      description="Large pools, ranked by the lower of today's rate and the 30-day average. Open a card for the details and links. Information, not advice."
      actions={
        options.length > 2 ? (
          <Toggle label="Where" options={options} value={filter} onChange={setFilter} className="overflow-x-auto" />
        ) : null
      }
    >
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      {shown.length === 0 ? <p className="text-sm text-zinc-500">None for your coins now.</p> : null}
      <div className="space-y-6">
        {shown.map((group) => (
          <CoinIdeas key={`${filter}|${group.coinKey}`} group={group} onChoose={choose} />
        ))}
      </div>
      <ShowMore
        hidden={hidden}
        open={all}
        onToggle={() => {
          setAll(!all);
        }}
        what={hidden === 1 ? 'coin' : 'coins'}
      />
      <Choices preferences={preferences} onChoose={choose} />
    </Card>
  );
}
