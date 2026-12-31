import type { ActivityItem, AgentOperationView, SwapOrderView } from '@defigents/api-contract';
import { swapStatus } from './agents-swap.ts';
import { changesLeft } from './venue-progress.ts';

/**
 * What a managed wallet did, in one list: its transactions on chain, and what was sent and swapped from the app. The
 * same movement is there once: the transaction tells it, with what the app knows of it beside. Pure: the page draws it.
 */

/** Asked from the app: a send (a move to or from a venue too) or a swap. */
export type OwnMove =
  | { readonly kind: 'send'; readonly operation: AgentOperationView }
  | { readonly kind: 'swap'; readonly swap: SwapOrderView };

export type WalletEntry =
  | { readonly kind: 'chain'; readonly at: string; readonly item: ActivityItem; readonly own: OwnMove | null }
  | { readonly kind: 'own'; readonly at: string; readonly own: OwnMove };

export interface WalletActivityLists {
  /** Still to be finished, an order that waits for its price too: they come first, whatever their age. */
  readonly underWay: readonly OwnMove[];
  /** The newest first. */
  readonly past: readonly WalletEntry[];
}

export const moveId = (own: OwnMove): string => (own.kind === 'send' ? own.operation.id : own.swap.id);

const hashOf = (own: OwnMove): string | null => (own.kind === 'send' ? own.operation.txHash : own.swap.txHash);

/** EVM hashes are the same in any case, Solana's signatures are not. */
const hashKey = (hash: string): string => (hash.startsWith('0x') ? hash.toLowerCase() : hash);

/** When it happened, or came to nothing. */
function timeOf(own: OwnMove): string {
  if (own.kind === 'swap') return own.swap.finishedAt ?? own.swap.createdAt;
  const { arrivedAt, sentAt, createdAt } = own.operation;
  return arrivedAt ?? sentAt ?? createdAt;
}

const isUnderWay = (own: OwnMove, now: number): boolean =>
  own.kind === 'send' ? changesLeft(own.operation, now) > 0 : !swapStatus(own.swap.status).done;

const newestFirst = (a: Readonly<{ at: string }>, b: Readonly<{ at: string }>): number =>
  Date.parse(b.at) - Date.parse(a.at);

/**
 * `complete`: the transactions go back to the first one. Until then what the app did before the oldest of them waits
 * for its page: shown at once, it would stand where the transactions around it are missing.
 */
export function walletActivity(
  items: readonly ActivityItem[],
  complete: boolean,
  own: readonly OwnMove[],
  now: number = Date.now(),
): WalletActivityLists {
  const underWay = own.filter((move) => isUnderWay(move, now));
  const waiting = new Set(underWay.map(moveId));
  const byHash = new Map(
    own.flatMap((move): [string, OwnMove][] => {
      const hash = hashOf(move);
      return hash === null ? [] : [[hashKey(hash), move]];
    }),
  );
  const told = new Set<string>();
  const chain = items.flatMap((item): WalletEntry[] => {
    const move = byHash.get(hashKey(item.hash)) ?? null;
    if (move !== null) {
      told.add(moveId(move));
      if (waiting.has(moveId(move))) return [];
    }
    return [{ kind: 'chain', at: item.ts, item, own: move }];
  });
  const oldest = items.at(-1)?.ts;
  const reaches = (at: string): boolean => complete || (oldest !== undefined && Date.parse(at) >= Date.parse(oldest));
  const rest = own.flatMap((move): WalletEntry[] => {
    const at = timeOf(move);
    if (told.has(moveId(move)) || waiting.has(moveId(move)) || !reaches(at)) return [];
    return [{ kind: 'own', at, own: move }];
  });
  return { underWay, past: [...chain, ...rest].sort(newestFirst) };
}
