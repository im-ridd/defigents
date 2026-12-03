import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import type { Delegation } from './lcd.ts';

const NodesSchema = z.array(
  z.object({
    node_address: z.string(),
    bond_providers: z
      .object({ providers: z.array(z.object({ bond_address: z.string(), bond: z.string().regex(/^\d+$/) })).nullish() })
      .nullish(),
  }),
);

/** Coins of a wallet bonded somewhere, per counterparty (THORChain: per node). */
export interface BondReader {
  bondsOf(address: string): Promise<Delegation[]>;
}

/** The node list is large (about 1.5 MB): read once for every wallet, at most once an hour. */
const NODES_TTL_MS = 3_600_000;

export interface ThorchainBondsOptions {
  readonly http: HttpClient;
  /** THORNode API base URL. */
  readonly baseUrl: string;
  readonly clock?: Clock | undefined;
}

/**
 * RUNE bonded to THORChain nodes (ADR 0024), by node operators and their bond providers: still the
 * wallet's coins, counted in its balance and shown as a position. Read from `/thorchain/nodes`.
 */
export class ThorchainBonds implements BondReader {
  readonly #options: ThorchainBondsOptions;
  readonly #clock: Clock;
  #cache: { at: number; nodes: Promise<z.infer<typeof NodesSchema>> } | undefined;

  constructor(options: ThorchainBondsOptions) {
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  async bondsOf(address: string): Promise<Delegation[]> {
    const nodes = await this.#nodes();
    return nodes.flatMap((node) =>
      (node.bond_providers?.providers ?? [])
        .filter((p) => p.bond_address === address && p.bond !== '0')
        .map((p) => ({ validator: node.node_address, amount: BigInt(p.bond) })),
    );
  }

  #nodes(): Promise<z.infer<typeof NodesSchema>> {
    const now = this.#clock.now();
    if (this.#cache && now - this.#cache.at < NODES_TTL_MS) return this.#cache.nodes;
    const nodes = this.#read();
    this.#cache = { at: now, nodes };
    nodes.catch(() => {
      this.#cache = undefined;
    });
    return nodes;
  }

  async #read(): Promise<z.infer<typeof NodesSchema>> {
    const raw = await this.#options.http.json({ url: `${this.#options.baseUrl}/thorchain/nodes` });
    const parsed = NodesSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.#options.http.service, 'invalid-response', 'nodes');
    return parsed.data;
  }
}
