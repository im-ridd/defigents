import { AnswerLog } from '../data/answer-log.ts';
import { CandleStore } from '../data/candle-store.ts';
import { DeckStore } from '../data/deck-store.ts';
import { DECK_DEFINITIONS, folders } from '../data/paths.ts';
import { allTimeframes } from '../domain/candles.ts';
import { candidates, drawQuestions } from '../domain/deck.ts';

/** Draws the questions of the decks that are new or changed. A deck with answers is never drawn again. */
const { candles, decks, answers } = folders();
const candleStore = new CandleStore(candles);
const deckStore = new DeckStore(DECK_DEFINITIONS, decks);
const log = new AnswerLog(answers);

const waiting = deckStore.definitions().filter((deck) => !deckStore.isBuilt(deck));
const frozen = waiting.filter((deck) => log.read(deck.id).length > 0);
for (const deck of frozen) process.stderr.write(`${deck.id} already has answers: give the changed deck a new id\n`);

const open = waiting.filter((deck) => !frozen.includes(deck));
const found = open.map((deck) => ({ deck, bySeries: new Map<string, number[][]>() }));
for (const series of open.length > 0 ? candleStore.list() : []) {
  const candlesOf = allTimeframes(candleStore.read(series.id));
  for (const { deck, bySeries } of found) bySeries.set(series.id, candidates(deck, candlesOf, series));
}
for (const { deck, bySeries } of found) {
  const questions = drawQuestions(deck, bySeries);
  deckStore.save(deck, questions);
  process.stdout.write(`${deck.id}: ${questions.length} questions\n`);
}
if (frozen.length > 0) process.exitCode = 1;
