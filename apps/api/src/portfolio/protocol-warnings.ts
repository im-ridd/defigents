import {
  compareDecimals,
  decimal,
  divideDecimals,
  roundDecimal,
  type DecimalString,
  type RiskNote,
} from '@defigents/core';

/**
 * The warnings of a protocol and of a pool in plain English (ADR 0020): what the interface shows
 * next to an emerging protocol or a pool its own protocol flags. Pure.
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "$862K", "$40M", "$1.2B": enough to judge a size. */
export function compactUsd(value: DecimalString): string {
  const steps: readonly [string, string][] = [
    ['1000000000', 'B'],
    ['1000000', 'M'],
    ['1000', 'K'],
  ];
  for (const [size, unit] of steps) {
    if (compareDecimals(value, decimal(size)) >= 0) {
      const scaled = divideDecimals(value, decimal(size), 2) ?? decimal('0');
      const digits = compareDecimals(scaled, decimal('10')) >= 0 ? 0 : 1;
      return `$${roundDecimal(scaled, digits)}${unit}`;
    }
  }
  return `$${roundDecimal(value, 0)}`;
}

function noteText(note: RiskNote): string {
  switch (note.kind) {
    case 'young':
      return note.months < 1 ? 'Listed less than a month ago' : `Listed ${String(note.months)} months ago`;
    case 'no-audit':
      return 'No audit on record';
    case 'small':
      return `Only ${compactUsd(note.tvlUsd)} deposited in the protocol`;
    case 'tvl-drop':
      return `Deposits down ${roundDecimal(decimal(note.percent.replace('-', '')), 0)}% in a week`;
    case 'hack': {
      const when = `${MONTHS[note.at.getUTCMonth()] ?? ''} ${String(note.at.getUTCFullYear())}`;
      return note.lostUsd === null ? `Hacked in ${when}` : `Hacked in ${when} (${compactUsd(note.lostUsd)} lost)`;
    }
  }
}

/** The protocol marks the pool for experts (Sky's "Expert Mode"): its own warning of extra risk. */
export function isExpertPool(poolMeta: string | null): boolean {
  return poolMeta !== null && /expert/i.test(poolMeta);
}

/** Warnings of the protocol's notes, then the pool's own flag. */
export function warningsOf(notes: readonly RiskNote[], poolMeta: string | null): string[] {
  const texts = notes.map(noteText);
  if (isExpertPool(poolMeta)) texts.push(`The protocol flags this pool as "${poolMeta ?? ''}": extra risk`);
  return texts;
}
