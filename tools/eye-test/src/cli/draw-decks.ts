import { CandleStore } from '../candle-store.ts';
import { DeckFiles } from '../deck-files.ts';
import { allTimeframes, candidates, drawQuestions } from '../drawing.ts';
import { CANDLES, DECK_DEFINITIONS, DRAWN } from '../paths.ts';

/** Draws the questions of the decks that are new or changed. */
const candles = new CandleStore(CANDLES);
const decks = new DeckFiles(DECK_DEFINITIONS, DRAWN);

const waiting = decks.definitions().filter((deck) => !decks.isDrawn(deck));
const found = waiting.map((deck) => ({ deck, bySeries: new Map<string, number[][]>() }));
for (const series of waiting.length > 0 ? candles.list() : []) {
  const candlesOf = allTimeframes(candles.read(series.id));
  for (const { deck, bySeries } of found) bySeries.set(series.id, candidates(deck, candlesOf, series));
}
for (const { deck, bySeries } of found) {
  const questions = drawQuestions(deck, bySeries);
  decks.save(deck, questions);
  process.stdout.write(`${deck.id}: ${questions.length} questions\n`);
}
