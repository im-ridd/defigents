import { describe, expect, it } from 'vitest';
import { matchingCard, nameKey, projectKey, projectKeys, siteName, similarNames } from './identity.ts';

describe('airdrop project identity', () => {
  it('compares names without case, spaces or punctuation', () => {
    expect(nameKey('Hyper Lend.')).toBe(nameKey('hyperlend'));
    expect(nameKey('Ōkami')).toBe('ōkami');
  });

  it('reduces a name to the project, without brackets and trailing generic words', () => {
    expect(projectKey('Pacifica Exchange')).toBe('pacifica');
    expect(projectKey('Linea (Season 2)')).toBe('linea');
    expect(projectKey('Linea S2')).toBe('linea');
    expect(projectKey('Monad Testnet')).toBe('monad');
    expect(projectKey('Variational Omni')).toBe('variationalomni');
    expect(projectKey('Protocol')).toBe('protocol');
    expect(projectKey('  ')).toBe('');
  });

  it('names the site of a link', () => {
    expect(siteName('https://omni.variational.io/ref?x=1')).toBe('variational');
    expect(siteName('https://www.example.co.uk/a')).toBe('example');
    expect(siteName('https://hyper-lend.finance')).toBe('hyperlend');
    expect(siteName('not a link')).toBeNull();
    expect(siteName('https://localhost')).toBeNull();
  });

  it('keys a project by its name and by the sites named like it, never by a shared site', () => {
    expect(projectKeys('Variational Omni', ['https://omni.variational.io', 'https://x.com/variational_io'])).toEqual([
      'variationalomni',
      'variational',
    ]);
    expect(projectKeys('Kaito', ['https://www.binance.com/en/alpha', 'https://galxe.com/kaito'])).toEqual(['kaito']);
    expect(projectKeys('', ['https://kaito.ai'])).toEqual([]);
  });

  it('finds the card of a project: same name first, else the only one sharing a key', () => {
    const cards = [
      { id: 'var', name: 'Variational', links: ['https://variational.io'] },
      { id: 'pac', name: 'Pacifica', links: [] },
      { id: 'pac-x', name: 'Pacifica Exchange', links: [] },
    ];
    expect(matchingCard({ name: 'variational', links: [] }, cards)?.id).toBe('var');
    expect(matchingCard({ name: 'Variational Omni', links: ['https://omni.variational.io'] }, cards)?.id).toBe('var');
    expect(matchingCard({ name: 'Variational Omni', links: [] }, cards)).toBeNull();
    expect(matchingCard({ name: 'Pacifica Exchange', links: [] }, cards)?.id).toBe('pac-x');
    expect(matchingCard({ name: 'Pacifica Protocol', links: [] }, cards)).toBeNull();
    expect(matchingCard({ name: 'Imperial', links: [] }, cards)).toBeNull();
  });
});

describe('similarNames', () => {
  it('hints at plurals and at a name that starts another', () => {
    expect(similarNames('xSTOCK', 'xStocks')).toBe(true);
    expect(similarNames('Tx', 'TxFlow')).toBe(true);
    expect(similarNames('VAR', 'Variational')).toBe(true);
    expect(similarNames('Aligned', 'AlignedLayer')).toBe(true);
  });

  it('says nothing of the same name, of different names, or of a single letter', () => {
    expect(similarNames('Saturn', 'SATURN')).toBe(false);
    expect(similarNames('Saturn', 'Extended')).toBe(false);
    expect(similarNames('X', 'Xenon')).toBe(false);
  });
});
