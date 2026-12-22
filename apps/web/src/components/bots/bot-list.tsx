'use client';

import type { BotsResponse, BotView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Button, Card, SectionTitle, Stat, Toggle } from '@/components/ui.tsx';
import { botTotals, byStrategy } from '@/lib/bots.ts';
import { BotCard } from './bot-card.tsx';
import { Result, signedUsd } from './parts.tsx';

type Shown = 'active' | 'stopped';

const tradesText = (trades: number): string => (trades === 1 ? '1 trade' : `${String(trades)} trades`);

function Totals({ bots }: Readonly<{ bots: readonly BotView[] }>): JSX.Element {
  const paper = botTotals(bots.filter((b) => b.mode === 'paper'));
  const all = botTotals(bots);
  return (
    <div className="grid grid-cols-3 gap-2 sm:gap-3">
      <Stat label="Bots" value={String(all.bots)} hint={`${String(all.holding)} in a position`} />
      <Stat label="Paper result" value={<Result value={String(paper.result)} />} hint="Simulated USDC" />
      <Stat label="Trades" value={String(all.trades)} hint="Closed" />
    </div>
  );
}

/** The bots of the workspace, the active ones or the stopped ones, grouped by strategy. */
export function BotList({ data, onNew }: Readonly<{ data: BotsResponse; onNew: () => void }>): JSX.Element {
  const [shown, setShown] = useState<Shown>('active');
  const stopped = data.bots.filter((b) => b.status === 'stopped');
  const active = data.bots.filter((b) => b.status !== 'stopped');
  const bots = shown === 'active' ? active : stopped;
  const options = [
    { value: 'active' as const, label: `Active ${String(active.length)}` },
    { value: 'stopped' as const, label: `Stopped ${String(stopped.length)}` },
  ];
  return (
    <div className="space-y-6">
      <Totals bots={bots} />
      <div className="flex items-center justify-between gap-3">
        <Toggle label="Bots shown" options={options} value={shown} onChange={setShown} />
        {data.strategies.length > 0 ? <Button onClick={onNew}>New bot</Button> : null}
      </div>
      {bots.length === 0 ? (
        <Card>
          <p className="text-sm text-zinc-400">
            {shown === 'active'
              ? 'No bot is running. Start one in paper: it follows the real market with simulated money.'
              : 'No bot was stopped yet.'}
          </p>
        </Card>
      ) : null}
      {byStrategy(bots).map((group) => {
        const totals = botTotals(group.bots);
        return (
          <section key={group.key}>
            <SectionTitle
              title={group.name}
              count={group.bots.length}
              hint={`${signedUsd(totals.result)} · ${tradesText(totals.trades)}`}
            />
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {group.bots.map((bot) => (
                <BotCard key={bot.id} bot={bot} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
