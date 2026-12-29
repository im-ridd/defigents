import type { OwnSwapsResponse } from '@defigents/api-contract';
import { fromBaseUnits } from './agents-send.ts';
import { formatAmount, formatUsd } from './format.ts';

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

/** What was used of each limit in the last 24 hours. */
export const limitLines = (limits: NonNullable<OwnSwapsResponse['limits']>): { label: string; value: string }[] => [
  { label: 'Swapped in 24 hours', value: `${formatUsd(limits.swappedToday)} of ${formatUsd(limits.perDay)}` },
  { label: 'Gas in 24 hours', value: `${formatUsd(limits.gasToday)} of ${formatUsd(limits.gasPerDay)}` },
  { label: 'Most for one swap', value: formatUsd(limits.perSwap) },
];
