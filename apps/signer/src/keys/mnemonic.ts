import { randomBytes, randomInt } from 'node:crypto';
import { entropyToMnemonic, mnemonicToSeedSync, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english';
import { wipe } from './bytes.ts';

/** Words of a phrase created by the app (ADR 0039: 24 words, 256 bits of entropy). */
export const NEW_PHRASE_WORDS = 24;
/** Word counts accepted on import (BIP-39). */
const IMPORT_WORD_COUNTS: ReadonlySet<number> = new Set([12, 15, 18, 21, 24]);
/** How many words the user confirms before a created wallet becomes active. */
export const CONFIRMATION_WORDS = 2;

/** A new 24-word English BIP-39 phrase from the operating system's cryptographic generator. */
export function generateMnemonic(): string {
  const entropy = randomBytes(32);
  try {
    return entropyToMnemonic(entropy, wordlist);
  } finally {
    wipe(entropy);
  }
}

function words(phrase: string): string[] {
  return phrase.trim().toLowerCase().split(/\s+/u).filter(Boolean);
}

/**
 * The phrase in canonical form (lower case, single spaces) when it is a valid English BIP-39 phrase
 * of an accepted length with a correct checksum; otherwise `undefined`.
 */
export function normalizeMnemonic(input: string): string | undefined {
  const list = words(input);
  if (!IMPORT_WORD_COUNTS.has(list.length)) return undefined;
  const phrase = list.join(' ');
  return validateMnemonic(phrase, wordlist) ? phrase : undefined;
}

/** The 64-byte BIP-39 seed of a valid phrase (no BIP-39 passphrase: MetaMask and Phantom use none). */
export function mnemonicSeed(phrase: string): Uint8Array {
  return mnemonicToSeedSync(phrase);
}

export function wordCount(phrase: string): number {
  return words(phrase).length;
}

/** Distinct random positions (1-based, ascending) the user must confirm. */
export function pickConfirmationPositions(count: number, words = CONFIRMATION_WORDS): number[] {
  if (!Number.isInteger(count) || count < words) throw new RangeError('phrase too short to confirm');
  const picked = new Set<number>();
  while (picked.size < words) picked.add(randomInt(1, count + 1));
  return [...picked].sort((a, b) => a - b);
}

export interface ConfirmationAnswer {
  /** 1-based position of the word in the phrase. */
  position: number;
  word: string;
}

/** True when at least two distinct positions are answered and every answered word is right. */
export function confirmationMatches(phrase: string, answers: readonly ConfirmationAnswer[]): boolean {
  const list = words(phrase);
  const positions = new Set(answers.map((a) => a.position));
  if (positions.size !== answers.length || positions.size < CONFIRMATION_WORDS) return false;
  return answers.every((a) => list[a.position - 1] === a.word.trim().toLowerCase());
}
