import type { OwnSwapsResponse } from '@defigents/api-contract';
import { fromBaseUnits } from './agents-send.ts';
import { formatAmount, formatPercent, formatUsd, formatUsdFine } from './format.ts';

/** The swaps through deposit addresses of ours, as their operator reads them (ADR 0063). */

export interface OwnSwapsText {
  readonly line: string;
  readonly good: boolean;
  /** The phrase of the addresses is still to be written down and confirmed. */
  readonly needsPhrase: boolean;
}

const TEXTS: Readonly<Record<OwnSwapsResponse['state'], OwnSwapsText>> = {
  none: {
    line: 'Not set up yet: make their recovery phrase first. Until then these routes only show a price.',
    good: false,
    needsPhrase: true,
  },
  unconfirmed: {
    line: 'Their phrase was not confirmed: make a new one and write it down.',
    good: false,
    needsPhrase: true,
  },
  ready: { line: 'On: swaps can be opened on these routes.', good: true, needsPhrase: false },
  paused: {
    line: 'Paused: nothing new is opened or swapped. What was already sent still goes back.',
    good: false,
    needsPhrase: false,
  },
  locked: {
    line: 'The signer is locked: unlock it, and the swaps already open go on by themselves.',
    good: false,
    needsPhrase: false,
  },
  unreachable: {
    line: 'The signer does not answer: nothing can be opened or swapped.',
    good: false,
    needsPhrase: false,
  },
};

export const ownSwapsText = (state: OwnSwapsResponse['state']): OwnSwapsText => TEXTS[state];

type Gas = OwnSwapsResponse['gas'][number];

/** "0.05 ETH", "Empty", or that nobody could read it. */
export function gasText({ balance, decimals, symbol }: Gas): string {
  if (balance === null) return 'Could not be read';
  return balance === '0' ? 'Empty' : `${formatAmount(fromBaseUnits(balance, decimals))} ${symbol}`;
}

/** The wallet that pays the gas has one address for all the EVM networks, and shows it once. */
export function gasAddresses(gas: readonly Gas[]): { address: string; networks: string }[] {
  const byAddress = Map.groupBy(gas, ({ address }) => address);
  return Array.from(byAddress, ([address, held]) => ({
    address,
    networks: held.map(({ network }) => network).join(', '),
  }));
}

export interface KeptLine {
  readonly asset: string;
  readonly label: string;
  /** Null where there is only a fee: a deposit in the network's own coin pays for itself. */
  readonly gas: string | null;
  /** Null while no fee was ever taken in this coin. */
  readonly fee: string | null;
  readonly swaps: string;
  /** What the wallet holds of it now; null when that could not be read. */
  readonly held: string | null;
}

/** What came back to the gas wallet, a line for each coin; a fee that went to the operator's wallet is not there. */
export const keptLines = (kept: OwnSwapsResponse['kept']): KeptLine[] =>
  kept
    .filter(({ gas, fee }) => gas !== '0' || fee !== '0')
    .map(({ asset, network, symbol, decimals, swaps, gas, fee, held }) => {
      const amount = (units: string): string => `${formatAmount(fromBaseUnits(units, decimals))} ${symbol}`;
      return {
        asset,
        label: `${symbol} on ${network}`,
        gas: gas === '0' && fee !== '0' ? null : amount(gas),
        fee: fee === '0' ? null : amount(fee),
        swaps: swaps === 1 ? 'from 1 swap' : `from ${String(swaps)} swaps`,
        held: held === null ? null : `wallet holds ${amount(held)}`,
      };
    });

type Kept = OwnSwapsResponse['kept'][number];

/** A coin of the gas wallet that can be turned into the one that pays the gas on its network. */
export interface Refill extends Pick<Kept, 'asset' | 'network' | 'symbol' | 'decimals'> {
  readonly held: string;
  readonly into: Pick<Gas, 'asset' | 'symbol' | 'decimals'>;
}

/** Null while nothing can be swapped, with nothing in the wallet, and for the coin that pays the gas itself. */
export function refillOf(
  { asset, network, symbol, decimals, held }: Kept,
  { state, gas }: Pick<OwnSwapsResponse, 'state' | 'gas'>,
): Refill | null {
  const into = gas.find(({ chain }) => asset.startsWith(`${chain}/`));
  if (state !== 'ready' || held === null || held === '0' || into === undefined || into.asset === asset) return null;
  return { asset, network, symbol, decimals, held, into };
}

/** Above this, in percent, it is better to wait until there is more. */
const DEAR_REFILL = 5;

/** Why this much cannot be turned into gas now; null when it can. `usd` is what it is worth, when that is known. */
export function refillProblem(
  { held, decimals, symbol }: Refill,
  units: string | null,
  usd: string | null,
  limits: OwnSwapsResponse['limits'],
): string | null {
  if (units === null) return `Type how much ${symbol} to turn into gas.`;
  if (BigInt(units) > BigInt(held)) {
    return `The wallet holds ${formatAmount(fromBaseUnits(held, decimals))} ${symbol}.`;
  }
  if (usd === null || limits === null) return null;
  const left = Math.max(0, Number(limits.fundPerDay) - Number(limits.fundedToday));
  if (Number(usd) <= left) return null;
  return `At most ${formatUsd(limits.fundPerDay)} in 24 hours can be turned into gas: ${formatUsd(String(left))} are left.`;
}

/** All that is lost against the market, in dollars where they are known. */
export function refillCost(cost: string, usd: string | null): string {
  const lost = Math.max(0, Number(cost));
  return usd === null ? formatPercent(String(lost)) : formatUsdFine(String((lost * Number(usd)) / 100));
}

/** What it costs next to what is turned, when it is worth waiting for more. */
export function refillWarning(cost: string | null): string | null {
  if (cost === null) return 'We do not know the market price of this coin: check that the amount is right.';
  if (Number(cost) < DEAR_REFILL) return null;
  return `${formatPercent(cost)} of it goes in costs: with more in the wallet the same swap costs less.`;
}

/** What was used of each limit in the last 24 hours. */
export const limitLines = (limits: NonNullable<OwnSwapsResponse['limits']>): { label: string; value: string }[] => [
  { label: 'Swapped in 24 hours', value: `${formatUsd(limits.swappedToday)} of ${formatUsd(limits.perDay)}` },
  { label: 'Gas in 24 hours', value: `${formatUsd(limits.gasToday)} of ${formatUsd(limits.gasPerDay)}` },
  {
    label: 'Turned into gas in 24 hours',
    value: `${formatUsd(limits.fundedToday)} of ${formatUsd(limits.fundPerDay)}`,
  },
  { label: 'Most for one swap', value: formatUsd(limits.perSwap) },
];
