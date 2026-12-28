'use client';

import type { EyeTestResultsResponse, EyeTestSummary } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, type JSX, type ReactNode } from 'react';
import { Alert, Card, cn, Fold, Page } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { deckHref, EYE_TEST_HREF } from '@/lib/eye-test/links.ts';
import { change } from '@/lib/eye-test/order.ts';
import { RULE_NAMES, signedRisks, wonShare } from '@/lib/eye-test/text.ts';
import { formatDay } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { tone } from '@/lib/pnl.ts';
import { count as counted } from '@/lib/trials.ts';
import { useApiData } from '@/lib/use-api-data.ts';

/** Under this many trades a line says little. */
const FEW = 20;
const CELL = 'py-2 pl-3 text-right tabular-nums';

function headline({ deck, passed }: EyeTestResultsResponse): string {
  if (deck.practice) return 'Practice: no verdict here';
  if (passed === null) return `Too early to say: ${String(deck.answered)} of ${String(deck.questions)} questions`;
  return passed ? 'Your eye passes the test' : 'Your eye does not pass the test';
}

function Row({
  name,
  note,
  summary,
}: Readonly<{ name: string; note?: string | undefined; summary: EyeTestSummary }>): JSX.Element {
  const { count, mean, total } = summary;
  return (
    <tr className="border-t border-zinc-800/70">
      <td className="py-2">
        {name}
        {note === undefined ? null : <span className="block text-xs text-zinc-500">{note}</span>}
      </td>
      <td className={CELL}>{count}</td>
      <td className={CELL}>{wonShare(summary)}</td>
      <td className={cn(CELL, count > 0 && tone(mean))}>{count === 0 ? '—' : signedRisks(mean)}</td>
      <td className={cn(CELL, 'hidden sm:table-cell', count > 0 && tone(total))}>
        {count === 0 ? '—' : signedRisks(total, 1)}
      </td>
    </tr>
  );
}

function Table({ first = '', children }: Readonly<{ first?: string; children: ReactNode }>): JSX.Element {
  return (
    <table className="w-full text-sm">
      <thead className="text-xs text-zinc-400">
        <tr>
          <th className="pb-2 text-left font-medium">{first}</th>
          <th className="pb-2 pl-3 text-right font-medium">Trades</th>
          <th className="pb-2 pl-3 text-right font-medium">Won</th>
          <th className="pb-2 pl-3 text-right font-medium">Average R</th>
          <th className="hidden pb-2 pl-3 text-right font-medium sm:table-cell">Total R</th>
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

function Conditions({ results }: Readonly<{ results: EyeTestResultsResponse }>): JSX.Element {
  return (
    <Card
      title="Conditions"
      description={`Fixed before the first answer, and read only after question ${String(results.deck.questions)}.`}
    >
      <ul className="space-y-2 text-sm">
        {results.checks.map(({ label, passed }) => (
          <li key={label} className="flex gap-2">
            <span className={passed ? 'text-emerald-400' : 'text-zinc-500'}>{passed ? '✓' : '○'}</span>
            <span>
              {label}
              <span className="sr-only">{passed ? ': met' : ': not met'}</span>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Groups({ groups }: Readonly<Pick<EyeTestResultsResponse, 'groups'>>): JSX.Element {
  const names = [...new Set(groups.map((x) => x.by))];
  return (
    <Fold title="By kind of decision" hint="To get ideas, not proofs: with few trades a good line comes by chance.">
      {names.map((by) => (
        <Table key={by} first={by}>
          {groups
            .filter((x) => x.by === by)
            .map(({ name, summary }) => (
              <Row
                key={name}
                name={RULE_NAMES[name] ?? name}
                note={summary.count < FEW ? 'Few trades' : undefined}
                summary={summary}
              />
            ))}
        </Table>
      ))}
    </Fold>
  );
}

function Reveal({ reveal }: Readonly<Pick<EyeTestResultsResponse, 'reveal'>>): JSX.Element | null {
  if (reveal.length === 0) return null;
  return (
    <Fold title="What the charts were" count={reveal.length}>
      <table className="w-full text-sm">
        <tbody>
          {reveal.map(({ number, coin, at, side, risks }) => (
            <tr key={number} className="border-t border-zinc-800/70">
              <td className="py-2 text-zinc-500 tabular-nums">{number + 1}</td>
              <td className="py-2 pl-3">{coin}</td>
              <td className="py-2 pl-3 text-zinc-400">
                {formatDay(at)} {at.slice(0, 4)}
              </td>
              <td className="py-2 pl-3">{side ?? 'pass'}</td>
              <td className={cn(CELL, risks !== null && tone(risks))}>{risks === null ? '—' : signedRisks(risks)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Fold>
  );
}

function resultsText(results: EyeTestResultsResponse): string {
  const { net, passes, neverFilled, averageReturn, betterThanChance } = results;
  const chance =
    betterThanChance === null
      ? 'Not enough trades yet to compare with chance.'
      : `Better than ${(betterThanChance * 100).toFixed(0)}% of the same orders placed on random questions.`;
  const each = net.count === 0 ? '' : ` On average ${change(averageReturn)} of the position per trade.`;
  return `${counted(net.count, 'trade')}, ${String(passes)} passed, ${counted(neverFilled, 'limit order')} never filled.${each} ${chance}`;
}

function Figures({ results }: Readonly<{ results: EyeTestResultsResponse }>): JSX.Element {
  const { deck, robot } = results;
  const rule = robot.rule === 'against-move' ? 'Always against the last 4 hours' : 'Always with the last 4 hours';
  return (
    <>
      <Card title={headline(results)} description={resultsText(results)}>
        <Table>
          <Row name="You" note="Real costs" summary={results.net} />
          <Row name="You" note="Double costs" summary={results.doubleCosts} />
          <Row name="You" note="No costs" summary={results.free} />
          <Row name={rule} note="On every question, with your usual stop and target" summary={robot.summary} />
        </Table>
        <p className="mt-3 text-xs text-zinc-500">1 R is what you were ready to lose: +2 R means you won twice that.</p>
      </Card>
      {deck.practice ? null : <Conditions results={results} />}
      {results.groups.length === 0 ? null : <Groups groups={results.groups} />}
      <Reveal reveal={results.reveal} />
    </>
  );
}

/** How a deck went; coins and dates only once it is finished. */
export function EyeTestResults({ deckId }: Readonly<{ deckId: string }>): JSX.Element {
  const load = useCallback(() => api.eyeTestResults(deckId), [deckId]);
  const { data, error } = useApiData(load);
  const open = data !== undefined && data.deck.answered < data.deck.questions;
  return (
    <Page
      title={data?.deck.title ?? 'Results'}
      actions={
        <Link href={open ? deckHref(deckId) : EYE_TEST_HREF} className="text-sm text-zinc-400 hover:text-zinc-100">
          {open ? '← Questions' : '← Eye test'}
        </Link>
      }
    >
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      {data === undefined && error === undefined ? <p className="text-sm text-zinc-500">Working it out…</p> : null}
      {data === undefined ? null : <Figures results={data} />}
    </Page>
  );
}
