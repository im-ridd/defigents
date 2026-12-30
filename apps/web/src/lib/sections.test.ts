import { describe, expect, it } from 'vitest';
import { agentsTab, navSections, placeOf, smartMoneyTab } from './sections.ts';

const at = (address: string, operator = false) => {
  const [path = '/', search = ''] = address.split('?');
  return placeOf(path, new URLSearchParams(search), operator);
};

describe('where an address stands', () => {
  it.each([
    ['/', 'portfolio', 'overview'],
    ['/coin?key=solana', 'portfolio', 'overview'],
    ['/analytics?wallet=w1', 'portfolio', 'analytics'],
    ['/activity', 'portfolio', 'activity'],
    ['/agents', 'agents', 'overview'],
    ['/agents?tab=bots', 'agents', 'bots'],
    ['/agents/wallet?id=1', 'agents', 'wallets'],
    ['/agents/bot?id=1', 'agents', 'bots'],
    ['/agents/bot?id=1&from=lab', 'agents', 'lab'],
    ['/agents/lab/ideas', 'agents', 'lab'],
    ['/earn', 'earn', 'overview'],
    ['/earn?tab=lending', 'earn', 'positions'],
    ['/airdrops/project?id=1', 'earn', 'airdrops'],
    ['/smart-money?tab=feed', 'smartMoney', 'following'],
  ])('%s', (address, section, tab) => {
    expect(at(address)).toEqual({ section, tab });
  });

  it('leaves the tab out where the page belongs to none', () => {
    expect(at('/swap', true)).toEqual({ section: 'swap' });
    expect(at('/swap/referrals', true)).toEqual({ section: 'swap' });
    expect(at('/smart-money/trader?address=0x1')).toEqual({ section: 'smartMoney' });
  });

  it('gives the account pages no section', () => {
    expect(at('/security')).toBeUndefined();
    expect(at('/wallets')).toBeUndefined();
  });
});

describe('the tab an address asks for', () => {
  it('opens the operator tabs only to the operator', () => {
    expect(agentsTab('lab', true)).toBe('lab');
    expect(agentsTab('lab', false)).toBe('overview');
    expect(smartMoneyTab(null, true)).toBe('news');
    expect(smartMoneyTab('news', false)).toBe('overview');
  });

  it('keeps the links of before the reorders', () => {
    expect(agentsTab('security', false)).toBe('wallets');
    expect(smartMoneyTab('positioning', false)).toBe('coins');
  });
});

describe('the menu', () => {
  const menu = (address: string, wallet?: string, operator = false) =>
    navSections(at(address, operator), wallet, operator);
  const names = (sections: ReturnType<typeof menu>) => sections.map((s) => s.label);

  it('shows Swap, the Lab and the news only to the operator', () => {
    expect(names(menu('/'))).toEqual(['Portfolio', 'Agents', 'Earn', 'Smart Money']);
    expect(names(menu('/', undefined, true))).toEqual(['Portfolio', 'Agents', 'Swap', 'Earn', 'Smart Money']);
    const tabs = (address: string, operator: boolean) =>
      menu(address, undefined, operator).flatMap((s) => s.tabs.map((t) => t.label));
    expect(tabs('/agents', false)).toEqual(['Overview', 'Wallets', 'Bots']);
    expect(tabs('/agents', true)).toEqual(['Overview', 'Wallets', 'Bots', 'Lab']);
    expect(tabs('/smart-money', true)[0]).toBe('News');
  });

  it('opens only the section of the page, with one tab selected', () => {
    const sections = menu('/earn?tab=ideas');
    expect(sections.filter((s) => s.active).map((s) => s.label)).toEqual(['Earn']);
    expect(sections.filter((s) => s.tabs.length > 0)).toHaveLength(1);
    expect(sections.flatMap((s) => s.tabs).filter((t) => t.active)).toEqual([
      { label: 'Ideas', href: '/earn?tab=ideas', active: true },
    ]);
  });

  it('opens no section on the account pages', () => {
    expect(menu('/security').some((s) => s.active || s.tabs.length > 0)).toBe(false);
  });

  it('keeps the picked wallet where the pages show it', () => {
    const [portfolio, , earn] = menu('/', 'w1');
    expect(portfolio?.tabs.map((t) => t.href)).toEqual(['/?wallet=w1', '/analytics?wallet=w1', '/activity?wallet=w1']);
    expect(earn?.href).toBe('/earn?wallet=w1');
    const tabs = (address: string) => menu(address, 'w1').flatMap((s) => s.tabs.map((t) => t.href));
    expect(tabs('/earn')).toContain('/earn?wallet=w1&tab=ideas');
    expect(tabs('/smart-money')).toContain('/smart-money?tab=coins');
  });
});
