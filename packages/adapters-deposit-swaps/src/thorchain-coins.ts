import type { ListedSwapCoin, SwapCoinLister } from '@defigents/core';
import type { HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { networkName, ownCoinLogo, thorchainNetwork } from './networks.ts';
import { readAnswer } from './shared.ts';
import { THORCHAIN_COINS } from './thorchain-assets.ts';
import { THORCHAIN_NODE } from './thorchain.ts';

const Pools = z
  .array(z.object({ asset: z.string(), status: z.string(), trading_halted: z.boolean().nullish() }))
  .min(1);
const Places = z
  .array(
    z.object({
      chain: z.string(),
      halted: z.boolean(),
      global_trading_paused: z.boolean(),
      chain_trading_paused: z.boolean(),
    }),
  )
  .min(1);
/** The switches its nodes vote on. */
const Switches = z.record(z.string(), z.unknown());
/** Without a message in the deposit nothing could be opened here. */
const WITHOUT_MESSAGE = 'HALTMEMOLESS';

export interface ThorchainCoinsOptions {
  readonly id?: string;
  readonly http: HttpClient;
}

/** What THORChain swaps right now (ADR 0068): it stops a network, or everything, when something looks wrong. */
export class ThorchainCoins implements SwapCoinLister {
  readonly id: string;
  readonly #http: HttpClient;

  constructor(options: ThorchainCoinsOptions) {
    this.id = options.id ?? 'thorchain';
    this.#http = options.http;
  }

  async #read<S extends z.ZodType>(schema: S, path: string): Promise<z.infer<S>> {
    return readAnswer(this.#http.service, schema, await this.#http.json({ url: `${THORCHAIN_NODE}/${path}` }), path);
  }

  async list(): Promise<readonly ListedSwapCoin[]> {
    const [pools, places, switches] = await Promise.all([
      this.#read(Pools, 'pools'),
      this.#read(Places, 'inbound_addresses'),
      this.#read(Switches, 'mimir'),
    ]);
    const open = new Set(
      pools.filter((pool) => pool.status === 'Available' && pool.trading_halted !== true).map((pool) => pool.asset),
    );
    const running = new Set(
      places
        .filter((place) => !place.halted && !place.global_trading_paused && !place.chain_trading_paused)
        .map((place) => place.chain),
    );
    const takes = Number(switches[WITHOUT_MESSAGE] ?? 0) <= 0;
    return [...THORCHAIN_COINS.values()]
      .filter((coin) => open.has(coin.name) && running.has(coin.network))
      .map(({ asset, name, network, symbol, decimals, isOwn, isTaken }) => {
        const chain = thorchainNetwork(network);
        return {
          asset,
          symbol,
          decimals,
          network: networkName(chain) ?? network,
          name,
          logoUrl: isOwn ? ownCoinLogo(chain) : null,
          delivers: true,
          takesDeposits: isTaken && takes,
          verified: true,
        };
      });
  }
}
