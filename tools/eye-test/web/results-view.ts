import type { Group, ResultsView } from '../src/app/contract.ts';
import type { Summary } from '../src/domain/verdict.ts';
import { el, percent, signed, tone } from './dom.ts';

const FEW = 20;

function headline(results: ResultsView): string {
  const { deck, passed } = results;
  if (deck.practice) return 'Practice: no verdict here';
  if (passed === null) return `Too early to say: ${deck.answered} of ${deck.questions} questions`;
  return passed ? 'Your eye passes the test' : 'Your eye does not pass the test';
}

function row(name: string, x: Summary, note = ''): HTMLElement {
  const share = x.count === 0 ? '–' : `${Math.round((100 * x.won) / x.count)}%`;
  return el(
    'tr',
    {},
    el('td', {}, name, note === '' ? null : el('span', { class: 'soft' }, ` ${note}`)),
    el('td', {}, String(x.count)),
    el('td', {}, share),
    el('td', { class: tone(x.mean) }, x.count === 0 ? '–' : signed(x.mean)),
    el('td', { class: tone(x.total) }, x.count === 0 ? '–' : signed(x.total, 1)),
  );
}

function table(first: string, rows: HTMLElement[]): HTMLElement {
  const head = [first, 'Trades', 'Won', 'Average R', 'Total R'].map((x) => el('th', {}, x));
  return el('table', {}, el('thead', {}, el('tr', {}, ...head)), el('tbody', {}, ...rows));
}

function groupTables(groups: readonly Group[]): HTMLElement[] {
  const names = [...new Set(groups.map((x) => x.by))];
  return names.map((by) => {
    const rows = groups
      .filter((x) => x.by === by)
      .map((x) => row(x.name, x.summary, x.summary.count < FEW ? '(few)' : ''));
    return el('section', {}, el('h2', {}, by), table('', rows));
  });
}

function revealTable({ reveal }: ResultsView): HTMLElement | null {
  if (reveal.length === 0) return null;
  const rows = reveal.map((x) =>
    el(
      'tr',
      {},
      el('td', {}, String(x.number + 1)),
      el('td', {}, x.coin),
      el('td', {}, x.at.slice(0, 16).replace('T', ' ')),
      el('td', {}, x.side ?? 'pass'),
      el('td', { class: tone(x.risks ?? 0) }, x.risks === null ? '–' : signed(x.risks)),
    ),
  );
  const head = ['Question', 'Coin', 'When (UTC)', 'You', 'R'].map((x) => el('th', {}, x));
  return el(
    'section',
    {},
    el('h2', {}, 'What they were'),
    el('table', {}, el('thead', {}, el('tr', {}, ...head)), el('tbody', {}, ...rows)),
  );
}

export function resultsPage(results: ResultsView): HTMLElement {
  const { net, checks, robot, betterThanChance } = results;
  const chance =
    betterThanChance === null
      ? 'Not enough trades to compare with chance yet.'
      : `Better than ${(betterThanChance * 100).toFixed(0)}% of the same trades placed at random questions.`;
  const conditions = checks.map((x) =>
    el('li', {}, el('span', { class: x.passed ? 'up' : 'soft' }, x.passed ? '✓ ' : '○ '), x.label),
  );
  return el(
    'div',
    { class: 'page' },
    el('h1', {}, headline(results)),
    el(
      'p',
      { class: 'soft' },
      `${net.count} trades, ${results.passes} passes, ${results.neverFilled} limit orders never filled. On average ${percent(results.averageReturn)} of the position per trade. ${chance}`,
    ),
    results.deck.practice
      ? null
      : el(
          'section',
          {},
          el('h2', {}, `Conditions, fixed before the first answer and read at question ${results.deck.questions}`),
          el('ul', { class: 'checks' }, ...conditions),
        ),
    el(
      'section',
      {},
      el('h2', {}, 'Result'),
      table('', [
        row('You, real costs', net),
        row('You, double costs', results.doubleCosts),
        row('You, no costs', results.free),
        row(robot.name, robot.summary, 'on every question, with your usual stop and target'),
      ]),
    ),
    ...groupTables(results.groups),
    revealTable(results),
  );
}
