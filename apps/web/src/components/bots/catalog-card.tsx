import type { CatalogStrategy } from '@defigents/api-contract';
import Link from 'next/link';
import type { JSX } from 'react';
import { Badge, Button, cn } from '@/components/ui.tsx';
import { PAST_RESULTS, shownResult, strategyHref, testedMarkets } from '@/lib/catalog.ts';
import { signedPercent, tone } from '@/lib/pnl.ts';
import { percent } from '@/lib/ratios.ts';
import { MiniCurve } from './mini-curve.tsx';

/** Not published: only the operator's own workspaces see it; a draft that never goes live says so. */
export function CatalogBadges({ strategy }: Readonly<{ strategy: CatalogStrategy }>): JSX.Element | null {
  if (strategy.stage === 'published') return null;
  return (
    <span className="flex shrink-0 flex-wrap justify-end gap-1.5">
      <Badge tone="warn">Not published</Badge>
      {strategy.modes.includes('live') ? null : <Badge>Paper only</Badge>}
    </span>
  );
}

/** How it did in its backtest, in a line under its curve. */
function BacktestLine({ strategy }: Readonly<{ strategy: CatalogStrategy }>): JSX.Element {
  const result = shownResult(strategy, 'backtest');
  if (result === null) {
    return (
      <p className="text-sm text-zinc-500">
        {strategy.stage === 'published'
          ? 'Its results are not available yet.'
          : 'Results not saved for the catalog yet: use “Update results” on its page in the Lab.'}
      </p>
    );
  }
  return (
    <div className="space-y-1.5">
      <MiniCurve curve={result.curve} />
      <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm tabular-nums">
        <span className="text-zinc-300">
          <span className={cn('font-semibold', tone(result.totalReturn))}>
            {signedPercent(result.totalReturn * 100)}
          </span>{' '}
          in the {testedMarkets(strategy)[0]} backtest
        </span>
        <span className="text-xs text-zinc-500">Largest drop {percent(result.maxDrawdown)}</span>
      </p>
      <p className="text-xs text-zinc-500">{PAST_RESULTS}</p>
    </div>
  );
}

/** One strategy of the catalog: what it does, how it did, its page and a new bot. */
export function CatalogCard({
  strategy,
  onStart,
}: Readonly<{
  strategy: CatalogStrategy;
  /** Null for who only looks at the workspace. */
  onStart: (() => void) | null;
}>): JSX.Element {
  return (
    <article className="flex min-w-0 flex-col gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-zinc-100">{strategy.name}</h3>
          <p className="text-xs text-zinc-500">{strategy.markets.join(', ')}</p>
        </div>
        <CatalogBadges strategy={strategy} />
      </header>
      <p className="line-clamp-3 text-sm text-zinc-400">{strategy.summary}</p>
      <BacktestLine strategy={strategy} />
      <div className="mt-auto flex gap-2 pt-1">
        <Link
          href={strategyHref(strategy)}
          className="inline-flex flex-1 items-center justify-center rounded-lg bg-zinc-800 px-4 py-2 text-sm font-medium text-zinc-100 transition hover:bg-zinc-700"
        >
          See results
        </Link>
        {onStart === null ? null : (
          <Button className="flex-1" onClick={onStart}>
            Start a bot
          </Button>
        )}
      </div>
    </article>
  );
}
