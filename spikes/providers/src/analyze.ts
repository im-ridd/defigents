import { chainById, selectChains, type EvmChain } from './chains.ts';
import { scoreProvider, sumScores, truthEntries, type Score, type TruthEntry } from './compare.ts';
import type { Wallet } from './config.ts';
import { alchemyPortfolio } from './providers/alchemy.ts';
import { blockscout } from './providers/blockscout.ts';
import { etherscan } from './providers/etherscan.ts';
import { evmPriceKey, llamaPrices, priceOf, solanaPriceKey, type PriceBook } from './providers/prices.ts';
import { heliusDas, readSolanaTruth } from './providers/solana.ts';
import { readAave, type AaveResult } from './protocols/aave.ts';
import { zerionWallet } from './providers/zerion.ts';
import { readEvmTruth } from './truth/evm.ts';
import type { ChainTruth, DefiPosition, Holding, ProviderRun, TokenKey } from './types.ts';

export interface ChainAnalysis {
  chain: string;
  rpc: string | undefined;
  truthErrors: string[];
  entries: TruthEntry[];
  scores: Score[];
}

export interface WalletAnalysis {
  wallet: Wallet;
  runs: ProviderRun[];
  chains: ChainAnalysis[];
  totals: Score[];
  truthUsd: number;
  defi: DefiPosition[];
  /** Aave v3 read directly from the Pool contracts: the reference for DeFi positions. */
  aave: AaveResult | undefined;
  /** Holdings Zerion found on chains that are not in our registry. */
  outsideRegistry: Holding[];
  notes: string[];
  priceErrors: string[];
}

function tokenUnion(runs: readonly ProviderRun[], chain: string): Set<TokenKey> {
  const tokens = new Set<TokenKey>();
  for (const run of runs) for (const h of run.holdings) if (h.chain === chain) tokens.add(h.token);
  return tokens;
}

function symbolHints(runs: readonly ProviderRun[], chain: string): Map<TokenKey, string> {
  const hints = new Map<TokenKey, string>();
  for (const run of runs) {
    for (const h of run.holdings) if (h.chain === chain && h.symbol && !hints.has(h.token)) hints.set(h.token, h.symbol);
  }
  return hints;
}

function analyzeChain(truth: ChainTruth, runs: readonly ProviderRun[], priceKey: (token: TokenKey) => string, book: PriceBook): ChainAnalysis {
  const entries = truthEntries(truth, (token) => priceOf(book, priceKey(token)), symbolHints(runs, truth.chain));
  return {
    chain: truth.chain,
    rpc: truth.rpc,
    truthErrors: truth.errors,
    entries,
    scores: runs.map((run) => scoreProvider(run, truth.chain, truth, entries)),
  };
}

function nonZeroKeys(truth: ChainTruth, priceKey: (token: TokenKey) => string): string[] {
  const keys = [...truth.tokens].filter(([, v]) => v.raw > 0n).map(([token]) => priceKey(token));
  if (truth.native !== undefined && truth.native > 0n) keys.push(priceKey('native'));
  return keys;
}

function buildResult(
  wallet: Wallet,
  runs: ProviderRun[],
  chains: ChainAnalysis[],
  extra: Pick<WalletAnalysis, 'defi' | 'aave' | 'notes' | 'priceErrors'>,
): WalletAnalysis {
  const relevant = chains.filter((c) => c.entries.length > 0 || c.truthErrors.length > 0);
  const totals = runs.map((run) => sumScores(run.provider, relevant.flatMap((c) => c.scores.filter((s) => s.provider === run.provider))));
  const truthUsd = relevant.reduce((sum, c) => sum + c.entries.reduce((s, e) => s + (e.usd ?? 0), 0), 0);
  for (const total of totals) total.truthUsd = truthUsd;
  const outsideRegistry = runs.flatMap((r) => r.holdings.filter((h) => h.chain.startsWith('zerion:')));
  return { wallet, runs, chains: relevant, totals, truthUsd, outsideRegistry, ...extra };
}

export async function analyzeEvmWallet(wallet: Wallet): Promise<WalletAnalysis> {
  const { chains, unknown } = selectChains(wallet.chains);
  const notes = unknown.length > 0 ? [`chain non in registro, ignorate: ${unknown.join(', ')}`] : [];
  const [alchemy, zerion, blockscoutRun, etherscanRun, aave] = await Promise.all([
    alchemyPortfolio(wallet.address, chains),
    zerionWallet(wallet.address, 'evm'),
    blockscout(wallet.address, chains),
    etherscan(wallet.address, chains),
    readAave(wallet.address),
  ]);
  const runs = [alchemy, zerion.run, blockscoutRun, etherscanRun];
  const truths = await Promise.all(chains.map((c) => readEvmTruth(wallet.address, c, tokenUnion(runs, c.id))));
  const keyFor = (truth: ChainTruth) => (token: TokenKey) => evmPriceKey(chainById(truth.chain) as EvmChain, token);
  const book = await llamaPrices(truths.flatMap((t) => nonZeroKeys(t, keyFor(t))));
  const analyses = truths.map((t) => analyzeChain(t, runs, keyFor(t), book));
  return buildResult(wallet, runs, analyses, { defi: zerion.defi, aave, notes, priceErrors: book.errors });
}

export async function analyzeSolanaWallet(wallet: Wallet): Promise<WalletAnalysis> {
  const [helius, zerion] = await Promise.all([heliusDas(wallet.address), zerionWallet(wallet.address, 'solana')]);
  const runs = [helius, zerion.run];
  const truth = await readSolanaTruth(wallet.address);
  const book = await llamaPrices(nonZeroKeys(truth, solanaPriceKey));
  const analysis = analyzeChain(truth, runs, solanaPriceKey, book);
  return buildResult(wallet, runs, [analysis], { defi: zerion.defi, aave: undefined, notes: [], priceErrors: book.errors });
}
