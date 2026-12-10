import { matchingCard, projectKeys, type CardRef } from './identity.ts';

/** An open proposal, as the grouping needs it. */
export interface GroupableProposal {
  /** The card the worker matched; null for a new card. */
  readonly projectId: string | null;
  readonly name: string;
  /** The links of its project. */
  readonly links: readonly string[];
  readonly source: string;
  readonly postId: number;
  /** The post its post answers, if any. */
  readonly replyTo: number | null;
}

/** The open proposals about one project, in the order given. */
export interface ProposalGroup<T> {
  /** The card they update; null for a new card. */
  readonly cardId: string | null;
  readonly items: readonly T[];
}

/** A union-find over the proposals' indexes. */
function disjointSets(size: number): { find: (i: number) => number; join: (a: number, b: number) => void } {
  const parent = Array.from({ length: size }, (_, i) => i);
  const find = (i: number): number => {
    let root = i;
    while (parent[root] !== root) root = parent[root] ?? root;
    parent[i] = root;
    return root;
  };
  return {
    find,
    join: (a, b) => {
      parent[find(b)] = find(a);
    },
  };
}

const postKey = (source: string, postId: number): string => `post:${source}:${String(postId)}`;

/**
 * The keys that put a proposal with others: its card; or, for a new card, its project's keys
 * (name and own site), the post it comes from when that post is about it alone, and the post it
 * answers (the channel's author updates a post by replying to it).
 */
function keysOf(item: GroupableProposal, cardId: string | null, single: (key: string) => boolean): string[] {
  if (cardId !== null) return [`card:${cardId}`];
  const keys = projectKeys(item.name, item.links).map((key) => `project:${key}`);
  const own = postKey(item.source, item.postId);
  if (single(own)) {
    keys.push(own);
    if (item.replyTo !== null) keys.push(postKey(item.source, item.replyTo));
  }
  return keys;
}

/**
 * The open proposals grouped by project, so that the posts about one project are reviewed (and
 * merged into one card) together. A proposal goes with its card when the worker matched one or a
 * card made since is the same project; the others go together when they share a key. Groups come
 * in the order of their first proposal, each keeping the order given.
 */
export function groupProposals<T extends GroupableProposal>(
  items: readonly T[],
  cards: readonly CardRef[],
): ProposalGroup<T>[] {
  const cardIds = new Set(cards.map((card) => card.id));
  const cardOf = items.map((item) =>
    item.projectId !== null && cardIds.has(item.projectId) ? item.projectId : (matchingCard(item, cards)?.id ?? null),
  );
  const perPost = new Map<string, number>();
  for (const item of items) {
    const key = postKey(item.source, item.postId);
    perPost.set(key, (perPost.get(key) ?? 0) + 1);
  }
  const single = (key: string): boolean => perPost.get(key) === 1;
  const sets = disjointSets(items.length);
  const firstWithKey = new Map<string, number>();
  items.forEach((item, index) => {
    for (const key of keysOf(item, cardOf[index] ?? null, single)) {
      const first = firstWithKey.get(key);
      if (first === undefined) firstWithKey.set(key, index);
      else sets.join(first, index);
    }
  });
  const groups = new Map<number, { cardId: string | null; items: T[] }>();
  items.forEach((item, index) => {
    const root = sets.find(index);
    const group = groups.get(root) ?? { cardId: null, items: [] };
    group.cardId ??= cardOf[index] ?? null;
    group.items.push(item);
    groups.set(root, group);
  });
  return [...groups.values()];
}
