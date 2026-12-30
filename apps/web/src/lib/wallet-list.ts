import type { WalletSummary } from '@defigents/api-contract';
import { familyLabel } from './format.ts';

/** The page of the wallets: what it lists, in which groups and in which order. Values only to display and sort. */

type Values = ReadonlyMap<string, string>;

/** Comma-separated tags, each once. */
export function parseTags(text: string): string[] {
  return [
    ...new Set(
      text
        .split(',')
        .map((t) => t.trim())
        .filter((t) => t.length > 0),
    ),
  ];
}

/** Whether the name, the address, the network or a tag of a wallet contains the search. */
function matches(wallet: WalletSummary, search: string): boolean {
  const text = search.trim().toLowerCase();
  if (text === '') return true;
  return [wallet.label, wallet.address, ...wallet.tags, familyLabel(wallet.family, wallet.address)].some((v) =>
    v.toLowerCase().includes(text),
  );
}

/** The sum of the values known; null when none is. */
export function sumUsd(values: readonly (string | undefined)[]): string | null {
  const known = values.filter((v): v is string => v !== undefined);
  return known.length === 0 ? null : String(known.reduce((t, v) => t + Number(v), 0));
}

export interface WalletGroup {
  readonly title: string;
  readonly wallets: readonly WalletSummary[];
  readonly totalUsd: string | null;
}

export interface WalletList {
  /** Everything followed, exchanges and entries by hand included; the wallets of Agents are apart. */
  readonly followed: readonly WalletSummary[];
  /** The wallets on a network the search finds, one group per family (EVM, Solana…). */
  readonly groups: readonly WalletGroup[];
  /** The wallets of Agents the search finds: outside the total (Agents 1b). */
  readonly managed: readonly WalletSummary[];
}

/** Groups and wallets, the most valuable first. */
export function walletList(wallets: readonly WalletSummary[], values: Values, search: string): WalletList {
  const byValue = (a: WalletSummary, b: WalletSummary): number =>
    Number(values.get(b.id) ?? '0') - Number(values.get(a.id) ?? '0');
  const followed = wallets.filter((w) => w.managedWalletId === null);
  const onChain = followed
    .filter((w) => w.family !== 'cex' && w.family !== 'manual' && matches(w, search))
    .toSorted(byValue);
  const groups = [...Map.groupBy(onChain, (w) => familyLabel(w.family, w.address))]
    .map(([title, members]) => ({ title, wallets: members, totalUsd: sumUsd(members.map((w) => values.get(w.id))) }))
    .toSorted((a, b) => Number(b.totalUsd ?? '0') - Number(a.totalUsd ?? '0'));
  const managed = wallets.filter((w) => w.managedWalletId !== null && matches(w, search)).toSorted(byValue);
  return { followed, groups, managed };
}
