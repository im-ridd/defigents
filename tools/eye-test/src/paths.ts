import { join, resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '..');
export const REPO = resolve(ROOT, '..', '..');

/** What never goes in git: the candles, the questions drawn, and the decks ready for the app. */
const DATA = process.env.EYE_TEST_DATA ?? join(ROOT, 'data');
export const CANDLES = join(DATA, 'candles');
export const DRAWN = join(DATA, 'decks');
export const PACKED = join(DATA, 'packed');

export const DECK_DEFINITIONS = join(ROOT, 'decks');
