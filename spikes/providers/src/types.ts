/** Lowercase EVM contract address, Solana mint, or `NATIVE` for the chain's native coin. */
export type TokenKey = string;

export const NATIVE: TokenKey = 'native';

/** One balance as reported by a provider. */
export interface Holding {
  chain: string;
  token: TokenKey;
  /** Amount in base units. `undefined` when the provider only discovers the token without a balance. */
  raw: bigint | undefined;
  decimals: number | undefined;
  symbol: string | undefined;
  /** Value in USD as reported by the provider itself, when available. */
  usd: number | undefined;
  spam: boolean | undefined;
}

/** Everything one provider returned for one wallet. */
export interface ProviderRun {
  provider: string;
  holdings: Holding[];
  /** Chains the provider answered successfully; scoring is skipped on the others. */
  chainsOk: Set<string>;
  errors: string[];
  notes: string[];
}

export interface TruthToken {
  raw: bigint;
  decimals: number | undefined;
  symbol: string | undefined;
}

/** Balances read directly from the chain via RPC: the reference every provider is compared with. */
export interface ChainTruth {
  chain: string;
  rpc: string | undefined;
  native: bigint | undefined;
  nativeDecimals: number;
  tokens: Map<TokenKey, TruthToken>;
  errors: string[];
}

export interface DefiPosition {
  chain: string;
  protocol: string;
  type: string;
  symbol: string;
  usd: number;
}

export function newRun(provider: string): ProviderRun {
  return { provider, holdings: [], chainsOk: new Set(), errors: [], notes: [] };
}

export function newTruth(chain: string, nativeDecimals: number): ChainTruth {
  return { chain, rpc: undefined, native: undefined, nativeDecimals, tokens: new Map(), errors: [] };
}
