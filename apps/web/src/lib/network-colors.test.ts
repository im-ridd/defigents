import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { networkFill } from './network-colors.ts';

describe('the colour of a network', () => {
  it('is its own, wherever it stands', () => {
    expect(networkFill('eip155:56', 0)).toBe('bg-net-bnb');
    expect(networkFill('eip155:56', 4)).toBe('bg-net-bnb');
    expect(networkFill('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', 2)).toBe('bg-net-solana');
  });

  it('comes from the parts of a whole when it has none', () => {
    expect(networkFill('eip155:7777777', 0)).toBe('bg-part-1');
    expect(networkFill('eip155:7777777', 6)).toBe('bg-part-1');
  });

  it('is in the style sheet for every network of the list', () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
    const css = read('../app/theme.css');
    const names = [...read('./network-colors.ts').matchAll(/'bg-(net-[a-z]+)'/g)].map((found) => found[1] ?? '');
    expect(names.length).toBeGreaterThan(20);
    for (const name of names) expect(css).toContain(`--color-${name}: #`);
  });
});
