import type { CatalogStrategy } from '@defigents/api-contract';
import Link from 'next/link';
import type { JSX } from 'react';
import { Badge, Button, cn } from '@/components/ui.tsx';
import { shownResult, strategyHref, testedMarkets } from '@/lib/catalog.ts';
import { signedPercent, tone } from '@/lib/pnl.ts';
import { percent } from '@/lib/ratios.ts';
import { MiniCurve } from './mini-curve.tsx';

/** Not published: only the operator's own workspaces see it; a draft that never goes live says so. */
export function CatalogBadges({ strategy }: Readonly<{ strategy: CatalogStrategy }>): JSX.Element | null {
  if (strategy.stage === 'published') return null;
  return (
    <span className="flex flex-wrap gap-1.5">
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
      <p className="text-sm text-mute">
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
        <span className="text-sub">
          <span className={cn('font-semibold', tone(result.totalReturn))}>
            {signedPercent(result.totalReturn * 100)}
          </span>{' '}
          in the {testedMarkets(strategy)[0]} backtest
        </span>
        <span className="text-xs text-mute">Largest drop {percent(result.maxDrawdown)}</span>
      </p>
    </div>
  );
}

/** One strategy of the catalog: what it does, how it did, its page and a new bot. */
export function CatalogRow({
  strategy,
  onStart,
}: Readonly<{
  strategy: CatalogStrategy;
  /** Null for who only looks at the workspace. */
  onStart: (() => void) | null;
}>): JSX.Element {
  return (
    <article className="grid gap-x-8 gap-y-3 py-5 lg:grid-cols-[minmax(0,1fr)_18rem_9rem] lg:items-center">
      <div className="min-w-0">
        <h3 className="flex flex-wrap items-center gap-2 font-medium text-ink">
          {strategy.name} <CatalogBadges strategy={strategy} />
        </h3>
        <p className="mt-0.5 text-xs text-mute">{strategy.markets.join(', ')}</p>
        <p className="mt-2 max-w-prose text-sm text-sub">{strategy.summary}</p>
      </div>
      <BacktestLine strategy={strategy} />
      <div className="flex gap-2 lg:flex-col-reverse">
        <Link
          href={strategyHref(strategy)}
          className="inline-flex flex-1 items-center justify-center rounded-lg bg-strong px-4 py-2 text-sm font-medium text-ink transition hover:bg-edge"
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
