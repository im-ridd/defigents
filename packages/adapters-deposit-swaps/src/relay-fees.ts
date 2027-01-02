import type { HeldSwapFee, SwapFeeHolder } from '@defigents/core';
import type { HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { Decimals } from './coin-lists.ts';
import { RELAY_API } from './relay.ts';
import { readAnswer } from './shared.ts';

const Balances = z.object({
  balances: z.array(
    z.object({
      currency: z.object({ symbol: z.string().min(1).max(40), decimals: Decimals }),
      amount: z.string().regex(/^\d+$/u),
    }),
  ),
});

/**
 * Our fee on the swaps of Relay, held until the wallet withdraws it. What it says the amounts are worth is left out:
 * on 2027-01-02 it told 0.23 USDe as 351 dollars.
 */
export class RelayFees implements SwapFeeHolder {
  readonly id = 'relay';
  readonly #http: HttpClient;

  constructor({ http }: { readonly http: HttpClient }) {
    this.#http = http;
  }

  async held(account: string): Promise<readonly HeldSwapFee[]> {
    const body = await this.#http.json({ url: `${RELAY_API}/app-fees/${encodeURIComponent(account)}/balances` });
    const { balances } = readAnswer(this.#http.service, Balances, body, 'fees held');
    return balances
      .map(({ currency: { symbol, decimals }, amount }) => ({ symbol, decimals, units: BigInt(amount) }))
      .filter(({ units }) => units > 0n);
  }
}
