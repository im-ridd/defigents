import type {
  TradeIdeaChoice,
  TradeIdeaDetail,
  TradeIdeasResponse,
  TradeIdeaView,
  VenueCandleView,
} from '@defigents/api-contract';
import { decimalFromNumber, HYPERLIQUID, MARKET_CANDLE_MS, perpAssetId } from '@defigents/core';
import {
  decideBy,
  hasMovedAway,
  IDEA_ENDINGS,
  IDEA_RULES,
  IDEA_VERDICT,
  ideaPast,
  ideaRecord,
  ideaWords,
  type IdeaChoice,
  type IdeaWords,
} from '@defigents/strategies';
import type { VenueGateway } from '../agents/venue-gateway.ts';
import type { SessionContext } from '../auth/session.ts';
import { IdeaClosedError, IdeaPriceUnknownError, NotFoundError } from '../errors.ts';
import type { Outcome, SavedIdea } from './trade-idea-repository.ts';

/** Where the ideas and the choices are. */
export interface TradeIdeaStore {
  open(): Promise<SavedIdea[]>;
  ended(limit: number): Promise<SavedIdea[]>;
  one(id: string): Promise<SavedIdea | undefined>;
  outcomes(userId: string): Promise<Outcome[]>;
  choices(userId: string): Promise<ReadonlyMap<string, IdeaChoice>>;
  choose(userId: string, ideaId: string, choice: IdeaChoice, price: string): Promise<boolean>;
}

export interface TradeIdeaServiceDeps {
  readonly repository: TradeIdeaStore;
  readonly gateway: Pick<VenueGateway, 'candles'>;
  readonly isOperator: (userId: string) => Promise<boolean>;
  readonly now?: () => Date;
}

const ENDED_SHOWN = 50;
/** Candles of the chart before the idea at least, before its range, and after its end. */
const BEFORE = 80;
const MARGIN = 10;
/** Past this many the candles would be too thin to read: the oldest are left out. */
const MOST = 240;

const wordsOf = ({ signal, coin, side, at, entry, stop, target, facts }: SavedIdea, othersOpen: number): IdeaWords =>
  ideaWords({
    signal,
    plan: {
      coin,
      side,
      at: at.getTime(),
      entry: Number(entry),
      stop: Number(stop),
      target: target === null ? null : Number(target),
    },
    facts,
    othersOpen,
  });

function endOf({ ending, endedAt, exit, result }: SavedIdea): TradeIdeaView['end'] {
  const known = IDEA_ENDINGS.find((e) => e === ending);
  if (known === undefined || endedAt === null || exit === null || result === null) return null;
  return { ending: known, at: endedAt.toISOString(), price: exit, result };
}

function viewOf(idea: SavedIdea, choice: IdeaChoice | null): TradeIdeaView {
  const { id, signal, coin, side, at, entry, stop, target, until } = idea;
  return {
    id,
    signal: IDEA_RULES[signal].name,
    headline: wordsOf(idea, 0).headline,
    coin,
    side,
    at: at.toISOString(),
    entry,
    stop,
    target,
    until: until?.toISOString() ?? null,
    decideBy: new Date(decideBy(signal, at.getTime())).toISOString(),
    choice,
    end: endOf(idea),
  };
}

/**
 * The trade ideas of the Lab (Agents 14, ADR 0064), only for the platform's own account: what was suggested, how each
 * one went, and a choice that is made in time or not at all.
 */
export class TradeIdeaService {
  readonly #deps: TradeIdeaServiceDeps;
  readonly #now: () => Date;

