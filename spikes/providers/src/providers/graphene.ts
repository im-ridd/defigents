import { z } from 'zod';
import { env } from '../env.ts';
import { errorText, jsonRpc } from '../http.ts';

export type GrapheneFamily = 'steem' | 'hive';

const PUBLIC_NODES: Record<GrapheneFamily, string[]> = {
  steem: ['https://api.steemit.com', 'https://api.justyy.com'],
  hive: ['https://api.hive.blog', 'https://api.deathwing.me'],
};

const AccountSchema = z.object({
  name: z.string(),
  balance: z.string(),
  savings_balance: z.string().nullish(),
  sbd_balance: z.string().nullish(),
  hbd_balance: z.string().nullish(),
  savings_sbd_balance: z.string().nullish(),
  savings_hbd_balance: z.string().nullish(),
  vesting_shares: z.string(),
  delegated_vesting_shares: z.string().nullish(),
  received_vesting_shares: z.string().nullish(),
});

const GlobalsSchema = z.object({
  total_vesting_shares: z.string(),
  total_vesting_fund_steem: z.string().nullish(),
  total_vesting_fund_hive: z.string().nullish(),
});

export interface GrapheneBalances {
  liquid: number;
  savings: number;
  dollars: number;
  savingsDollars: number;
  /** Own vested balance converted to STEEM/HIVE Power (delegations excluded). */
  power: number;
}

export interface GrapheneNodeResult {
  node: string;
  ms: number;
  balances: GrapheneBalances | undefined;
  error: string | undefined;
}

export interface GrapheneReport {
  family: GrapheneFamily;
  account: string;
  nodes: GrapheneNodeResult[];
  consistent: boolean;
}

/** "12.345 STEEM" -> 12.345 */
function amount(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Number.parseFloat(value.split(' ')[0] ?? '');
  return Number.isFinite(parsed) ? parsed : 0;
}

function nodesFor(family: GrapheneFamily): string[] {
  const own = env(family === 'steem' ? 'STEEM_NODE_URL' : 'HIVE_NODE_URL');
  return own ? [own, ...PUBLIC_NODES[family]] : PUBLIC_NODES[family];
}

export async function readGraphene(family: GrapheneFamily, account: string): Promise<GrapheneReport> {
  const nodes: GrapheneNodeResult[] = [];
  for (const node of nodesFor(family)) nodes.push(await readNode(family, node, account));
  return { family, account, nodes, consistent: isConsistent(nodes) };
}

async function readNode(family: GrapheneFamily, node: string, account: string): Promise<GrapheneNodeResult> {
  const started = performance.now();
  try {
    const accounts = z.array(AccountSchema).parse(await jsonRpc(family, node, 'condenser_api.get_accounts', [[account]]));
    const globals = GlobalsSchema.parse(await jsonRpc(family, node, 'condenser_api.get_dynamic_global_properties', []));
    const found = accounts[0];
    if (!found) throw new Error(`account ${account} non trovato`);
    return { node, ms: performance.now() - started, balances: toBalances(found, globals), error: undefined };
  } catch (error) {
    return { node, ms: performance.now() - started, balances: undefined, error: errorText(error) };
  }
}

function toBalances(account: z.infer<typeof AccountSchema>, globals: z.infer<typeof GlobalsSchema>): GrapheneBalances {
  const fund = amount(globals.total_vesting_fund_steem ?? globals.total_vesting_fund_hive);
  const shares = amount(globals.total_vesting_shares);
  const vests = amount(account.vesting_shares);
  return {
    liquid: amount(account.balance),
    savings: amount(account.savings_balance),
    dollars: amount(account.sbd_balance ?? account.hbd_balance),
    savingsDollars: amount(account.savings_sbd_balance ?? account.savings_hbd_balance),
    power: shares > 0 ? (vests * fund) / shares : 0,
  };
}

function isConsistent(nodes: GrapheneNodeResult[]): boolean {
  const answered = nodes.flatMap((n) => (n.balances ? [n.balances] : []));
  const first = answered[0];
  if (!first) return false;
  return answered.every((b) => b.liquid === first.liquid && b.dollars === first.dollars && b.savings === first.savings);
}
