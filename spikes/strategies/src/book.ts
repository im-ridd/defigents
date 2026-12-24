/**
 * The account every rule of this spike trades on: cash in USDC and signed quantities of perps. Each fill pays its cost
 * in basis points of its value, and an open position pays or receives the funding. Checked against the engine of
 * packages/strategies in `validate.ts`.
 */
export interface DayLog {
  t: number;
  orders: number;
  costs: number;
  funding: number;
}

export class Book {
  cash: number;
  costs = 0;
  funding = 0;
  turnover = 0;
  fills = 0;
  readonly units = new Map<string, number>();
  /** Per day: orders, costs and funding paid, as shares of the capital at the start of the day. */
  readonly days: DayLog[] = [];
  private seen = { fills: 0, costs: 0, funding: 0 };

  constructor(capital: number) {
    this.cash = capital;
  }

  endDay(t: number, capital: number): void {
    const { fills, costs, funding } = this;
    this.days.push({ t, orders: fills - this.seen.fills, costs: (costs - this.seen.costs) / capital, funding: (funding - this.seen.funding) / capital });
    this.seen = { fills, costs, funding };
  }

  /** Buys (positive) or sells (negative) `units` at `price`, paying `bps` of the value. */
  trade(market: string, units: number, price: number, bps: number): void {
    if (units === 0) return;
    const value = units * price;
    const cost = (Math.abs(value) * bps) / 10_000;
    this.cash -= value + cost;
    this.costs += cost;
    this.turnover += Math.abs(value);
    this.fills += 1;
    const left = (this.units.get(market) ?? 0) + units;
    if (Math.abs(left * price) < 1e-9) this.units.delete(market);
    else this.units.set(market, left);
  }

  /** Funding of a period: longs pay a positive rate, shorts receive it. */
  pay(market: string, rate: number, price: number): void {
    const paid = (this.units.get(market) ?? 0) * price * rate;
    this.cash -= paid;
    this.funding += paid;
  }

  equity(price: (market: string) => number): number {
    let total = this.cash;
    for (const [market, units] of this.units) total += units * price(market);
    return total;
  }

  /** Trades every market to its target value (0 when it is not in `targets`). */
  rebalance(targets: ReadonlyMap<string, number>, price: (market: string) => number, bps: (market: string) => number): void {
    for (const market of new Set([...this.units.keys(), ...targets.keys()])) {
      const at = price(market);
      const wanted = (targets.get(market) ?? 0) / at;
      this.trade(market, wanted - (this.units.get(market) ?? 0), at, bps(market));
    }
  }
}
