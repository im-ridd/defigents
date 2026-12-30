import type { TradeIdeaView } from '@defigents/api-contract';
import type { JSX, ReactNode } from 'react';
import { SideBadge } from '@/components/bots/held-coins.tsx';
import { ListTable, ListTableRow, type ColumnTitle } from '@/components/list-table.tsx';
import { Badge, cn } from '@/components/ui.tsx';
import { formatDay, signedUsd } from '@/lib/format.ts';
import { tone } from '@/lib/pnl.ts';
import { choiceText, ideaHref, onTen, timeLeft, waitsForYou } from '@/lib/trade-ideas.ts';

/** What it made for 10 dollars risked. */
export function Made({ result }: Readonly<{ result: number }>): JSX.Element {
  return <span className={cn('font-medium tabular-nums', tone(result))}>{signedUsd(onTen(result))}</span>;
}

function Right({ idea }: Readonly<{ idea: TradeIdeaView }>): ReactNode {
  if (idea.end !== null) return <Made result={idea.end.result} />;
  if (waitsForYou(idea)) return <Badge tone="warn">{timeLeft(idea.decideBy)} left</Badge>;
  return <span className="text-xs text-sub">Open</span>;
}

const COLUMNS = '@xl:grid-cols-[7rem_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.9fr)_8rem]';
const MIDDLE = 'hidden @xl:block text-sub tabular-nums';
const HEAD: readonly ColumnTitle[] = [
  { label: 'Idea' },
  { label: 'Signal', align: 'left' },
  { label: 'When', align: 'left' },
  { label: 'You', align: 'left' },
  { label: 'For $10 risked' },
];

/** One idea in a list: it opens its page. */
function IdeaRow({ idea }: Readonly<{ idea: TradeIdeaView }>): JSX.Element {
  const answer = waitsForYou(idea) ? 'Your call' : choiceText(idea);
  const when = formatDay(idea.at, true);
  return (
    <ListTableRow columns={COLUMNS} href={ideaHref(idea.id)} label={`${idea.coin} ${idea.side}, ${idea.signal}`}>
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 font-medium text-ink">
          {idea.coin} <SideBadge side={idea.side} />
        </p>
        <p className="mt-0.5 text-xs text-sub tabular-nums @xl:hidden">
          {idea.signal} · {when} · {answer}
        </p>
      </div>
      <span className={MIDDLE}>{idea.signal}</span>
      <span className={MIDDLE}>{when}</span>
      <span className={MIDDLE}>{answer}</span>
      <span className="text-right whitespace-nowrap">{Right({ idea })}</span>
    </ListTableRow>
  );
}

export function IdeaList({ ideas }: Readonly<{ ideas: readonly TradeIdeaView[] }>): JSX.Element {
  return (
    <ListTable columns={COLUMNS} head={HEAD}>
      {ideas.map((idea) => (
        <IdeaRow key={idea.id} idea={idea} />
      ))}
    </ListTable>
  );
}
