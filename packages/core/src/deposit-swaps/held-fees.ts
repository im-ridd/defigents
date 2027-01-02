/** Part of our fee that a service keeps for us: it stays there until whoever owns the account withdraws it. */
export interface HeldSwapFee {
  readonly symbol: string;
  readonly decimals: number;
  /** Base units, always above zero. */
  readonly units: bigint;
}

/** A service that does not send our fee on, but holds it for the account it was asked for. */
export interface SwapFeeHolder {
  readonly id: string;
  /** What it holds for `account`, an EVM address in lower case. Coins it does not vouch for are left out. */
  held(account: string): Promise<readonly HeldSwapFee[]>;
}
