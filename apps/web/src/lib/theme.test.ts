import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PAGE_COLOR, PART_FILLS, type ColorName } from './theme.ts';

const css = readFileSync(new URL('../app/theme.css', import.meta.url), 'utf8');

function valueOf(name: string): string {
  const found = new RegExp(`--color-${name}: (#[0-9a-f]{6});`).exec(css)?.[1];
  if (found === undefined) throw new Error(`No colour named ${name}`);
  return found;
}

/** Relative luminance (WCAG 2). */
function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
    const part = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(one: string, other: string): number {
  const [high = 0, low = 0] = [luminance(valueOf(one)), luminance(valueOf(other))].toSorted((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

describe('theme', () => {
  it('gives the browser the page colour of the style sheet', () => {
    expect(PAGE_COLOR).toBe(valueOf('page'));
  });

  it('has a colour behind each part of a whole', () => {
    for (const part of PART_FILLS) expect(css).toContain(`--color-${part.slice('bg-'.length)}: #`);
  });

  it('keeps the pieces of a whole visible on the page', () => {
    const pieces = [...css.matchAll(/--color-((?:part|net)-[a-z0-9]+):/g)].map((found) => found[1] ?? '');
    for (const piece of pieces) expect(contrast(piece, 'page'), piece).toBeGreaterThanOrEqual(3);
  });

  const texts: ColorName[] = ['ink', 'sub', 'mute', 'gain', 'loss', 'warn', 'accent'];
  const surfaces: ColorName[] = ['page', 'panel', 'raised', 'strong'];
  it.each(texts.flatMap((text) => surfaces.map((surface) => [text, surface] as const)))(
    'keeps %s readable on %s',
    (text, surface) => {
      expect(contrast(text, surface)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each(['ink', 'gain', 'loss', 'warn', 'accent'] as const)('keeps dark text readable on a %s button', (fill) => {
    expect(contrast('page', fill)).toBeGreaterThanOrEqual(4.5);
  });
});
