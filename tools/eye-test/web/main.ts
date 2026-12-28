import type { DeckView } from '../src/app/contract.ts';
import { api } from './api.ts';
import { button, byId, el } from './dom.ts';
import { QuestionPage, type Shell } from './question-view.ts';
import { resultsPage } from './results-view.ts';

const view = byId('view');
const where = byId('where');
const errorLine = byId('error');
const resultsButton = byId('results');

let busy = false;
let page: QuestionPage | null = null;
let openDeck: string | null = null;

function show(node: HTMLElement, deck: DeckView | null, title = ''): void {
  openDeck = deck?.id ?? null;
  where.textContent = title;
  // From the results of a finished deck there is no question to go back to.
  resultsButton.hidden = deck === null || (page === null && deck.answered >= deck.questions);
  resultsButton.textContent = page ? 'Results' : 'Back to the questions';
  view.replaceChildren(node);
}

function messageOf(error: unknown): string {
  // fetch() fails with a TypeError when nobody answers.
  if (error instanceof TypeError) return 'The test is not running: start it again with start.cmd.';
  return error instanceof Error ? error.message : String(error);
}

function run(work: () => Promise<void>): void {
  if (busy) return;
  busy = true;
  document.body.setAttribute('aria-busy', 'true');
  errorLine.hidden = true;
  work()
    .catch((error: unknown) => {
      errorLine.textContent = messageOf(error);
      errorLine.hidden = false;
    })
    .finally(() => {
      busy = false;
      document.body.removeAttribute('aria-busy');
    });
}

const counter = (deck: DeckView, answered: number): string =>
  `${deck.title} · ${answered} of ${deck.questions} answered`;

const shell: Shell = {
  run,
  showQuestion,
  progress: ({ deck }, answered) => {
    where.textContent = counter(deck, answered);
  },
};

async function showQuestion(id: string): Promise<void> {
  const question = await api.question(id);
  if (question.finished) {
    await showResults(id);
    return;
  }
  page = new QuestionPage(question, shell);
  show(page.node, question.deck, counter(question.deck, question.deck.answered));
}

async function showResults(id: string): Promise<void> {
  const results = await api.results(id);
  page = null;
  show(resultsPage(results), results.deck, counter(results.deck, results.deck.answered));
}

function deckRow(deck: DeckView): HTMLElement {
  const done = deck.answered >= deck.questions;
  const label = deck.answered === 0 ? 'Start' : 'Continue';
  const open = button(done ? 'Results' : label, () => {
    run(() => (done ? showResults(deck.id) : showQuestion(deck.id)));
  });
  return el(
    'div',
    { class: 'deck' },
    el('div', {}, el('h2', {}, deck.title), el('p', { class: 'soft' }, deck.question)),
    el('span', { class: 'soft' }, `${deck.answered} / ${deck.questions}`),
    open,
  );
}

async function showDecks(): Promise<void> {
  const decks = await api.decks();
  page = null;
  const intro =
    'Real charts from the past. The coin and the date are hidden, prices start from 100. Decide as if it were now: your answer cannot be changed.';
  show(
    el(
      'div',
      { class: 'page' },
      el('h1', {}, 'What do you want to test?'),
      el('p', { class: 'soft' }, intro),
      ...decks.map(deckRow),
    ),
    null,
  );
}

byId('home').addEventListener('click', () => {
  run(showDecks);
});
resultsButton.addEventListener('click', () => {
  const id = openDeck;
  if (id !== null) run(() => (page ? showResults(id) : showQuestion(id)));
});
document.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.ctrlKey || e.metaKey || e.altKey) return;
  page?.key(e.key.toLowerCase());
});

run(showDecks);
