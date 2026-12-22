import type { BacktestStrategy, BotsResponse, BotView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { Badge, Button, Card } from '@/components/ui.tsx';
import { botTotals } from '@/lib/bots.ts';
import { Result } from './parts.tsx';
import { strategyKey } from './select.tsx';

function Figure({ label, children }: Readonly<{ label: string; children: JSX.Element | string }>): JSX.Element {
  return (
    <div>
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="font-medium text-zinc-100 tabular-nums">{children}</dd>
    </div>
  );
}

function StrategyCard({
  strategy,
  bots,
  onStart,
}: Readonly<{ strategy: BacktestStrategy; bots: readonly BotView[]; onStart: () => void }>): JSX.Element {
  const totals = botTotals(bots);
  return (
    <Card
      title={`${strategy.name} v${String(strategy.version)}`}
      description={strategy.summary}
      actions={strategy.paperOnly ? <Badge tone="warn">Paper only</Badge> : <Badge tone="good">Paper and live</Badge>}
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <dl className="flex flex-wrap gap-x-6 gap-y-3 text-sm">
          <Figure label="Decides on">{`${strategy.timeframe} candles`}</Figure>
          <Figure label="Markets">{strategy.markets.join(', ')}</Figure>
          <Figure label="Paper bots so far">{String(totals.bots)}</Figure>
          <Figure label="Trades">{String(totals.trades)}</Figure>
          <Figure label="Paper result">
            <Result value={totals.bots === 0 ? null : String(totals.result)} />
          </Figure>
        </dl>
        <Button variant="secondary" onClick={onStart}>
          Start a bot
        </Button>
      </div>
    </Card>
  );
}

/** The catalog: what each strategy does, and how all its paper bots went, the stopped ones included. */
export function Strategies({
  data,
  onStart,
}: Readonly<{ data: BotsResponse; onStart: (strategy: string) => void }>): JSX.Element {
  if (data.strategies.length === 0) {
    return (
      <p className="text-sm text-zinc-500">
        The draft strategies run only in your own workspace: switch to it to see them.
      </p>
    );
  }
  return (
    <div className="space-y-4">
      {data.strategies.map((strategy) => (
        <StrategyCard
          key={strategyKey(strategy)}
          strategy={strategy}
          bots={data.bots.filter(
            (b) => b.mode === 'paper' && b.strategy === strategy.id && b.version === strategy.version,
          )}
          onStart={() => {
            onStart(strategyKey(strategy));
          }}
        />
      ))}
    </div>
  );
}
