import type { TradeIdeaDetail, VenueMarketsResponse, VenueMarketView } from '@defigents/api-contract';
import { isPositive } from './decimal-text.ts';
import { emptyExits, priceOnVenue, type ExitDraft, type StepDraft } from './exit-draft.ts';
import { coinOf, type TicketStart } from './trade.ts';

/** A trade idea as an order ready to confirm (Agents 14-3): the plan of the idea, and a size from what may be lost. */

type Plan = Pick<TradeIdeaDetail, 'idea' | 'trail'>;
type Venue = Readonly<{ name: string; markets: VenueMarketsResponse }>;

export interface IdeaOrder {
  readonly start: TicketStart;
  /** Its value in USDC, and what the stop would lose of it. */
  readonly value: number;
  readonly loses: number;
  /** The venue's largest order is smaller than the risk asked for. */
  readonly isCut: boolean;
}

/** As the API: past this share of the distance to the stop, the trade is no longer the one that was measured. */
const MOVED_AWAY = 0.5;

/** `datetime-local` text of a moment, in the browser's time zone. */
function localMinute(iso: string): string {
  const at = new Date(iso);
  const two = (n: number): string => String(n).padStart(2, '0');
  const day = `${String(at.getFullYear())}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  return `${day}T${two(at.getHours())}:${two(at.getMinutes())}`;
}

/** The stop, the target, the closing time and the trailing stop of the idea, as the venue writes its prices. */
function exitsFor({ idea, trail }: Plan, { price: rule }: VenueMarketView): ExitDraft {
  const blank = emptyExits();
  const at = (steps: StepDraft[], price: string | null): StepDraft[] =>
    price === null ? steps : steps.map((step) => ({ ...step, by: 'price', typed: priceOnVenue(Number(price), rule) }));
  return {
    ...blank,
    stopLosses: at(blank.stopLosses, idea.stop),
    takeProfits: at(blank.takeProfits, idea.target),
    trailing:
      trail === null
        ? blank.trailing
        : { on: true, unit: 'usdc', value: priceOnVenue(Number(trail), rule), activation: '' },
    closeAt: idea.until === null ? blank.closeAt : { on: true, at: localMinute(idea.until) },
  };
}

/** The idea as an order on a venue that loses `risk` dollars at its stop, or why it cannot be one there. */
export function ideaOrder(plan: Plan, risk: string, { name, markets }: Venue): IdeaOrder | { problem: string } {
  const { coin, side, entry, stop } = plan.idea;
  const market = markets.markets.find((m) => m.closeOnly === null && coinOf(m.market) === coin);
  if (market === undefined) return { problem: `${coin} is not traded on ${name} from here: choose another exchange.` };
  const mark = Number(market.mark);
  if (!isPositive(mark)) return { problem: `${name} has no price for ${coin} right now.` };
  const isNear = Math.abs(mark - Number(entry)) <= MOVED_AWAY * Math.abs(Number(entry) - Number(stop));
  if (!isNear) return { problem: `The price on ${name} is too far from the entry of this idea.` };
  if (!isPositive(Number(risk))) return { problem: 'Enter how much you accept to lose at the stop.' };
  const toStop = Math.abs(Number(stop) / mark - 1);
  // The largest order counts the worst price accepted: above the mark for a buy.
  const slippage = side === 'long' ? markets.slippageBps / 10_000 : 0;
  const largest = Number(markets.maxOrderNotional) / (1 + slippage);
  const wanted = Number(risk) / toStop;
  const value = Math.floor(Math.min(wanted, largest) * 100) / 100;
  return {
    start: {
      market: market.market,
      side: side === 'long' ? 'buy' : 'sell',
      amount: value.toFixed(2),
      exits: exitsFor(plan, market),
    },
    value,
    loses: value * toStop,
    isCut: wanted > largest,
  };
}
