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

/** Where the operator can receive what stays with us: one address is good for every EVM network. */
export const KEPT_WALLETS = [
  { family: 'evm', networks: 'Ethereum and Arbitrum', placeholder: '0x…' },
  { family: 'solana', networks: 'Solana', placeholder: 'Solana address' },
] as const;

export interface KeptLine {
  readonly asset: string;
  readonly label: string;
  /** Null where there is only a fee: a deposit in the network's own coin pays for itself. */
  readonly gas: string | null;
  /** Null while no fee was ever taken in this coin. */
  readonly fee: string | null;
  readonly swaps: string;
}

/** What came back, a line for each coin. */
export const keptLines = (kept: OwnSwapsResponse['kept']): KeptLine[] =>
  kept.map(({ asset, network, symbol, decimals, swaps, gas, fee }) => {
    const amount = (units: string): string => `${formatAmount(fromBaseUnits(units, decimals))} ${symbol}`;
    return {
      asset,
      label: `${symbol} on ${network}`,
      gas: gas === '0' && fee !== '0' ? null : amount(gas),
      fee: fee === '0' ? null : amount(fee),
      swaps: swaps === 1 ? 'from 1 swap' : `from ${String(swaps)} swaps`,
    };
  });

/** What was used of each limit in the last 24 hours. */
export const limitLines = (limits: NonNullable<OwnSwapsResponse['limits']>): { label: string; value: string }[] => [
  { label: 'Swapped in 24 hours', value: `${formatUsd(limits.swappedToday)} of ${formatUsd(limits.perDay)}` },
  { label: 'Gas in 24 hours', value: `${formatUsd(limits.gasToday)} of ${formatUsd(limits.gasPerDay)}` },
  { label: 'Most for one swap', value: formatUsd(limits.perSwap) },
];
