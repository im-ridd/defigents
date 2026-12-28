import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import type { EyeTestQuestionRow } from '@defigents/db';
import { InvalidDeckError, MOMENT_KINDS, parseBars, type DeckQuestion } from '@defigents/eye-test';

const unzip = promisify(gunzip);
/** Ten times what a question weighs: a damaged one cannot fill the memory. */
const MAX_BYTES = 4_000_000;

/** A question as it is saved, with its candles read back and checked. */
export async function deckQuestion(row: Omit<EyeTestQuestionRow, 'deckId'>): Promise<DeckQuestion> {
  const { number, coin, startsAt, marketCost, bars } = row;
  const rule = MOMENT_KINDS.find((x) => x === row.rule);
  if (rule === undefined) throw new InvalidDeckError(`Question ${String(number)}: unknown rule`);
  const at = startsAt.getTime();
  const json = await unzip(bars, { maxOutputLength: MAX_BYTES });
  return { number, coin, at, rule, marketCost, bars: parseBars(JSON.parse(json.toString('utf8')), at) };
}
