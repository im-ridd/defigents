import { describe, expect, it } from 'vitest';
import { levelsGutter } from './chart-gutter.ts';

describe('the room for the values of a chart', () => {
  it('follows the longest value, plus the gap and the distance from the edge', () => {
    expect(levelsGutter(['$1K', '$97.1K'], 12)).toBe(64);
  });

  it('grows for the long prices of small coins', () => {
    expect(levelsGutter(['$0.00001234'], 12)).toBeGreaterThan(levelsGutter(['$97.1K'], 12));
  });

  it('keeps only the gap and the edge without values', () => {
    expect(levelsGutter([], 12)).toBe(22);
  });
});
