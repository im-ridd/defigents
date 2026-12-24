import { describe, expect, it } from 'vitest';
import {
  bodyOf,
  contractsOf,
  EMPTY_DRAFT,
  EMPTY_GOAL,
  EMPTY_TASK,
  linkLabel,
  providerIdOf,
  withProposal,
  type GoalDraft,
} from './airdrop-draft.ts';

describe('airdrop draft', () => {
  it('turns what was typed into a card, dropping empty rows', () => {
    const body = bodyOf({
      ...EMPTY_DRAFT,
      name: ' Pacifica ',
      ticker: '$PCF',
      chains: 'Solana, ',
      raised: '12.5M',
      backers: 'Big Fund, Other',
      links: [
        { label: '', url: 'https://app.example', kind: 'app' },
        { label: 'X', url: ' ', kind: 'x' },
      ],
      deadlines: [
        { what: 'Snapshot', date: '2026-12-20' },
        { what: '', date: '2026-12-21' },
      ],
      tasks: [
        { ...EMPTY_TASK, id: 'a', title: 'Trade', repeat: 'weekly', kind: 'trading' },
        { ...EMPTY_TASK, title: ' ' },
      ],
    });
    expect(body.error).toBeNull();
    expect(body.body).toEqual({
      name: 'Pacifica',
      ticker: 'PCF',
      category: 'perp_dex',
      status: 'farming',
      chains: ['Solana'],
      raisedUsd: '12500000',
      backers: ['Big Fund', 'Other'],
      cost: null,
      why: '',
      links: [{ label: 'Link', url: 'https://app.example', kind: 'app' }],
      deadlines: [{ what: 'Snapshot', date: '2026-12-20' }],
      sourceUrl: null,
      defillama: null,
      coingecko: null,
      contracts: [],
      venue: null,
      pointsSource: null,
      tagline: null,
      priority: null,
      risks: [],
      requirements: [],
      capital: null,
      timeNeeded: null,
      keyFacts: [],
      reviewedAt: null,
      published: false,
      referral: null,
      tasks: [{ id: 'a', title: 'Trade', url: null, repeat: 'weekly', kind: 'trading', trading: null }],
    });
  });

  it('writes the volume of a trading task with the plan that can make it, or why there is none', () => {
    const saved = (goal: Partial<GoalDraft>, kind: 'trading' | 'social' = 'trading') =>
      bodyOf({
        ...EMPTY_DRAFT,
        name: 'X',
        tasks: [{ ...EMPTY_TASK, title: 'Trade', kind, trading: { ...EMPTY_GOAL, ...goal } }],
      });
    const goalOf = (...typed: Parameters<typeof saved>) => saved(...typed).body?.tasks[0]?.trading;
    const arch = { volume: '$2,000', until: '2027-01-31', askedBy: 'us', campaign: 'arch' } as const;
    const plan = {
      volumeUsd: '2000',
      everyDays: 7,
      until: '2027-01-31',
      askedBy: 'us',
      campaign: 'arch',
      noPlan: null,
    };
    expect(goalOf(arch)).toEqual(plan);
    // A reason left from before does not stay beside a plan.
    expect(goalOf({ ...arch, noPlan: 'Bots are banned.' })).toEqual(plan);
    expect(goalOf({ volume: '1k', noPlan: ' Bots are banned. ' })).toMatchObject({
      volumeUsd: '1000',
      until: null,
      askedBy: 'campaign',
      campaign: null,
      noPlan: 'Bots are banned.',
    });
    expect(goalOf({ volume: '' })).toBeNull();
    expect(goalOf(arch, 'social')).toBeNull();
    expect(saved({ volume: '1000' }).error).toBe('Trade: say why a plan cannot make its volume.');
    expect(saved({ ...arch, volume: 'a lot' }).error).toMatch(/^Trade: write the volume/);
    expect(saved({ ...arch, volume: '0' }).error).toMatch(/^Trade: write the volume/);
    expect(saved({ ...arch, everyDays: '31' }).error).toMatch(/^Trade: from 1 to 30 days/);
  });

  it('writes our judgement: risks one per line, key facts with their source, drafts until published', () => {
    const body = bodyOf({
      ...EMPTY_DRAFT,
      name: 'Imperial',
      tagline: ' Perp aggregator on Solana ',
      priority: 'high',
      risks: 'Points can be diluted\n\n Team is new ',
      requirements: ['wallet', 'invite_code'],
      capital: '$200+',
      keyFacts: [
        { label: 'Season 1', value: '16% of supply', sourceUrl: '', asOf: '2026-11-24' },
        { label: ' ', value: 'dropped', sourceUrl: '', asOf: '' },
      ],
      reviewedAt: '2026-12-10',
      published: true,
      referral: { url: ' https://example.com/r/ours ', code: '', benefit: '+5% points' },
    }).body;
    expect(body).toMatchObject({
      tagline: 'Perp aggregator on Solana',
      priority: 'high',
      risks: ['Points can be diluted', 'Team is new'],
      requirements: ['wallet', 'invite_code'],
      capital: '$200+',
      timeNeeded: null,
      keyFacts: [{ label: 'Season 1', value: '16% of supply', sourceUrl: null, asOf: '2026-11-24' }],
      reviewedAt: '2026-12-10',
      published: true,
      referral: { url: 'https://example.com/r/ours', code: null, benefit: '+5% points' },
    });
    const tooMany = Array.from({ length: 11 }, (_, i) => `Risk ${String(i)}`).join('\n');
    expect(bodyOf({ ...EMPTY_DRAFT, name: 'X', risks: tooMany }).error).toMatch(/^Risks/);
  });

  it('takes a DefiLlama or CoinGecko id typed or pasted as its page', () => {
    const body = bodyOf({
      ...EMPTY_DRAFT,
      name: 'Hyperliquid',
      defillama: 'https://defillama.com/protocol/Hyperliquid?tvl=true',
      coingecko: ' hyperliquid ',
    }).body;
    expect(body).toMatchObject({ defillama: 'hyperliquid', coingecko: 'hyperliquid' });
    expect(providerIdOf('https://www.coingecko.com/en/coins/stake.link', 'coingecko')).toBe('stake.link');
    expect(providerIdOf('', 'defillama')).toBe('');
    expect(providerIdOf('https://defillama.com/chain/solana', 'defillama')).toBeNull();
    expect(providerIdOf('two words', 'defillama')).toBeNull();
    expect(bodyOf({ ...EMPTY_DRAFT, name: 'X', coingecko: '../x' }).error).toMatch(/^CoinGecko/);
  });

  it('takes contracts and programs one per line, or their explorer pages', () => {
    const program = 'PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu';
    const typed = [
      'https://arbiscan.io/address/0xABCDEF0123456789abcdef0123456789ABCDEF01',
      '',
      `${program}, https://solscan.io/account/${program}`,
    ].join('\n');
    expect(contractsOf(typed)).toEqual(['0xabcdef0123456789abcdef0123456789abcdef01', program]);
    expect(contractsOf('')).toEqual([]);
    expect(contractsOf('0x12')).toBeNull();
    expect(bodyOf({ ...EMPTY_DRAFT, name: 'X', contracts: 'nope!' }).error).toMatch(/^Contracts/);
  });

  it('names the trading venue chosen, none by default', () => {
    expect(bodyOf({ ...EMPTY_DRAFT, name: 'X' }).body?.venue).toBeNull();
    expect(bodyOf({ ...EMPTY_DRAFT, name: 'X', venue: 'pacifica' }).body?.venue).toBe('pacifica');
  });

  it('names the points program read, none by default', () => {
    expect(bodyOf({ ...EMPTY_DRAFT, name: 'X' }).body?.pointsSource).toBeNull();
    expect(bodyOf({ ...EMPTY_DRAFT, name: 'X', pointsSource: 'imperial' }).body?.pointsSource).toBe('imperial');
  });

  it('says what is missing or unreadable', () => {
    expect(bodyOf(EMPTY_DRAFT)).toEqual({ body: null, error: 'The card needs a name.' });
    expect(bodyOf({ ...EMPTY_DRAFT, name: 'X', raised: 'a lot' }).body).toBeNull();
  });
});

