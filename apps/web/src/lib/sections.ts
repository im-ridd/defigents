import { EARN_TABS, earnPlace } from './earn-view.ts';
import { sectionHref } from './wallet-scope.ts';

/**
 * The map of the app: its sections, their tabs, and where each address stands in it. The side menu,
 * the phone's bottom bar and the pages with tabs all read it from here.
 */

export interface TabOption<T extends string = string> {
  readonly value: T;
  readonly label: string;
}

export type AgentsTab = 'overview' | 'wallets' | 'bots' | 'lab';

const AGENTS_TABS: readonly TabOption<AgentsTab>[] = [
  { value: 'overview', label: 'Overview' },
  { value: 'wallets', label: 'Wallets' },
  { value: 'bots', label: 'Bots' },
];
/** The trials of the platform's own account: for anyone else the tab does not exist. */
const AGENTS_OPERATOR_TABS: typeof AGENTS_TABS = [...AGENTS_TABS, { value: 'lab', label: 'Lab' }];

/** Where the tabs of before the reorder went: their links keep working. */
const FORMER_AGENTS_TABS: Readonly<Record<string, AgentsTab>> = { log: 'overview', security: 'wallets' };

export const agentsTabs = (operator: boolean): typeof AGENTS_TABS => (operator ? AGENTS_OPERATOR_TABS : AGENTS_TABS);

/** The tab an address of Agents asks for; without one, the first. */
export function agentsTab(value: string | null, operator: boolean): AgentsTab {
  return agentsTabs(operator).find((t) => t.value === value)?.value ?? FORMER_AGENTS_TABS[value ?? ''] ?? 'overview';
}

export type MarketTab = 'news' | 'overview' | 'coins' | 'following' | 'discover';

const MARKET_TABS: readonly TabOption<MarketTab>[] = [
  { value: 'coins', label: 'Coins' },
  { value: 'following', label: 'Following' },
  { value: 'discover', label: 'Discover' },
];
/** The first tab: the operator tries the news (ADR 0066) before everyone else, who has the same page without them. */
const FIRST_MARKET_TAB: TabOption<MarketTab> = { value: 'overview', label: 'Overview' };
const OPERATOR_FIRST_MARKET_TAB: TabOption<MarketTab> = { value: 'news', label: 'News' };
const MARKET_TABS_OF_ALL = [FIRST_MARKET_TAB, ...MARKET_TABS];
const MARKET_TABS_OF_OPERATOR = [OPERATOR_FIRST_MARKET_TAB, ...MARKET_TABS];

/** Tabs of earlier versions, when this was Smart Money: an old link still opens where its content went. */
const FORMER_MARKET_TABS: Readonly<Record<string, MarketTab>> = {
  positioning: 'coins',
  feed: 'following',
  traders: 'following',
};

export const marketTabs = (operator: boolean): readonly TabOption<MarketTab>[] =>
  operator ? MARKET_TABS_OF_OPERATOR : MARKET_TABS_OF_ALL;

/** The tab an address of Market asks for; without one, the first. */
export function marketTab(value: string | null, operator: boolean): MarketTab {
  return (
    marketTabs(operator).find((t) => t.value === value)?.value ??
    FORMER_MARKET_TABS[value ?? ''] ??
    (operator ? 'news' : 'overview')
  );
}

export type SectionId = 'portfolio' | 'agents' | 'swap' | 'earn' | 'market';

interface Section {
  readonly id: SectionId;
  readonly label: string;
  readonly href: string;
  /** The tabs that are pages of their own, by their address; the others are `?tab=` of the section's page. */
  readonly pages?: Readonly<Record<string, string>>;
  readonly tabs: (operator: boolean) => readonly TabOption[];
  /** Only the platform's own account sees it. */
  readonly operator?: boolean;
}

type PortfolioTab = 'overview' | 'analytics' | 'activity';

/** On phones there is no row for them: the analytics open from the total, the activity from its latest rows. */
const PORTFOLIO_TABS: readonly TabOption<PortfolioTab>[] = [
  { value: 'overview', label: 'Overview' },
  { value: 'analytics', label: 'Analytics' },
  { value: 'activity', label: 'Activity' },
];
/** Each tab of the portfolio is a page of its own. */
const PORTFOLIO_PAGES: Readonly<Record<PortfolioTab, string>> = {
  overview: '/',
  analytics: '/analytics',
  activity: '/activity',
};

