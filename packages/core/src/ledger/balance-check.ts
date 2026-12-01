/**
 * Balance check of a native coin (Fase 4, block 4d, ADR 0017): the stored history must explain the
 * balance the chain reports at every block. Where it does not (a native coin moved by a contract
 * that no provider lists, such as a bridge on Linea), the change is found by binary search on the
 * balance and becomes a movement of its own, so the history adds up exactly on every chain the
 * same way.
 */

/** Net native change of the wallet in one block, as stored (movements minus fees). */
export interface BlockFlow {
  readonly block: bigint;
  readonly delta: bigint;
}

/** A balance change the stored history does not explain. */
export interface BalanceGap {
  readonly block: bigint;
  readonly delta: bigint;
}

/** Block up to which the history was checked, and the balance there. */
export interface BalanceCheckpoint {
  readonly block: bigint;
  readonly balance: bigint;
}

export interface BalanceCheckInput {
  /** Where the previous check stopped; block -1 with balance 0 before the first check. */
  readonly from: BalanceCheckpoint;
  /** Stored flows after `from.block` and up to `to`, ascending by block. */
  readonly flows: readonly BlockFlow[];
  /** Last block to check (final: no transaction of the wallet still to be stored before it). */
  readonly to: bigint;
  /** The wallet's balance at the end of a block. */
  readonly balanceAt: (block: bigint) => Promise<bigint>;
  /** Balance reads allowed in this run; the check resumes from the returned checkpoint. */
  readonly maxReads: number;
}

export interface BalanceCheckResult {
  readonly gaps: BalanceGap[];
  readonly checkpoint: BalanceCheckpoint;
  /** False when the budget ran out before `to`. */
  readonly done: boolean;
}

/** One run of the check: walks forward from the checkpoint, reading balances within the budget. */
class Walk {
  readonly gaps: BalanceGap[] = [];
  at: bigint;
  expected: bigint;
  readonly #input: BalanceCheckInput;
  #reads: number;

  constructor(input: BalanceCheckInput) {
    this.#input = input;
    this.at = input.from.block;
    this.expected = input.from.balance;
    this.#reads = input.maxReads;
  }

  get exhausted(): boolean {
    return this.#reads <= 0;
  }

  #balance(block: bigint): Promise<bigint> {
    this.#reads--;
    return this.#input.balanceAt(block);
  }

  /** First block in (at, end] whose balance is not the expected one (the balance at `at` is). */
  async #firstChange(end: bigint): Promise<bigint> {
    let lo = this.at;
    let hi = end;
    while (hi - lo > 1n) {
      const mid = lo + (hi - lo) / 2n;
      if ((await this.#balance(mid)) === this.expected) lo = mid;
      else hi = mid;
    }
    return hi;
  }

  /**
   * No stored flow in (at, end]: the balance must stay the expected one. Each change is located
   * to its block and recorded as a gap. False when the budget ran out first.
   */
  async quiet(end: bigint): Promise<boolean> {
    if (end <= this.at) return true;
    const final = await this.#balance(end);
    while (final !== this.expected) {
      if (this.exhausted) return false;
      const block = await this.#firstChange(end);
      const balance = block === end ? final : await this.#balance(block);
      this.gaps.push({ block, delta: balance - this.expected });
      this.expected = balance;
      this.at = block;
    }
    this.at = end;
    return true;
  }

  /** Across a block with a stored flow: the balance must change by exactly that flow. */
  async across(flow: BlockFlow): Promise<void> {
    this.expected += flow.delta;
    const actual = await this.#balance(flow.block);
    if (actual !== this.expected) {
      this.gaps.push({ block: flow.block, delta: actual - this.expected });
      this.expected = actual;
    }
    this.at = flow.block;
  }

  result(done: boolean): BalanceCheckResult {
    return { gaps: this.gaps, checkpoint: { block: this.at, balance: this.expected }, done };
  }
}

/**
 * Walks the blocks of the stored flows in order: between two of them the balance must not change,
 * across each one it must change by the stored amount. Changes found between flows are located
 * to their block; a wrong change across a block is a gap in that block.
 */
export async function findBalanceGaps(input: BalanceCheckInput): Promise<BalanceCheckResult> {
  const walk = new Walk(input);
  for (const flow of input.flows.filter((f) => f.block > input.from.block && f.block <= input.to)) {
    if (walk.exhausted || !(await walk.quiet(flow.block - 1n))) return walk.result(false);
    await walk.across(flow);
  }
  if (walk.exhausted || !(await walk.quiet(input.to))) return walk.result(false);
  return walk.result(true);
}
