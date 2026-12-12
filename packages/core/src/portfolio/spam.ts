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
  // Seen on Gnosis (2026-12-12): "xdai.worldcoin.pm", "lzero.lat".
  'pm',
  'lat',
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
  return (
    LINK.test(text) || hasDomain(text) || CALL_TO_ACTION.test(text) || PICTOGRAPH.test(text) || INVISIBLE.test(text)
  );
}

/** Invisible and formatting characters (zero-width joiners...): used to fake real tickers. */
const INVISIBLE = /\p{Cf}/u;
const LATIN = /\p{Script=Latin}/u;
/** Letters of scripts used for lookalikes of Latin capitals (Lisu "ꓔ", Cyrillic "С", Greek "Τ"...). */
const NON_LATIN_LOOKALIKE = /[\p{Script=Lisu}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Cherokee}]/u;
const COMBINING = /\p{M}/u;

/**
 * Address-poisoning tokens copy a real ticker with lookalike characters: Latin mixed with Lisu,
 * Cyrillic or Greek letters ("EꓔH", "ÚSDС"), Lisu alone ("ꓴꓢꓓ"), or Latin letters with accents
 * ("USḌ₮0" instead of "USD₮0"). Real tickers are plain.
 */
function lookalikeTicker(symbol: string): boolean {
  if (/\p{Script=Lisu}/u.test(symbol)) return true;
  if (LATIN.test(symbol) && NON_LATIN_LOOKALIKE.test(symbol)) return true;
  return LATIN.test(symbol) && COMBINING.test(symbol.normalize('NFD'));
}

/** True when the symbol or the name looks like a scam advertisement or a lookalike of a real ticker. */
export function looksLikeSpam(token: TokenLabel): boolean {
  if (typeof token.symbol === 'string' && lookalikeTicker(token.symbol)) return true;
  return [token.symbol, token.name].some((text) => typeof text === 'string' && suspicious(text));
}
