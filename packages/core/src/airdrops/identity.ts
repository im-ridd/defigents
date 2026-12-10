/**
 * Which project a name means (Fase 2): the channel and the model write the same project in several
 * ways ("Pacifica", "Pacifica Exchange", "Variational Omni" with a variational.io link), and every
 * way must land on one card.
 */

/** A name compared without case, spaces or punctuation: "Hyper Lend" and "hyperlend." are one project. */
export function nameKey(name: string): string {
  return name.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '');
}

/** Trailing words that say what a project is or which round it runs, not which project it is. */
const GENERIC_WORDS = new Set([
  'airdrop',
  'app',
  'campaign',
  'chain',
  'dao',
  'dex',
  'exchange',
  'finance',
  'foundation',
  'io',
  'labs',
  'mainnet',
  'network',
  'official',
  'points',
  'program',
  'protocol',
  'quest',
  'quests',
  'season',
  'testnet',
  'xyz',
]);
/** A round, a phase or a version: "season 2", "s2", "v3", "2". */
const ROUND_WORD = /^(?:[sv]\d+|\d+)$/;

function isGeneric(word: string): boolean {
  return GENERIC_WORDS.has(word) || ROUND_WORD.test(word);
}

/** The text without what is in round brackets ("Linea (Season 2)" is "Linea "). */
function withoutBrackets(text: string): string {
  let depth = 0;
  let kept = '';
  for (const char of text) {
    if (char === '(') depth++;
    else if (char === ')') depth = Math.max(0, depth - 1);
    else kept += depth === 0 ? char : ' ';
  }
  return kept;
}

/**
 * A name reduced to the project it means: without what is in brackets and without trailing generic
 * words, the first word always kept. "Pacifica Exchange", "Linea (Season 2)" and "Linea S2" give
 * "pacifica" and "linea".
 */
export function projectKey(name: string): string {
  const words = withoutBrackets(name)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '');
  let end = words.length;
  while (end > 1 && isGeneric(words[end - 1] ?? '')) end--;
  return words.slice(0, end).join('');
}

/** The host of an http(s) link, without credentials or port (core stays without platform APIs). */
const HOST = /^https?:\/\/(?:[^/?#@]*@)?([^/?#:]+)/i;

/** Second-level labels under a country domain: example.co.uk is "example". */
const COUNTRY_SECOND_LEVEL = new Set(['ac', 'co', 'com', 'edu', 'gov', 'net', 'org']);

/** The name of a link's site without subdomains or top-level domain: app.variational.io is "variational". */
export function siteName(url: string): string | null {
  const host = HOST.exec(url)?.[1];
  if (host === undefined) return null;
  const labels = host.toLowerCase().split('.');
  const top = labels.at(-1) ?? '';
  const second = labels.at(-2);
  if (second === undefined) return null;
  const site = labels.length > 2 && top.length === 2 && COUNTRY_SECOND_LEVEL.has(second) ? labels.at(-3) : second;
  return site === undefined ? null : nameKey(site);
}

/** A site name this short could be anything (x.com, t.me, jup.ag). */
const MIN_SITE_NAME = 4;

/**
 * The keys of a project: its name reduced, and the sites of its links whose name is in the project's
 * own (variational.io for "Variational Omni"). A shared site (x.com, galxe.com, an exchange) is not
 * in the project's name, so it never joins two projects.
 */
export function projectKeys(name: string, links: readonly string[]): string[] {
  const key = projectKey(name);
  if (key === '') return [];
  const full = nameKey(name);
  const keys = new Set([key]);
  for (const link of links) {
    const site = siteName(link);
    if (site !== null && site.length >= MIN_SITE_NAME && full.includes(site)) keys.add(site);
  }
  return [...keys];
}

/** A card of the catalog, as the matching needs it. */
export interface CardRef {
  readonly id: string;
  readonly name: string;
  /** Its links' URLs. */
  readonly links: readonly string[];
}

/**
 * The card a project is: the one of the same name, else the only one sharing a key with it. Null
 * when none does, or when several do and the choice would be a guess.
 */
export function matchingCard(
  project: { readonly name: string; readonly links: readonly string[] },
  cards: readonly CardRef[],
): CardRef | null {
  const exact = nameKey(project.name);
  const same = cards.find((card) => nameKey(card.name) === exact);
  if (same) return same;
  const keys = new Set(projectKeys(project.name, project.links));
  const sharing = cards.filter((card) => projectKeys(card.name, card.links).some((key) => keys.has(key)));
  return sharing.length === 1 ? (sharing[0] ?? null) : null;
}

/** A key this short is too common to suggest anything ("x", "a"). */
const MIN_SIMILAR_KEY = 2;

const singular = (key: string): string => (key.length > 3 && key.endsWith('s') ? key.slice(0, -1) : key);

/**
 * Whether two names may be the same project though their keys differ (A7): a plural ("xStock" and
 * "xStocks"), or one the start of the other ("Tx" and "TxFlow", "VAR" and "Variational"). Only a
 * hint for the curator: "True" and "True North" may well be two projects.
 */
export function similarNames(a: string, b: string): boolean {
  const [x, y] = [singular(projectKey(a)), singular(projectKey(b))];
  if (x.length < MIN_SIMILAR_KEY || y.length < MIN_SIMILAR_KEY) return false;
  if (x === y) return projectKey(a) !== projectKey(b);
  return x.startsWith(y) || y.startsWith(x);
}
