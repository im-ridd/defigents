import { env } from '../env.ts';
import { allMetrics, errorText, fetchJson, postJsonInit } from '../http.ts';

/**
 * One pass over the Nansen endpoints that matter for smart money, sized for the 100 trial credits.
 * Costs come from https://docs.nansen.ai/getting-started/credits (Free and Pro cost the same).
 */
const BASE = 'https://api.nansen.ai/api/v1';
const EVM_CHAINS = ['ethereum', 'base', 'arbitrum'];
/** Credits kept aside so a wrong cost estimate never empties the account. */
const RESERVE = 15;

export interface NansenCall {
  name: string;
  path: string;
  cost: number;
  body: unknown;
}

export interface NansenResult {
  name: string;
  path: string;
  body: unknown;
  ok: boolean;
  creditsUsed: string | undefined;
  creditsRemaining: string | undefined;
  response: unknown;
  error: string | undefined;
}

function isoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function plannedCalls(hlCandidates: readonly string[], now: number): NansenCall[] {
  const day = 86_400_000;
  const calls: NansenCall[] = [
    {
      name: 'EVM smart money PnL leaderboard (30d)',
      path: 'smart-money/pnl-leaderboard',
      cost: 5,
      body: {
        chains: EVM_CHAINS,
        timeframe: 30,
        filters: { n_trades: { min: 10 } },
        pagination: { page: 1, per_page: 50 },
        order_by: [{ field: 'total_pnl_usd', direction: 'DESC' }],
      },
    },
    {
      name: 'EVM smart money DEX trades (24h)',
      path: 'smart-money/dex-trades',
      cost: 5,
      body: { chains: EVM_CHAINS, pagination: { page: 1, per_page: 100 } },
    },
    {
      name: 'EVM smart money netflow',
      path: 'smart-money/netflow',
      cost: 5,
      body: {
        chains: EVM_CHAINS,
        pagination: { page: 1, per_page: 25 },
        order_by: [{ field: 'net_flow_7d_usd', direction: 'DESC' }],
      },
    },
    {
      name: 'Hyperliquid smart money perp trades (new positions, 7d)',
      path: 'smart-money/perp-trades',
      cost: 5,
      body: { only_new_positions: true, pagination: { page: 1, per_page: 100 } },
    },
    {
      name: 'Hyperliquid leaderboard of Smart HL Perps Traders (30d)',
      path: 'perp-leaderboard',
      cost: 5,
      body: {
        date: { from: isoDay(now - 30 * day), to: isoDay(now) },
        filters: { include_smart_money_labels: ['Smart HL Perps Trader'] },
        pagination: { page: 1, per_page: 200 },
        order_by: [{ field: 'total_pnl', direction: 'DESC' }],
      },
    },
  ];
  for (const address of hlCandidates.slice(0, 5)) {
    calls.push({
      name: `Perp PnL summary ${address.slice(0, 10)} (14d)`,
      path: 'profiler/perp-pnl-summary',
      cost: 1,
      body: { address, date: { from: isoDay(now - 14 * day), to: isoDay(now) } },
    });
  }
  for (const address of hlCandidates.slice(0, 2)) {
    calls.push({
      name: `Labels ${address.slice(0, 10)}`,
      path: 'profiler/address/labels',
      cost: 10,
      body: { address, chain: 'hyperliquid', pagination: { page: 1, per_page: 20 } },
    });
  }
  return calls;
}

function remaining(): number | undefined {
  const value = allMetrics().get('nansen')?.quota['x-nansen-credits-remaining'];
  return value === undefined ? undefined : Number(value);
}

export async function runNansen(calls: readonly NansenCall[]): Promise<NansenResult[]> {
  const key = env('NANSEN_API_KEY');
  if (!key) return [];
  const headers = { apikey: key };
  const results: NansenResult[] = [];
  await fetchJson('nansen', `${BASE}/account`, { headers });
  console.log(`Nansen: ${remaining() ?? '?'} credits at start`);
  for (const call of calls) {
    const left = remaining();
    if (left !== undefined && left < call.cost + RESERVE) {
      console.log(`Nansen: stop before "${call.name}", ${left} credits left`);
      break;
    }
    try {
      const response = await fetchJson('nansen', `${BASE}/${call.path}`, postJsonInit(call.body, headers), 60_000);
      const quota = allMetrics().get('nansen')?.quota ?? {};
      results.push({
        ...call,
        ok: true,
        creditsUsed: quota['x-nansen-credits-used'],
        creditsRemaining: quota['x-nansen-credits-remaining'],
        response,
        error: undefined,
      });
      console.log(`Nansen: ${call.name} ok, used ${quota['x-nansen-credits-used']}, left ${quota['x-nansen-credits-remaining']}`);
    } catch (error) {
      results.push({ ...call, ok: false, creditsUsed: undefined, creditsRemaining: undefined, response: undefined, error: errorText(error) });
      console.log(`Nansen: ${call.name} failed: ${errorText(error)}`);
    }
  }
  return results;
}
