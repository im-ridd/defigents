import { amount, InvalidAmountError, parseUnits, type Amount } from '@defigents/core';
import { jsonRpc, ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { GRAPHENE_DECIMALS, VESTS_DECIMALS, type GrapheneChain } from './chains.ts';

const AssetText = z.string().regex(/^\d+(?:\.\d+)? [A-Z]+$/);
const AccountSchema = z.looseObject({ name: z.string(), balance: AssetText, vesting_shares: AssetText });
const GlobalsSchema = z.looseObject({ total_vesting_shares: AssetText });

/** Holdings of one account, exact: native coin and dollar token (liquid + savings), power in VESTS. */
export interface GrapheneHoldings {
  readonly native: Amount;
  readonly dollar: Amount;
  readonly power: Amount;
}

/** Native coin per VESTS right now: the vesting fund over the vesting shares, both as raw units. */
export interface VestsRatio {
  readonly fund: bigint;
  readonly shares: bigint;
}

export function vestsRatio(chain: GrapheneChain, globals: Record<string, unknown>): VestsRatio {
  return {
    fund: parseAsset(field(globals, chain.fields.vestingFund), chain.nativeSymbol, GRAPHENE_DECIMALS).raw,
    shares: parseAsset(field(globals, 'total_vesting_shares'), 'VESTS', VESTS_DECIMALS).raw,
  };
}

/** VESTS in the native coin at a ratio (floor, exact bigint): vests × fund / shares. */
export function vestsToNative(vests: bigint, ratio: VestsRatio): bigint {
  return ratio.shares > 0n ? (vests * ratio.fund) / ratio.shares : 0n;
}

/** "12.345 STEEM" -> exact Amount with the given decimals; malformed text or another symbol is refused. */
export function parseAsset(text: unknown, symbol: string, decimals: number): Amount {
  const parsed = AssetText.safeParse(text);
  if (!parsed.success) throw new InvalidAmountError(`invalid ${symbol} amount`);
  const [value = '0', unit] = parsed.data.split(' ');
  if (unit !== symbol) throw new InvalidAmountError(`unexpected symbol: ${unit ?? ''} instead of ${symbol}`);
  return parseUnits(value, decimals);
}

/** Like parseAsset, but a missing field (older node versions) counts as zero. */
function optionalAsset(text: unknown, symbol: string, decimals: number): bigint {
  return text === undefined || text === null ? 0n : parseAsset(text, symbol, decimals).raw;
}

function field(record: Record<string, unknown>, name: string): unknown {
  return record[name];
}

/**
 * Holdings of an account: liquid + savings + rewards not claimed yet of the native coin and of the
 * dollar token, and the account's own VESTS (plus unclaimed ones) as power. Rewards count when
 * earned, so the history records them then and a claim moves nothing (block 3a). Delegations do
 * not change ownership: delegated-out VESTS count, received ones do not.
 */
export function toHoldings(chain: GrapheneChain, account: Record<string, unknown>): GrapheneHoldings {
  const { nativeSymbol, dollarSymbol, fields } = chain;
  const native =
    parseAsset(field(account, 'balance'), nativeSymbol, GRAPHENE_DECIMALS).raw +
    optionalAsset(field(account, 'savings_balance'), nativeSymbol, GRAPHENE_DECIMALS) +
    optionalAsset(field(account, fields.rewardNative), nativeSymbol, GRAPHENE_DECIMALS);
  const dollar =
    optionalAsset(field(account, fields.dollar), dollarSymbol, GRAPHENE_DECIMALS) +
    optionalAsset(field(account, fields.savingsDollar), dollarSymbol, GRAPHENE_DECIMALS) +
    optionalAsset(field(account, fields.rewardDollar), dollarSymbol, GRAPHENE_DECIMALS);
  const power =
    parseAsset(field(account, 'vesting_shares'), 'VESTS', VESTS_DECIMALS).raw +
    optionalAsset(field(account, 'reward_vesting_balance'), 'VESTS', VESTS_DECIMALS);
  return {
    native: amount(native, GRAPHENE_DECIMALS),
    dollar: amount(dollar, GRAPHENE_DECIMALS),
    power: amount(power, VESTS_DECIMALS),
  };
}

/** One Steem/Hive API node (condenser API over JSON-RPC). */
export class GrapheneNode {
  readonly url: string;
  readonly #http: HttpClient;

  constructor(http: HttpClient, url: string) {
    this.#http = http;
    this.url = url;
  }

  get service(): string {
    return this.#http.service;
  }

  /** Any condenser API call on this node (validated by the caller). */
  call(method: string, params: unknown): Promise<unknown> {
    return jsonRpc(this.#http, this.url, method, params);
  }

  /** The account record, or `undefined` when the account does not exist. */
  async account(name: string): Promise<Record<string, unknown> | undefined> {
    const raw = await jsonRpc(this.#http, this.url, 'condenser_api.get_accounts', [[name]]);
    const parsed = z.array(AccountSchema).safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.service, 'invalid-response', 'invalid account');
    return parsed.data[0];
  }

  async globals(): Promise<Record<string, unknown>> {
    const raw = await jsonRpc(this.#http, this.url, 'condenser_api.get_dynamic_global_properties', []);
    const parsed = GlobalsSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.service, 'invalid-response', 'invalid global properties');
    return parsed.data;
  }
}
