import { join, resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '..', '..');
export const REPO = resolve(ROOT, '..', '..');

/** Where everything lives. Tests pass another folder. */
export function folders(data = join(ROOT, 'data')): { candles: string; decks: string; answers: string } {
  return { candles: join(data, 'candles'), decks: join(data, 'decks'), answers: join(data, 'answers') };
}

export const DECK_DEFINITIONS = join(ROOT, 'decks');
