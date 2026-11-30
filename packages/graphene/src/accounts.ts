import { amount, InvalidAmountError, parseUnits, type Amount } from '@defigents/core';
import { jsonRpc, ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { GRAPHENE_DECIMALS, VESTS_DECIMALS, type GrapheneChain } from './chains.ts';

const AssetText = z.string().regex(/^\d+(?:\.\d+)? [A-Z]+$/);
const AccountSchema = z.looseObject({ name: z.string(), balance: AssetText, vesting_shares: AssetText });
const GlobalsSchema = z.looseObject({ total_vesting_shares: AssetText });

/** Holdings of one account, exact, in base units of the native coin and of the dollar token. */
export interface GrapheneHoldings {
  readonly native: Amount;
  readonly dollar: Amount;
}

/** "12.345 STEEM" -> exact Amount with the given decimals; malformed text or another symbol is refused. */
export function parseAsset(text: unknown, symbol: string, decimals: number): Amount {
  const parsed = AssetText.safeParse(text);
  if (!parsed.success) throw new InvalidAmountError(`importo ${symbol} non valido`);
  const [value = '0', unit] = parsed.data.split(' ');
  if (unit !== symbol) throw new InvalidAmountError(`simbolo inatteso: ${unit ?? ''} invece di ${symbol}`);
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
 * Converts the account's own VESTS to the native coin at the current ratio (floor, exact bigint):
 * native = vests × total_vesting_fund / total_vesting_shares. Delegations do not change ownership,
 * so delegated-out VESTS count and received ones do not.
 */
export function toHoldings(
  chain: GrapheneChain,
  account: Record<string, unknown>,
  globals: Record<string, unknown>,
): GrapheneHoldings {
  const native = chain.nativeSymbol;
  const dollarSymbol = chain.dollarSymbol;
  const liquid = parseAsset(field(account, 'balance'), native, GRAPHENE_DECIMALS).raw;
  const savings = optionalAsset(field(account, 'savings_balance'), native, GRAPHENE_DECIMALS);
  const vests = parseAsset(field(account, 'vesting_shares'), 'VESTS', VESTS_DECIMALS).raw;
  const fund = parseAsset(field(globals, chain.fields.vestingFund), native, GRAPHENE_DECIMALS).raw;
  const shares = parseAsset(field(globals, 'total_vesting_shares'), 'VESTS', VESTS_DECIMALS).raw;
  const power = shares > 0n ? (vests * fund) / shares : 0n;
  const dollar =
    optionalAsset(field(account, chain.fields.dollar), dollarSymbol, GRAPHENE_DECIMALS) +
    optionalAsset(field(account, chain.fields.savingsDollar), dollarSymbol, GRAPHENE_DECIMALS);
  return { native: amount(liquid + savings + power, GRAPHENE_DECIMALS), dollar: amount(dollar, GRAPHENE_DECIMALS) };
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
    if (!parsed.success) throw new ProviderError(this.service, 'invalid-response', 'account non valido');
    return parsed.data[0];
  }

  async globals(): Promise<Record<string, unknown>> {
    const raw = await jsonRpc(this.#http, this.url, 'condenser_api.get_dynamic_global_properties', []);
    const parsed = GlobalsSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.service, 'invalid-response', 'proprietà globali non valide');
    return parsed.data;
  }
}
