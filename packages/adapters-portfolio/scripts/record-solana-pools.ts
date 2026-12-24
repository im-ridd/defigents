/**
 * Records the fixtures of Solana's DEXs (ADR 0046), no key needed. The wallets are given on the
 * command line and are not in the repository: in the fixtures they and their NFTs get made-up
 * addresses, and their other tokens are left out where no call needs them. Run manually:
 * `node scripts/record-solana-pools.ts <meteora> <orca> <raydium with ranges> <raydium shares>`.
 */
import { walletAddress, type PositionProvider } from '@defigents/core';
import type { FetchFn } from '@defigents/providers';
import { recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import {
  nftPositionAddress,
  SOLANA_MAINNET,
  SOLANA_PUBLIC_RPC,
  SolanaAccounts,
  WHIRLPOOL_PROGRAM,
} from '@defigents/solana';
import { MeteoraPositions, OrcaPositions, RAYDIUM_CLMM_PROGRAM, RaydiumPositions } from '../src/index.ts';
import { client, nodeClient, pick, save, SHOWN, type Json } from './recording.ts';

const [meteora, orca, ranges, shares] = process.argv.slice(2);
if (!meteora || !orca || !ranges || !shares) throw new Error('four wallets wanted, see the header');

const withBody = (e: RecordedExchange, body: unknown): RecordedExchange => ({
  ...e,
  response: { ...e.response, body },
});

// ---- Meteora: only its API.

const BALANCES = ['balances', 'balanceTokenX', 'balanceTokenY', 'unclaimedFeeTokenX', 'unclaimedFeeTokenY'];
const REWARDS = ['unclaimedRewardTokenX', 'unclaimedRewardTokenY'];
const PAIR = ['poolAddress', 'tokenXMint', 'tokenYMint', 'tokenX', 'tokenY', 'tokenXIcon', 'tokenYIcon'];

function trimMeteora(e: RecordedExchange): RecordedExchange {
  const body = e.response.body as Json;
  if (body.pools) {
    return withBody(e, { ...pick(body, ['hasNext']), pools: (body.pools as Json[]).map((p) => pick(p, PAIR)) });
  }
  const positions = (body.positions as Json[]).map((p) => ({
    ...pick(p, ['isOutOfRange', 'feePerTvl24h']),
    unrealizedPnl: pick(p.unrealizedPnl as Json, [...BALANCES, ...REWARDS]),
  }));
  return withBody(e, { ...pick(body, ['hasNext', 'rewardTokenX', 'rewardTokenY']), positions });
}

// ---- Orca and Raydium: the chain and their APIs.

const TOKEN = ['address', 'symbol', 'name', 'decimals', 'logoURI', 'imageUrl'];
/** What the adapters read inside the fields of a pool; the other fields they read are plain figures. */
const POOL_PARTS: Readonly<Record<string, readonly string[]>> = {
  mintA: TOKEN,
  mintB: TOKEN,
  tokenA: TOKEN,
  tokenB: TOKEN,
  lpMint: ['address'],
  day: ['feeApr', 'rewardApr'],
  config: ['protocolFeeRate', 'fundFeeRate'],
  stats: ['24h'],
};
const POOL_FIGURES = ['id', 'address', 'protocolFeeRate', 'tvlUsdc', 'lpAmount', 'mintAmountA', 'mintAmountB'];

function trimPool(pool: Json): Json {
  const parts = Object.entries(POOL_PARTS).filter(([key]) => pool[key]);
  const rewards = pool.rewardDefaultInfos as Json[] | undefined;
  return {
    ...pick(pool, POOL_FIGURES),
    ...Object.fromEntries(parts.map(([key, fields]) => [key, pick(pool[key] as Json, fields)])),
    ...(rewards ? { rewardDefaultInfos: rewards.map((r) => ({ mint: pick(r.mint as Json, TOKEN) })) } : {}),
  };
}

/** A list asked and what was answered for each: the ones found, and one that was not. */
function found(
  asked: readonly string[],
  answered: readonly (Json | null)[],
): { asked: string[]; answered: (Json | null)[] } {
  const missing = answered.indexOf(null);
  const kept = [...answered.keys()].filter((i) => answered[i] !== null || i === missing);
  return { asked: kept.map((i) => asked[i] ?? ''), answered: kept.map((i) => answered[i] ?? null) };
}

/** Shares of a pool among the tokens of the wallet. */
function trimShares(e: RecordedExchange, asked: readonly string[]): RecordedExchange {
  const kept = found(asked, (e.response.body as { data: (Json | null)[] }).data);
  const url = `${e.request.url.split('?')[0] ?? ''}?lps=${kept.asked.join(',')}`;
  return withBody({ ...e, request: { ...e.request, url } }, { data: kept.answered.map((p) => p && trimPool(p)) });
}

/** Where the position accounts of Orca and Raydium name their NFT, by the size of the account. */
const NFT_AT = new Map([
  [216, 40],
  [281, 9],
]);
function withoutNft(account: Json): Json {
  const [data] = account.data as [string];
  const bytes = Buffer.from(data, 'base64');
  const at = NFT_AT.get(bytes.length);
  if (at !== undefined) bytes.fill(0, at, at + 32);
  return { owner: account.owner, data: [bytes.toString('base64'), 'base64'] };
}

interface Rpc {
  readonly method: string;
  readonly params: readonly [string[], ...unknown[]];
}
const rpcOf = (e: RecordedExchange): Rpc | undefined => e.request.body as Rpc | undefined;
const valueOf = (e: RecordedExchange): unknown[] => (e.response.body as { result: { value: unknown[] } }).result.value;
const withValue = (e: RecordedExchange, value: unknown[]): RecordedExchange => withBody(e, { result: { value } });

function trimAccounts(e: RecordedExchange, rpc: Rpc): RecordedExchange {
  const [asked, ...rest] = rpc.params;
  const kept = found(asked, valueOf(e) as (Json | null)[]);
  const request = { ...e.request, body: { ...rpc, params: [kept.asked, ...rest] } };
  return withValue(
    { ...e, request },
    kept.answered.map((a) => a && withoutNft(a)),
  );
}

function trim(e: RecordedExchange): RecordedExchange {
  const rpc = rpcOf(e);
  if (rpc) return rpc.method === 'getMultipleAccounts' ? trimAccounts(e, rpc) : e;
  const asked = new URL(e.request.url).searchParams.get('lps');
  if (asked) return trimShares(e, asked.split(','));
  const body = e.response.body as { data?: Json[]; poolInfo?: Json; positionInfo?: Json };
  if (body.data) return withBody(e, { data: body.data.map(trimPool) });
  const position = pick(body.positionInfo ?? {}, ['amountA', 'amountB', 'unclaimedFee']);
  return withBody(e, { poolInfo: trimPool(body.poolInfo ?? {}), positionInfo: position });
}

interface Token {
  readonly mint: string;
  readonly tokenAmount: { readonly amount: string; readonly decimals: number };
}
const tokensIn = (e: RecordedExchange): Token[] =>
  (valueOf(e) as { account: { data: { parsed: { info: Token } } } }[]).map((a) => a.account.data.parsed.info);
const isNft = ({ tokenAmount }: Token): boolean => tokenAmount.amount === '1' && tokenAmount.decimals === 0;

/** The wallet's tokens the other calls still ask about, without the addresses of its accounts. */
function trimTokens(e: RecordedExchange, isAsked: (token: Token) => boolean): RecordedExchange {
  if (rpcOf(e)?.method !== 'getTokenAccountsByOwner') return e;
  const tokens = tokensIn(e).filter(isAsked);
  return withValue(
    e,
    tokens.map(({ mint, tokenAmount: { amount, decimals } }) => ({
      account: { data: { parsed: { info: { mint, tokenAmount: { amount, decimals } } } } },
    })),
  );
}

/** Addresses nobody has, one for each NFT of the fixtures. */
const madeUp = (i: number): string => {
  const last = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'[i];
  if (last === undefined) throw new Error('too many NFTs: choose another wallet');
  return `${'1'.repeat(31)}${last}`;
};

/** Only what the adapters read, and nothing that tells whose wallet it is. */
function anonymous(exchanges: readonly RecordedExchange[], wallet: string, program: string): RecordedExchange[] {
  const cut = exchanges.map(trim);
  const asked = JSON.stringify(cut.map((e) => [e.request.url, rpcOf(e)?.params]));
  const kept = cut.map((e) =>
    trimTokens(e, (token) => asked.includes(isNft(token) ? nftPositionAddress(token.mint, program) : token.mint)),
  );
  const nfts = kept
    .filter((e) => rpcOf(e)?.method === 'getTokenAccountsByOwner')
    .flatMap(tokensIn)
    .filter(isNft);
  const names = nfts.flatMap(({ mint }, i) => [
    [mint, madeUp(i)] as const,
    [nftPositionAddress(mint, program), nftPositionAddress(madeUp(i), program)] as const,
  ]);
  const text = [[wallet, SHOWN] as const, ...names].reduce(
    (out, [real, shown]) => out.replaceAll(real, shown),
    JSON.stringify(kept),
  );
  return JSON.parse(text) as RecordedExchange[];
}

// ---- The recordings.

/** Records what an adapter asks for a wallet. */
async function record(
  wallet: string,
  create: (fetchFn: FetchFn, accounts: SolanaAccounts) => PositionProvider,
): Promise<RecordedExchange[]> {
  const recorder = recordingFetch([]);
  const accounts = new SolanaAccounts({ http: nodeClient(recorder.fetch), url: SOLANA_PUBLIC_RPC });
  const report = await create(recorder.fetch, accounts).getPositions({
    wallet: walletAddress('solana', wallet),
    chains: [SOLANA_MAINNET],
  });
  console.warn(`${report.positions.map((p) => p.label).join(', ')} ${JSON.stringify(report.failed)}`);
  return recorder.exchanges;
}

const dlmm = await record(meteora, (f) => new MeteoraPositions({ http: client('meteora', f, 500) }));
save(
  'meteora.json',
  JSON.parse(JSON.stringify(dlmm.map(trimMeteora)).replaceAll(meteora, SHOWN)) as RecordedExchange[],
);

const whirlpools = await record(orca, (f, accounts) => new OrcaPositions({ accounts, http: client('orca', f, 500) }));
save('orca.json', anonymous(whirlpools, orca, WHIRLPOOL_PROGRAM));

for (const [file, wallet] of [
  ['raydium-ranges.json', ranges],
  ['raydium-shares.json', shares],
] as const) {
  const exchanges = await record(wallet, (f, accounts) => {
    return new RaydiumPositions({ accounts, http: client('raydium', f, 500) });
  });
  save(file, anonymous(exchanges, wallet, RAYDIUM_CLMM_PROGRAM));
}
