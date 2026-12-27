import type {
  ArchAccountResponse,
  ArchChain,
  VenueAccountResponse,
  WithdrawalAddressView,
} from '@defigents/api-contract';
import { fromBaseUnits } from './agents-send.ts';
import { formatUsd } from './format.ts';
import { ARCH_CHAIN_NAMES } from './venues.ts';
import { perpSummary, type PerpSummary } from './wallet-value.ts';

/** A managed wallet's money on Arch as its page says it (Agents 9-6a, ADR 0060). Pure: the components draw it. */

export const USDC_DECIMALS = 6;

export type ArchAccount = NonNullable<ArchAccountResponse['account']>;

/** An answer of the API as its hook keeps it. */
interface Read<T> {
  readonly data: T | undefined;
  readonly error: unknown;
}

/** The account in the figures of the other venues; empty until it is enabled. */
type Figures = Pick<VenueAccountResponse, 'equity' | 'spotUsdc' | 'positions' | 'trading'>;

const EMPTY: Figures = { equity: '0', spotUsdc: '0', positions: [], trading: 'not-enabled' };

/** What the wallet's total counts: the trading account, and the USDC that waits outside it on Arch. */
export function archFigures({ data, error }: Read<ArchAccountResponse>): Read<Figures> {
  if (data === undefined) return { data: undefined, error };
  const { account } = data;
  if (account === null) return { data: EMPTY, error };
  const spotUsdc = fromBaseUnits(account.inWallet, USDC_DECIMALS);
  return { data: { ...EMPTY, equity: account.equity, spotUsdc }, error };
}

/** Arch in one figure and one line, for the choice of the exchange. */
export function archSummary(read: Read<ArchAccountResponse>): PerpSummary {
  if (read.data?.possible === false) return { value: 0, text: 'Needs a recovery phrase', pnl: null };
  if (read.data?.account === null) return { value: 0, text: 'Not enabled yet', pnl: null };
  return perpSummary([{ venue: 'Arch', account: archFigures(read) }]);
}

/** What can leave Arch now, in base units: free in the trading account, or already outside it. */
export function archFree({ withdrawable, inWallet }: Pick<ArchAccount, 'withdrawable' | 'inWallet'>): bigint {
  return BigInt(withdrawable) + BigInt(inWallet);
}

/** Why this amount cannot be withdrawn, or null. */
export function archWithdrawProblem(
  units: bigint,
  account: Pick<ArchAccount, 'withdrawable' | 'inWallet'>,
  minimum: string,
): string | null {
  if (units < BigInt(minimum)) return `Withdraw at least ${fromBaseUnits(minimum, USDC_DECIMALS)} USDC.`;
  const free = archFree(account);
  if (units <= free) return null;
  return `More than can leave Arch now: ${formatUsd(fromBaseUnits(free.toString(), USDC_DECIMALS))}.`;
}

/** Who is on the other side of the trades, with what it holds today: said where money goes in. */
export function makerRisk({ maker }: Pick<ArchAccount, 'maker'>): string {
  return (
    `On Arch every trade is against one market maker. Today it has ${formatUsd(maker.capital)} of its own ` +
    `against ${formatUsd(maker.exposure)} of open positions: a strong move of the market could leave it unable to ` +
    'pay everyone. Keep there only what you can afford to lose.'
  );
}

export const archFamily = (chain: ArchChain): 'eip155' | 'solana' =>
  chain.startsWith('solana:') ? 'solana' : 'eip155';

/** The networks one deposit address works on, as text. */
export function archNetworks(networks: ArchAccountResponse['networks'], family: 'eip155' | 'solana'): string {
  const names = networks.filter((n) => archFamily(n.chain) === family).map((n) => ARCH_CHAIN_NAMES[n.chain]);
  if (names.length < 2) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`;
}

/** The entry of the address book for an address, if it was saved. */
export function bookEntry(
  book: readonly WithdrawalAddressView[],
  family: 'eip155' | 'solana',
  address: string,
): WithdrawalAddressView | undefined {
  const same = (other: string): boolean =>
    family === 'eip155' ? other.toLowerCase() === address.toLowerCase() : other === address;
  return book.find((entry) => entry.family === family && same(entry.address));
}
