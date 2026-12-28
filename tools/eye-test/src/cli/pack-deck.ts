import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { DAY, packBars, span } from '../../../../packages/eye-test/src/index.ts';
import { CandleStore } from '../candle-store.ts';
import { DeckFiles } from '../deck-files.ts';
import { CANDLES, DECK_DEFINITIONS, DRAWN, PACKED } from '../paths.ts';

/**
 * Writes the file to send to the app: a deck with, for each question, only the candles it needs.
 * Usage: node src/cli/pack-deck.ts <deck id>. How to send it: README.
 */

/** Enough for a 200 day average under a good part of the daily candles shown. */
const HISTORY = 450 * DAY;

const decks = new DeckFiles(DECK_DEFINITIONS, DRAWN);
const definition = decks.definitions().find((x) => x.id === process.argv[2]);
if (!definition)
  throw new Error(
    `Which deck? ${decks
      .definitions()
      .map((x) => x.id)
      .join(', ')}`,
  );

const candles = new CandleStore(CANDLES);
const questions = decks.questions(definition).map(({ series, at, rule }, number) => {
  const { coin, marketCost } = candles.get(series);
  const bars = packBars(candles.read(series, at - HISTORY, at + span(definition)), at);
  return { number, coin, at, rule, marketCost, bars: gzipSync(JSON.stringify(bars)).toString('base64') };
});
mkdirSync(PACKED, { recursive: true });
const file = join(PACKED, `${definition.id}.json`);
const packed = JSON.stringify({ definition, questions });
writeFileSync(file, packed);
process.stdout.write(`${file}: ${questions.length} questions, ${(packed.length / 1e6).toFixed(1)} MB\n`);
