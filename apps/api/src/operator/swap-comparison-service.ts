import type { ComparedSwap, OperatorSwapComparisonResponse } from '@defigents/api-contract';
import {
  compareSwapWays,
  decimal,
  DEPOSIT_SWAP_COINS,
  SWAP_COMPARISON_DAYS,
  type DepositSwapCoin,
  type SwapQuoteHistory,
} from '@defigents/core';
import type { SwapQuoteRounds, SwapQuoteSummary } from '@defigents/db';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';

/**
 * The comparison of the swap ways on the Lab page (ADR 0056, section 9): the quotes the worker collected,
 * read back with what the user would pay and what would stay with us. Only the platform's own account sees it.
 */

const DAY = 86_400_000;
const COINS: readonly DepositSwapCoin[] = Object.values(DEPOSIT_SWAP_COINS);

export interface SwapQuoteReads {
  rounds(): Promise<SwapQuoteRounds | undefined>;
  summaries(): Promise<SwapQuoteSummary[]>;
}

export interface SwapComparisonServiceDeps {
  readonly quotes: SwapQuoteReads;
  readonly isOperator: (userId: string) => Promise<boolean>;
}

const sideOf = ({ symbol, network }: DepositSwapCoin): ComparedSwap['sell'] => ({ symbol, network });

const historyOf = (row: SwapQuoteSummary): SwapQuoteHistory[] =>
  row.typical === null
    ? []
    : [
        {
          provider: row.provider,
          appFeeBps: row.appFeeBps,
          sellAmount: row.sellAmount,
          typical: decimal(row.typical),
          latest: row.latest === null ? null : decimal(row.latest),
        },
      ];

/** The answers to one swap, all the services together. */
function comparedSwap(sell: DepositSwapCoin, buy: DepositSwapCoin, rows: readonly SwapQuoteSummary[]): ComparedSwap[] {
  const [first] = rows;
  if (first === undefined) return [];
  return [
    {
      sell: sideOf(sell),
      buy: sideOf(buy),
      usd: first.usd,
      ways: compareSwapWays(sell, buy, rows.flatMap(historyOf)),
      missing: rows
        .filter((r) => r.typical === null)
        .map((r) => r.provider)
        .sort((a, b) => a.localeCompare(b)),
    },
  ];
}

/** Every swap collected, in the order of the coins, the small ones first. */
function comparedSwaps(rows: readonly SwapQuoteSummary[]): ComparedSwap[] {
  const sizes = [...new Set(rows.map((r) => r.usd))].sort((a, b) => a - b);
  return COINS.flatMap((sell) =>
    COINS.flatMap((buy) => {
      const pair = rows.filter((r) => r.sell === sell.asset && r.buy === buy.asset);
      return sizes.flatMap((usd) =>
        comparedSwap(
          sell,
          buy,
          pair.filter((r) => r.usd === usd),
        ),
      );
    }),
  );
}

export class SwapComparisonService {
  readonly #deps: SwapComparisonServiceDeps;

  constructor(deps: SwapComparisonServiceDeps) {
    this.#deps = deps;
  }

  async overview(session: SessionContext): Promise<OperatorSwapComparisonResponse> {
    if (!(await this.#deps.isOperator(session.userId))) throw new NotFoundError('Not found');
    const rounds = await this.#deps.quotes.rounds();
    if (rounds === undefined) return { first: null, last: null, endsAt: null, swaps: [] };
    return {
      first: rounds.first.toISOString(),
      last: rounds.last.toISOString(),
      endsAt: new Date(rounds.first.getTime() + SWAP_COMPARISON_DAYS * DAY).toISOString(),
      swaps: comparedSwaps(await this.#deps.quotes.summaries()),
    };
  }
}