  constructor(deps: TradeIdeaServiceDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  async list({ userId }: SessionContext): Promise<TradeIdeasResponse> {
    await this.#operatorOnly(userId);
    const { repository } = this.#deps;
    const [open, ended, outcomes, choices] = await Promise.all([
      repository.open(),
      repository.ended(ENDED_SHOWN),
      repository.outcomes(userId),
      repository.choices(userId),
    ]);
    const view = (idea: SavedIdea): TradeIdeaView => viewOf(idea, choices.get(idea.id) ?? null);
    const { signals, ...record } = ideaRecord(
      outcomes.flatMap(({ result, ...idea }) => (result === null ? [] : [{ ...idea, result }])),
    );
    return {
      open: open.map(view),
      ended: ended.map(view),
      record: { ...record, needs: { ended: IDEA_VERDICT.ended, each: IDEA_VERDICT.each } },
      signals: signals.map(({ signal, ...group }) => {
        const { name, timeframe, coins } = IDEA_RULES[signal];
        return { ...group, name, timeframe, coins: coins.length, past: ideaPast(signal) };
      }),
    };
  }

  async detail({ userId }: SessionContext, id: string): Promise<TradeIdeaDetail> {
    await this.#operatorOnly(userId);
    return this.#read(userId, id);
  }

  /** Makes the choice, once, while the idea can still be traded as it was measured. */
  async choose({ userId }: SessionContext, id: string, choice: TradeIdeaChoice): Promise<TradeIdeaDetail> {
    await this.#operatorOnly(userId);
    const { idea, price, timing } = await this.#read(userId, id);
    if (idea.choice !== null) throw new IdeaClosedError('You already chose on this idea');
    if (timing === 'moved') throw new IdeaClosedError('The price has moved too far from the entry of this idea');
    if (timing === 'over') throw new IdeaClosedError();
    if (price === null) throw new IdeaPriceUnknownError();
    if (!(await this.#deps.repository.choose(userId, idea.id, choice, price))) throw new IdeaClosedError();
    return this.#read(userId, id);
  }

  async #read(userId: string, id: string): Promise<TradeIdeaDetail> {
    const { repository } = this.#deps;
    const idea = await repository.one(id);
    if (idea === undefined) throw new NotFoundError('This idea does not exist');
    const [open, choices, candles] = await Promise.all([
      repository.open(),
      repository.choices(userId),
      this.#candles(idea),
    ]);
    const view = viewOf(idea, choices.get(id) ?? null);
    const othersOpen = open.filter((other) => other.id !== id && other.side === idea.side).length;
    const { what, inFavour, against, past } = wordsOf(idea, view.end === null ? othersOpen : 0);
    const { range } = idea.facts;
    const price = view.end === null ? (candles.at(-1)?.close ?? null) : null;
    return {
      idea: view,
      what,
      inFavour: [...inFavour],
      against: [...against],
      past,
      range: range === null ? null : { top: range.top, bottom: range.bottom },
      stopNow: decimalFromNumber(idea.stopNow),
      candles,
      price,
      trail: idea.trail === null ? null : decimalFromNumber(idea.trail),
      timing: this.#timing(view, price),
    };
  }

  #timing(idea: TradeIdeaView, price: string | null): TradeIdeaDetail['timing'] {
    if (idea.end !== null || this.#now().getTime() >= Date.parse(idea.decideBy)) return 'over';
    const plan = { entry: Number(idea.entry), stop: Number(idea.stop) };
    return price !== null && hasMovedAway(plan, Number(price)) ? 'moved' : 'open';
  }

  /** Hyperliquid's candles from before the idea to its end, or to now; none when it does not answer. */
  async #candles({ signal, coin, at, endedAt, facts }: SavedIdea): Promise<VenueCandleView[]> {
    const { timeframe } = IDEA_RULES[signal];
    const step = MARKET_CANDLE_MS[timeframe];
    const now = Math.floor(this.#now().getTime() / step) * step;
    const to = endedAt === null ? now : Math.min(now, endedAt.getTime() + MARGIN * step);
    const start = Math.min(at.getTime() - BEFORE * step, (facts.range?.from ?? at.getTime()) - MARGIN * step);
    try {
      const { candles } = await this.#deps.gateway.candles({
        venue: HYPERLIQUID,
        network: 'mainnet',
        market: perpAssetId(HYPERLIQUID, coin),
        interval: timeframe,
        from: Math.max(start, to - MOST * step),
        to,
      });
      return candles.map(({ start: from, open, high, low, close }) => ({
        ts: new Date(from).toISOString(),
        open,
        high,
        low,
        close,
      }));
    } catch {
      // The page is still worth reading without its chart; a choice asks for the price and says it is missing.
      return [];
    }
  }

  async #operatorOnly(userId: string): Promise<void> {
    if (!(await this.#deps.isOperator(userId))) throw new NotFoundError();
  }
}
