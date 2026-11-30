/**
 * Heuristic spam check on token metadata, for tokens no provider has judged (ADR 0012).
 * Scam airdrops advertise themselves: a link, a "claim" call to action or emoji in the name.
 * Real tokens almost never do. The check is conservative and only looks at symbol and name.
 */

/** Links: a scheme, `www.` or a short-link host. */
const LINK = /https?:|www\.|t\.me\/|t\.ly\//i;

/** A dot followed by letters: candidate top-level domain, checked against TLDS. */
const DOMAIN_SUFFIX = /\.([a-z]{2,7})\b/gi;
const TLDS = new Set([
  'com',
  'io',
  'org',
  'net',
  'xyz',
  'app',
  'site',
  'online',
  'top',
  'vip',
  'cc',
  'gg',
  'fun',
  'lol',
  'pro',
  'info',
  'live',
  // Seen in live scam tokens.
  'cab',
  'cfd',
  'claims',
  'events',
  'farm',
  'gifts',
  'promo',
  'us',
]);

function hasDomain(text: string): boolean {
  return [...text.matchAll(DOMAIN_SUFFIX)].some((match) => TLDS.has((match[1] ?? '').toLowerCase()));
}

/** Calls to action typical of scam tokens. */
const CALL_TO_ACTION = /\b(?:claim|airdrop|rewards?|redeem|voucher|giveaway|visit|bonus)\b/i;

/** Pictographs (✅, 🎁, 🔥…): legitimate tickers do not use them. */
const PICTOGRAPH = /\p{Extended_Pictographic}/u;

export interface TokenLabel {
  readonly symbol?: string | null | undefined;
  readonly name?: string | null | undefined;
}

function suspicious(text: string): boolean {
  return LINK.test(text) || hasDomain(text) || CALL_TO_ACTION.test(text) || PICTOGRAPH.test(text);
}

/** True when the symbol or the name looks like a scam advertisement. */
export function looksLikeSpam(token: TokenLabel): boolean {
  return [token.symbol, token.name].some((text) => typeof text === 'string' && suspicious(text));
}
