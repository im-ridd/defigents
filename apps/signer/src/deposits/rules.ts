import { base58 } from '@scure/base';
import { evmAssetOf, evmChainOf, SOL_ASSET, SOLANA_CHAIN, solanaMintOf } from '../swaps/assets.ts';
import { NATIVE_TOKEN, routersOf } from '../swaps/evm-routers.ts';
import type { SwapFacts } from '../swaps/policy.ts';
import { SYSTEM_PROGRAM } from '../signing/solana.ts';
import { parseUnits } from '../venues/decimal.ts';
import type { Ticket, TicketSignature, TicketTerms } from './tickets.ts';

/**
 * What a ticket allows, as pure functions (ADR 0063, section 4). Each answers with the reasons it does not: none
 * means that it does. Whatever leaves a deposit address goes where the ticket says, so a compromised caller can at
 * worst give a swap back.
 */

/** Dollars, in units of 10^-18. */
export interface TicketCaps {
  perSwap: bigint;
  /** Over 24 hours, for all the workspaces together. */
  perDay: bigint;
  gasPerDay: bigint;
  /** Of the tokens the gas wallet may sell, over 24 hours. */
  fundPerDay: bigint;
}

/** Chosen with the user on 2026-12-29 (docs/piani/fase-swap-3.md). */
export const TICKET_CAPS: TicketCaps = {
  perSwap: parseUnits('500') ?? 0n,
  perDay: parseUnits('2000') ?? 0n,
  gasPerDay: parseUnits('20') ?? 0n,
  fundPerDay: parseUnits('50') ?? 0n,
};

/** The networks these addresses exist on. */
const CHAINS: ReadonlySet<string> = new Set(['eip155:1', 'eip155:42161', SOLANA_CHAIN]);
const MAX_LIFE_MS = 24 * 3_600_000;
/** The fee and the gas together. */
const MAX_FEE_BPS = 1000;
const BPS = 10_000n;
/** The least that what the gas wallet gets back must be worth, against what it gives. */
const FUND_LEAST_BPS = 9_500n;
/** The most a token account holds as rent, in lamports: of the newer token program, before the cut of 2026. */
export const MAX_ACCOUNT_RENT = 2_100_000n;
/** On Solana nothing excludes a transaction that was lost, so the last one may be signed again this many times. */
const SOLANA_SWEEPS = 3;
const EVM_ADDRESS = /^0x[0-9a-f]{40}$/u;
const EVM_TOKEN = /^eip155:\d+\/erc20:(0x[0-9a-f]{40})$/u;
const ZERO = `0x${'0'.repeat(40)}`;

/** The coin of the network itself. */
export function nativeAssetOf(chain: string): string | undefined {
  if (chain === SOLANA_CHAIN) return SOL_ASSET;
  const chainId = evmChainOf(chain);
  return chainId === undefined ? undefined : evmAssetOf(chainId, NATIVE_TOKEN);
}

function isBase58Key(text: string): boolean {
  try {
    return base58.decode(text).length === 32;
  } catch {
    return false;
  }
}

/** The contract or mint of an asset, as addresses are written; undefined for one that is not of the chain. */
function contractOf(chain: string, asset: string): string | undefined {
  if (chain === SOLANA_CHAIN) {
    const mint = solanaMintOf(asset);
    return mint !== undefined && isBase58Key(mint) ? mint : undefined;
  }
  if (asset === nativeAssetOf(chain)) return NATIVE_TOKEN;
  return asset.startsWith(`${chain}/`) ? EVM_TOKEN.exec(asset)?.[1] : undefined;
}

/** Whether an address may be paid on a chain: never a token, a router or nobody, where money would stay for good. */
function isPayable(chain: string, address: string, contracts: readonly (string | undefined)[]): boolean {
  if (contracts.includes(address)) return false;
  if (chain === SOLANA_CHAIN) return isBase58Key(address) && address !== SYSTEM_PROGRAM;
  const chainId = evmChainOf(chain);
  return (
    chainId !== undefined &&
    EVM_ADDRESS.test(address) &&
    address !== ZERO &&
    address !== NATIVE_TOKEN &&
    !routersOf(chainId).has(address)
  );
}

function feeIsWhole({ feeBps, feeTo }: TicketTerms): boolean {
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > MAX_FEE_BPS) return false;
  return feeBps > 0 === (feeTo !== null);
}

/** The gas comes back only where we sent some: with the network's own coin an address pays for itself. */
function repayIsWhole({ chain, sellAsset, feeBps, repayBps }: TicketTerms): boolean {
  if (!Number.isInteger(repayBps) || repayBps < 0 || feeBps + repayBps > MAX_FEE_BPS) return false;
  return repayBps === 0 || sellAsset !== nativeAssetOf(chain);
}

