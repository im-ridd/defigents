import type { AccountDirectory } from '@defigents/core';
import type { GrapheneNode } from './accounts.ts';
import type { GrapheneChain } from './chains.ts';

export interface GrapheneDirectoryOptions {
  readonly id: string;
  readonly chain: GrapheneChain;
  /** Tried in order: the first node that answers decides. */
  readonly nodes: readonly GrapheneNode[];
}

/**
 * Whether a Steem or Hive account exists (ADR 0016): the same name can exist on one chain, on
 * both or on neither, so the wallet form proposes only the chains where it does.
 */
export class GrapheneDirectory implements AccountDirectory {
  readonly id: string;
  readonly namespace: string;
  readonly #nodes: readonly GrapheneNode[];

  constructor(options: GrapheneDirectoryOptions) {
    this.id = options.id;
    this.namespace = options.chain.family;
    this.#nodes = options.nodes;
  }

  async exists(name: string): Promise<boolean> {
    let failure: unknown = new Error(`${this.id}: no node configured`);
    for (const node of this.#nodes) {
      try {
        return (await node.account(name.trim().toLowerCase())) !== undefined;
      } catch (error) {
        failure = error;
      }
    }
    throw failure;
  }
}