const SECTIONS: readonly Section[] = [
  {
    id: 'portfolio',
    label: 'Portfolio',
    href: '/',
    pages: PORTFOLIO_PAGES,
    tabs: () => PORTFOLIO_TABS,
  },
  // Managed wallets and their bots (ADR 0040).
  { id: 'agents', label: 'Agents', href: '/agents', tabs: agentsTabs },
  // Swaps with a deposit address (ADR 0056): only the operator sees them until they open to everyone.
  { id: 'swap', label: 'Swap', href: '/swap', tabs: () => [], operator: true },
  { id: 'earn', label: 'Earn', href: '/earn', tabs: () => EARN_TABS },
  // News, coins and other people's wallets (ADR 0032): not scoped by the wallet switcher.
  { id: 'market', label: 'Market', href: '/market', tabs: marketTabs },
];

type Query = Pick<URLSearchParams, 'get'>;

/** Where an address stands; the tab is absent on a page that belongs to none of them. */
export interface Place {
  readonly section: SectionId;
  readonly tab?: string;
}

/** Whether `page` is `base` or something under it. */
const isUnder = (page: string, base: string): boolean => page === base || page.startsWith(`${base}/`);

/** The pages inside a section, the most precise address first: a card of the airdrops is in Earn. */
const PLACES: readonly { base: string; place: (query: Query, operator: boolean) => Place }[] = [
  { base: '/analytics', place: () => ({ section: 'portfolio', tab: 'analytics' }) },
  { base: '/activity', place: () => ({ section: 'portfolio', tab: 'activity' }) },
  { base: '/coin', place: () => ({ section: 'portfolio', tab: 'overview' }) },
  { base: '/agents/wallet', place: () => ({ section: 'agents', tab: 'wallets' }) },
  { base: '/agents/lab', place: () => ({ section: 'agents', tab: 'lab' }) },
  {
    base: '/agents/bot',
    place: (query) => ({ section: 'agents', tab: query.get('from') === 'lab' ? 'lab' : 'bots' }),
  },
  { base: '/agents/strategy', place: () => ({ section: 'agents', tab: 'bots' }) },
  {
    base: '/agents',
    place: (query, operator) => ({ section: 'agents', tab: agentsTab(query.get('tab'), operator) }),
  },
  { base: '/swap', place: () => ({ section: 'swap' }) },
  { base: '/airdrops', place: () => ({ section: 'earn', tab: 'airdrops' }) },
  { base: '/earn', place: (query) => ({ section: 'earn', tab: earnPlace(query).tab }) },
  { base: '/market/trader', place: () => ({ section: 'market' }) },
  {
    base: '/market',
    place: (query, operator) => ({ section: 'market', tab: marketTab(query.get('tab'), operator) }),
  },
];

/** The section and the tab of an address; undefined on the account pages, which belong to no section. */
export function placeOf(pathname: string, query: Query, operator: boolean): Place | undefined {
  if (pathname === '/') return { section: 'portfolio', tab: 'overview' };
  return PLACES.find((p) => isUnder(pathname, p.base))?.place(query, operator);
}

export interface NavTab {
  readonly label: string;
  readonly href: string;
  readonly active: boolean;
}

export interface NavSection extends NavTab {
  readonly id: SectionId;
  /** The tabs of the open section; none for the others. */
  readonly tabs: readonly NavTab[];
}

/** An address with `tab` in its query, keeping what the query already says (the wallet picked). */
function withTab(href: string, tab: string): string {
  const [path = '', search = ''] = href.split('?');
  const query = new URLSearchParams(search);
  query.set('tab', tab);
  return `${path}?${query.toString()}`;
}

/** The menu as it stands on an address: its links keep the wallet picked in the switcher. */
export function navSections(place: Place | undefined, walletId: string | undefined, operator: boolean): NavSection[] {
  return SECTIONS.filter((s) => s.operator !== true || operator).map((section) => {
    const active = section.id === place?.section;
    const tabHref = (tab: string): string => {
      const page = section.pages?.[tab];
      return page === undefined ? withTab(sectionHref(walletId, section.href), tab) : sectionHref(walletId, page);
    };
    return {
      id: section.id,
      label: section.label,
      href: sectionHref(walletId, section.href),
      active,
      tabs: active
        ? section.tabs(operator).map((t) => ({
            label: t.label,
            href: tabHref(t.value),
            active: t.value === place.tab,
          }))
        : [],
    };
  });
}