/** Why these terms cannot be a ticket. */
export function termsRefusals(terms: TicketTerms, now: Date): string[] {
  const { chain, sellAsset, buyAsset } = terms;
  if (!CHAINS.has(chain)) return ['chain'];
  const contracts = [contractOf(chain, sellAsset), contractOf(chain, buyAsset)];
  const [sold, bought] = contracts;
  const reasons: string[] = [];
  if (sold === undefined || bought === undefined || sold === bought) reasons.push('pair');
  if (terms.sellAmount <= 0n || terms.minBuy <= 0n) reasons.push('amounts');
  const payees = [terms.recipient, terms.refundTo, ...(terms.feeTo === null ? [] : [terms.feeTo])];
  if (!payees.every((address) => isPayable(chain, address, contracts))) reasons.push('address');
  if (!feeIsWhole(terms) || !repayIsWhole(terms)) reasons.push('fee');
  const life = terms.expiresAt.getTime() - now.getTime();
  if (!(life > 0 && life <= MAX_LIFE_MS)) reasons.push('expiry');
  return reasons;
}

/** Why a value goes over the caps; one that nobody can tell does. */
export function capRefusals(value: bigint | undefined, swappedToday: bigint, caps: TicketCaps): string[] {
  if (value === undefined) return ['unpriced'];
  const reasons: string[] = [];
  if (value > caps.perSwap) reasons.push('swap-cap');
  if (swappedToday + value > caps.perDay) reasons.push('daily-cap');
  return reasons;
}

/** Why a ticket may no longer be swapped. */
const lifeRefusals = (ticket: Ticket, now: Date): string[] =>
  now.getTime() >= ticket.expiresAt.getTime() ? ['expired'] : [];

/** Why a swap is not the one agreed. Who receives it is checked where the transaction is read. */
export function swapRefusals(ticket: Ticket, facts: SwapFacts, now: Date): string[] {
  const reasons = lifeRefusals(ticket, now);
  if (facts.chain !== ticket.chain) reasons.push('chain');
  if (facts.sellAsset !== ticket.sellAsset || facts.buyAsset !== ticket.buyAsset) reasons.push('pair');
  if (facts.amountIn > ticket.sellAmount) reasons.push('amount');
  if (facts.minOut < ticket.minBuy) reasons.push('worse-price');
  return reasons;
}

/** Why a router may not be allowed to take this much. Taking an allowance back is always right. */
export function approvalRefusals(ticket: Ticket, asset: string | undefined, amount: bigint, now: Date): string[] {
  if (amount === 0n) return [];
  const reasons = lifeRefusals(ticket, now);
  if (asset !== ticket.sellAsset) reasons.push('pair');
  if (amount > ticket.sellAmount) reasons.push('amount');
  return reasons;
}

/** A transfer read from its transaction, except for who it pays. */
export interface Moved {
  asset: string | undefined;
  amount: bigint;
  slot: string;
  /** Empty token accounts closed on the way, whose rent is in the amount: on Solana only. */
  closed?: number;
}

/** What was sent, back to where the ticket says: always, also paused or expired. */
export const refundRefusals = (ticket: Ticket, moved: Moved): string[] =>
  moved.asset === ticket.sellAsset ? [] : ['pair'];

/** The second step of a swap on Solana, where only the address that swaps can prove what it was paid. */
export function deliveryRefusals(ticket: Ticket, moved: Moved): string[] {
  const reasons: string[] = [];
  if (ticket.chain !== SOLANA_CHAIN || moved.asset !== ticket.buyAsset) reasons.push('pair');
  if (moved.amount < ticket.minBuy) reasons.push('amount');
  return reasons;
}

/** Our part: only of a swap already signed, within the percentage agreed, and each half of it once. */
const shareRefusals =
  (share: 'fee' | 'repay', bpsOf: (ticket: Ticket) => number) =>
  (ticket: Ticket, moved: Moved, signed: readonly TicketSignature[]): string[] => {
    const reasons: string[] = [];
    const bps = bpsOf(ticket);
    if (bps === 0) reasons.push('no-fee');
    if (moved.asset !== ticket.sellAsset) reasons.push('pair');
    if (moved.amount > (ticket.sellAmount * BigInt(bps)) / BPS) reasons.push('amount');
    if (!signed.some(({ purpose }) => purpose === 'swap')) reasons.push('not-swapped');
    if (signed.some(({ purpose, slot }) => purpose === share && slot !== moved.slot)) reasons.push('twice');
    return reasons;
  };

export const feeRefusals = shareRefusals('fee', (ticket) => ticket.feeBps);
/** The gas we put forward, in the coin of the deposit. */
export const repayRefusals = shareRefusals('repay', (ticket) => ticket.repayBps);

