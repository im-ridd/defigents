import { decimal, decimalFromNumber } from '@defigents/core';
import {
  allOpenTradeIdeas,
  followTradeIdea,
  marketCandleHistory,
  openTradeIdea,
  openTradeIdeas,
  type Database,
  type TradeIdeaRow,
  type TradeIdeaStart,
} from '@defigents/db';
import {
  BtcSwings,
  signalMarket,
  type IdeaPlan,
  type IdeaProgress,
  type IdeaResult,
  type IdeaSignal,
  type NewIdea,
} from '@defigents/strategies';
import { tellIdea } from './idea-news.ts';
import type { OpenIdea, TradeIdeaStore } from './jobs/trade-ideas.ts';

/** The start of every daily history, as the engine reads it (three years and more are needed). */
const HISTORY_START = new Date(Date.UTC(2017, 0, 1));

/** Bitcoin's swings from the same daily candles the engine decides on (ADR 0062). */
export async function btcSwingsOf(db: Database, now: Date): Promise<BtcSwings> {
  const days = await marketCandleHistory(db, signalMarket('BTC'), '1d', HISTORY_START, now);
  return new BtcSwings(days.map(({ start, close }) => ({ start, close: decimal(close) })));
}

const planOf = (row: TradeIdeaRow): IdeaPlan => ({
  coin: row.coin,
  side: row.side === 'long' ? 'long' : 'short',
  entry: Number(row.entry),
  at: row.at.getTime(),
  stop: Number(row.stop),
  target: row.target === null ? null : Number(row.target),
  until: row.until?.getTime() ?? null,
  trailing: row.trailing,
});

function startOfRow(signal: IdeaSignal, { plan, facts }: NewIdea, progress: IdeaProgress): TradeIdeaStart {
  return {
    signal,
    coin: plan.coin,
    side: plan.side,
    at: new Date(plan.at),
    entry: decimalFromNumber(plan.entry),
    stop: decimalFromNumber(plan.stop),
    target: plan.target === null ? null : decimalFromNumber(plan.target),
    until: plan.until === null ? null : new Date(plan.until),
    trailing: plan.trailing,
    facts,
    progress,
  };
}

/** TradeIdeaStore on Postgres: `trade_ideas`, and the messages about the new ones. */
export class PostgresTradeIdeaStore implements TradeIdeaStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async open(signal: IdeaSignal, coin: string): Promise<OpenIdea | null> {
    const [row] = await openTradeIdeas(this.#db, signal, coin);
    // Written only by this worker, through `add` and `follow`.
    return row === undefined ? null : { id: row.id, plan: planOf(row), progress: row.progress as IdeaProgress };
  }

  follow(id: string, progress: IdeaProgress, result: IdeaResult | null): Promise<boolean> {
    const end =
      result === null
        ? null
        : {
            ending: result.ending,
            at: new Date(result.at),
            exit: decimalFromNumber(result.price),
            result: result.result,
          };
    return followTradeIdea(this.#db, id, progress, end);
  }

  /** Writes the idea down and tells of it, both or neither. */
  add(signal: IdeaSignal, idea: NewIdea, progress: IdeaProgress): Promise<boolean> {
    return this.#db.transaction(async (tx) => {
      if (!(await openTradeIdea(tx, startOfRow(signal, idea, progress)))) return false;
      const { plan, facts } = idea;
      const open = await allOpenTradeIdeas(tx);
      const mine = open.find((row) => row.signal === signal && row.coin === plan.coin);
      const othersOpen = open.filter((row) => row !== mine && row.side === plan.side).length;
      if (mine !== undefined) await tellIdea(tx, mine.id, { signal, plan, facts, othersOpen });
      return true;
    });
  }
}