const proposed = {
  name: 'Example Perp',
  ticker: 'EXP',
  category: 'perp_dex' as const,
  chains: ['Arbitrum', 'solana'],
  status: 'snapshot' as const,
  raisedUsd: '5000000',
  backers: ['Some Fund'],
  cost: 'low' as const,
  tasks: ['Trade weekly', 'Bridge funds'],
  deadlines: [{ what: 'Snapshot', date: '2026-12-20' }],
  links: ['https://www.example.com/ref', 'https://app.example.com'],
  why: 'Points with a big raise.',
};

describe('withProposal', () => {
  it('makes a new card from the post', () => {
    const draft = withProposal({ ...EMPTY_DRAFT, sourceUrl: 'https://t.me/x/1' }, proposed);
    expect(draft).toMatchObject({
      name: 'Example Perp',
      ticker: 'EXP',
      status: 'snapshot',
      cost: 'low',
      chains: 'Arbitrum, solana',
      raised: '5000000',
      why: 'Points with a big raise.',
      sourceUrl: 'https://t.me/x/1',
      links: [
        { label: 'example.com', url: 'https://www.example.com/ref', kind: 'other' },
        { label: 'app.example.com', url: 'https://app.example.com', kind: 'other' },
      ],
      tasks: [
        { ...EMPTY_TASK, title: 'Trade weekly' },
        { ...EMPTY_TASK, title: 'Bridge funds' },
      ],
    });
  });

  it('adds to a card only what it lacks, and takes the news status', () => {
    const card = {
      ...EMPTY_DRAFT,
      name: 'Example',
      category: 'dex_or_defi' as const,
      chains: 'Solana',
      raised: '7000000',
      why: 'Kept.',
      links: [{ label: 'App', url: 'https://app.example.com', kind: 'app' as const }],
      tasks: [{ ...EMPTY_TASK, id: 't1', title: 'trade weekly', repeat: 'weekly' as const }],
    };
    const draft = withProposal(card, proposed);
    expect(draft).toMatchObject({
      name: 'Example',
      category: 'dex_or_defi',
      status: 'snapshot',
      chains: 'Solana, Arbitrum',
      raised: '7000000',
      why: 'Kept.',
    });
    expect(draft.links.map((l) => l.url)).toEqual(['https://app.example.com', 'https://www.example.com/ref']);
    expect(draft.tasks.map((t) => t.title)).toEqual(['trade weekly', 'Bridge funds']);
    expect(withProposal(draft, { ...proposed, status: null }).status).toBe('snapshot');
  });

  it('labels a link by its site', () => {
    expect(linkLabel('not a url')).toBe('Link');
  });
});