/** Gas goes only where a token was sent: with the network's own coin an address pays for itself. */
export function gasRefusals(ticket: Ticket, moved: Moved): string[] {
  const native = nativeAssetOf(ticket.chain);
  return ticket.sellAsset === native || moved.asset !== native ? ['pair'] : [];
}

/**
 * The token account of what is deposited, opened by the gas wallet before anything arrives: once, and only for the coin
 * and the address of the ticket. Without it whoever sends pays for an account that stays ours.
 */
export function accountRefusals(
  ticket: Ticket,
  opened: { owner: string; mint: string; slot: string },
  signed: readonly TicketSignature[],
  now: Date,
): string[] {
  const reasons = lifeRefusals(ticket, now);
  const { chain, sellAsset, depositAddress } = ticket;
  if (chain !== SOLANA_CHAIN || sellAsset === SOL_ASSET || solanaMintOf(sellAsset) !== opened.mint)
    reasons.push('pair');
  if (opened.owner !== depositAddress) reasons.push('address');
  if (signed.some(({ purpose, slot }) => purpose === 'account' && slot !== opened.slot)) reasons.push('twice');
  return reasons;
}

/** Whether nothing of the user can still be on the address in the network's own coin. */
function isServed(ticket: Ticket, signed: readonly TicketSignature[], now: Date): boolean {
  const { chain, buyAsset } = ticket;
  const did = (wanted: TicketSignature['purpose']): boolean => signed.some(({ purpose }) => purpose === wanted);
  // On Solana what was bought stays there until it is delivered.
  if (chain === SOLANA_CHAIN && buyAsset === SOL_ASSET && did('swap')) return did('deliver');
  // Past its time it can no longer be swapped: only gas of ours can be there.
  return did('swap') || did('refund') || lifeRefusals(ticket, now).length > 0;
}

/** Whether another one may be signed: where transactions are numbered only one goes through, on Solana each could. */
function isSweptEnough({ chain }: Ticket, slot: string, signed: readonly TicketSignature[]): boolean {
  const others = new Set(signed.filter((s) => s.purpose === 'sweep' && s.slot !== slot).map((s) => s.slot));
  return others.size >= (chain === SOLANA_CHAIN ? SOLANA_SWEEPS : 1);
}

/** What was left, back to the gas wallet: at the end, and never more than was sent and the rent of what it closes. */
export function sweepRefusals(ticket: Ticket, moved: Moved, signed: readonly TicketSignature[], now: Date): string[] {
  const native = nativeAssetOf(ticket.chain);
  const reasons: string[] = [];
  if (ticket.sellAsset === native || moved.asset !== native) reasons.push('pair');
  const sent = signed.filter(({ purpose }) => purpose === 'gas').reduce((sum, { amount }) => sum + amount, 0n);
  if (moved.amount > sent + BigInt(moved.closed ?? 0) * MAX_ACCOUNT_RENT) reasons.push('amount');
  if (!isServed(ticket, signed, now)) reasons.push('not-over');
  if (isSweptEnough(ticket, moved.slot, signed)) reasons.push('twice');
  return reasons;
}

/** What a deposit from the gas wallet is held against, besides its ticket. */
export interface Funding {
  /** The gas wallet, on the chain of the ticket. */
  wallet: string;
  /** Dollars of what is sold, and of the least that comes back; undefined without a fresh price. */
  sold: bigint | undefined;
  bought: bigint | undefined;
}

/**
 * The tokens that came back to the gas wallet, sold for the coin that pays the gas (plan S-3e-2b). It is a swap like any
 * other, whose deposit comes from there: so everything it can give goes back there, at a price near the market's.
 */
export function fundRefusals(
  ticket: Ticket,
  moved: Moved,
  signed: readonly TicketSignature[],
  { wallet, sold, bought }: Funding,
): string[] {
  const reasons: string[] = [];
  const payees = [ticket.recipient, ticket.refundTo, ticket.feeTo ?? wallet];
  if (payees.some((address) => address !== wallet)) reasons.push('not-ours');
  const native = nativeAssetOf(ticket.chain);
  if (moved.asset !== ticket.sellAsset || moved.asset === native || ticket.buyAsset !== native) reasons.push('pair');
  if (moved.amount > ticket.sellAmount) reasons.push('amount');
  if (signed.some(({ purpose, slot }) => purpose === 'fund' && slot !== moved.slot)) reasons.push('twice');
  if (sold === undefined || bought === undefined) return [...reasons, 'unpriced'];
  // What stays out of the swap comes back as it is.
  const swapped = (sold * (BPS - BigInt(ticket.feeBps + ticket.repayBps))) / BPS;
  if (bought * BPS < swapped * FUND_LEAST_BPS) reasons.push('worse-price');
  return reasons;
}
