import type { TradeIdeaView } from '@defigents/api-contract';
import Link from 'next/link';
import type { JSX, ReactNode } from 'react';
import { SideBadge } from '@/components/bots/held-coins.tsx';
import { Badge, cn } from '@/components/ui.tsx';
import { formatDay, signedUsd } from '@/lib/format.ts';
import { tone } from '@/lib/pnl.ts';
import { choiceText, ideaHref, onTen, timeLeft, waitsForYou } from '@/lib/trade-ideas.ts';

/** What it made for 10 dollars risked. */
export function Made({ result }: Readonly<{ result: number }>): JSX.Element {
  return <span className={cn('font-semibold tabular-nums', tone(result))}>{signedUsd(onTen(result))}</span>;
}

function Right({ idea }: Readonly<{ idea: TradeIdeaView }>): ReactNode {
  if (idea.end !== null) return <Made result={idea.end.result} />;
  if (waitsForYou(idea)) return <Badge tone="warn">{timeLeft(idea.decideBy)} left</Badge>;
  return <span className="text-xs text-zinc-400">Open</span>;
}

/** One idea in a list: it opens its page. */
export function IdeaRow({ idea }: Readonly<{ idea: TradeIdeaView }>): JSX.Element {
  const answer = waitsForYou(idea) ? 'Your call' : choiceText(idea);
  return (
    <li>
      <Link
        href={ideaHref(idea.id)}
        className="-mx-2 flex items-center justify-between gap-3 rounded-lg px-2 py-2.5 transition hover:bg-zinc-800/60"
      >
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-zinc-100">
            {idea.coin} <SideBadge side={idea.side} />
          </span>
          <span className="mt-0.5 block text-xs text-zinc-500 tabular-nums">
            {idea.signal} · {formatDay(idea.at, true)} · {answer}
          </span>
        </span>
        <span className="shrink-0 text-sm">{Right({ idea })}</span>
      </Link>
    </li>
  );
}

export function IdeaList({ ideas }: Readonly<{ ideas: readonly TradeIdeaView[] }>): JSX.Element {
  return (
    <ul className="divide-y divide-zinc-800">
      {ideas.map((idea) => (
        <IdeaRow key={idea.id} idea={idea} />
      ))}
    </ul>
  );
}
