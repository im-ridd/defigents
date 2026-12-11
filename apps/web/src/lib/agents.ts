import type { ManagedWalletView, WalletGoal } from '@defigents/api-contract';

/** What a managed wallet is for (ADR 0040): it decides what its bots may do once they exist. */
export const GOALS: readonly { value: WalletGoal; label: string; hint: string }[] = [
  { value: 'trading', label: 'Trading', hint: 'Buying and selling, with your strategies' },
  { value: 'airdrops', label: 'Airdrops', hint: 'Farming points and future airdrops' },
  { value: 'arbitrage', label: 'Arbitrage', hint: 'Price gaps between venues' },
  { value: 'funding', label: 'Funding', hint: 'Funding rates and delta-neutral positions' },
  { value: 'other', label: 'Other', hint: 'Anything else' },
];

export function goalLabel(goal: WalletGoal): string {
  return GOALS.find((g) => g.value === goal)?.label ?? goal;
}

/** Words of a recovery phrase as shown: one per numbered cell. */
export function phraseWords(phrase: string): string[] {
  return phrase.trim().split(/\s+/u);
}

/** Words of a created phrase: a confirmation started again picks its own positions. */
export const CREATED_PHRASE_WORDS = 24;

/** Two distinct 1-based positions, in order, from `random` (0 ≤ x < 1). */
export function pickPositions(words: number, random: () => number = Math.random): number[] {
  const first = 1 + Math.floor(random() * words);
  let second = 1 + Math.floor(random() * (words - 1));
  if (second >= first) second += 1;
  return [first, second].sort((a, b) => a - b);
}

/** Active wallets per goal, in the order of `GOALS`, without the empty ones. */
export function goalCounts(
  wallets: readonly ManagedWalletView[],
): { goal: WalletGoal; label: string; count: number }[] {
  return GOALS.map((g) => ({
    goal: g.value,
    label: g.label,
    count: wallets.filter((w) => w.state === 'active' && w.goal === g.value).length,
  })).filter((g) => g.count > 0);
}

/** Whole minutes until `iso`, never below zero. */
export function minutesLeft(iso: string, now: number = Date.now()): number {
  return Math.max(0, Math.ceil((Date.parse(iso) - now) / 60_000));
}

/** At least this long, as the signer requires (ADR 0041). */
export const MIN_PASSPHRASE = 16;

/** Why a new platform passphrase cannot be used yet, or null when it can. */
export function passphraseProblem(passphrase: string, repeated: string): string | null {
  if (passphrase.length < MIN_PASSPHRASE) return `At least ${String(MIN_PASSPHRASE)} characters`;
  if (passphrase !== repeated) return 'The two passphrases differ';
  return null;
}

/** A phrase as wallet apps take it when pasted: the words in order, one space apart. */
export function phraseLine(secret: string): string {
  return phraseWords(secret).join(' ');
}

/** The text of a downloaded backup: the words numbered in order and on one line, or the single key. */
export function backupText(walletName: string, secret: string): string {
  const words = phraseWords(secret);
  const body =
    words.length > 1
      ? [
          'Recovery phrase, in order:',
          ...words.map((w, i) => `${String(i + 1).padStart(2, ' ')}. ${w}`),
          '',
          'On one line:',
          words.join(' '),
        ]
      : ['Private key:', secret.trim()];
  return [
    `DeFiGents managed wallet: ${walletName}`,
    'Anyone with this text controls the funds. Keep it offline and delete this file once stored safely.',
    '',
    ...body,
    '',
  ].join('\n');
}

/** `defigents-airdrop-farming-backup.txt`: letters and digits of the name only. */
export function backupFileName(walletName: string): string {
  const slug = walletName
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((part) => part !== '')
    .join('-');
  return `defigents-${slug === '' ? 'wallet' : slug}-backup.txt`;
}

/** A copied phrase leaves the clipboard after this long (when the page still has the focus). */
export const CLIPBOARD_CLEAR_MS = 60_000;
