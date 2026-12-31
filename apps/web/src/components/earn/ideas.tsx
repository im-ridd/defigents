import type { ProtocolPreference, SuggestionDistance, YieldSuggestion } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { PoolRows, type ChooseProtocol } from '@/components/earn/pool-rows.tsx';
import { TokenLogo } from '@/components/token-logo.tsx';
import { Alert, cn, Empty, Section, ShowMore, TextButton, Toggle } from '@/components/ui.tsx';
import { bestApy, firstOf, ideasByCoin, type IdeaGroup } from '@/lib/earn-view.ts';
import { formatPercent, plural } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';

type Filter = 'all' | SuggestionDistance;

const FILTERS: readonly { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'same-network', label: 'Your networks' },
  { value: 'other-network', label: 'Other networks' },
  { value: 'similar-coin', label: 'Similar coins' },
];

/** Ideas shown per coin before "Show more": the three paying the most. */
const PER_COIN = 3;

/** Coins shown before "Show more": those that would bring the most in a year. */
const COINS = 4;

/** The ideas for one coin held, the first few and the rest on request. */
function CoinIdeas({
  group,
  onChoose,
}: Readonly<{ group: IdeaGroup; onChoose: ChooseProtocol | undefined }>): JSX.Element {
  const [all, setAll] = useState(false);
  const { shown, hidden } = firstOf(group.ideas, PER_COIN, all);
  const money = useMoney();
  // An idea near counts what is on its network, one from afar all of the coin.
  const held = Math.max(...group.ideas.map((idea) => Number(idea.heldUsd)));
  const logo = group.ideas.find((idea) => idea.tokenSymbol === group.symbol)?.logoUrl ?? null;
  return (
    <section>
      <header className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h3 className="flex items-center gap-3 font-semibold text-ink">
          <TokenLogo url={logo} symbol={group.symbol} />
          Your {group.symbol ?? 'coin'}
        </h3>
        <p className="text-sm tabular-nums text-sub">
          {money.format(String(held))} · {plural(group.ideas.length, 'idea')} · up to{' '}
          {formatPercent(bestApy(group.ideas))} APR
        </p>
      </header>
      <PoolRows pools={shown} onChoose={onChoose} />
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
    <div className="mt-4 text-sm text-mute">
      <TextButton
        quiet
        onClick={() => {
          setOpen(!open);
        }}
      >
        Protocols: {summary} · {open ? 'Close' : 'Manage'}
      </TextButton>
      {open ? (
        <ul className="mt-2 max-w-md divide-y divide-line">
          {preferences.map((p) => (
            <li key={p.protocol} className="flex items-center gap-3 py-2">
              <span className="min-w-0 flex-1 truncate text-ink">{p.name}</span>
              <span>{p.choice === 'hidden' ? 'hidden' : 'trusted'}</span>
              {onChoose ? (
                <button
                  type="button"
                  className="min-w-28 text-right font-medium text-accent hover:text-ink"
                  onClick={() => void onChoose(p.protocol, null)}
                >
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

/** Wraps the choice so a failure shows on the page instead of being lost. */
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
    <Section
      title="Ideas for your coins"
      hint="Ranked by steady rates. Information, not advice."
      wideActions
      actions={
        options.length > 2 ? (
          <Toggle
            label="Where"
            options={options}
            value={filter}
            onChange={setFilter}
            className="max-w-full overflow-x-auto sm:w-fit"
          />
        ) : null
      }
    >
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      {shown.length === 0 ? <Empty>None for your coins now.</Empty> : null}
      <div className="@container mt-6">
        <div className={cn('grid items-start gap-x-12 gap-y-10', shown.length > 1 && '@4xl:grid-cols-2')}>
          {shown.map((group) => (
            <CoinIdeas key={`${filter}|${group.coinKey}`} group={group} onChoose={choose} />
          ))}
        </div>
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
    </Section>
  );
}
