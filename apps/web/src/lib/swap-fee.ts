import type { OwnSwapsResponse, SwapFeesHeldResponse } from '@defigents/api-contract';
import { fromBaseUnits } from './agents-send.ts';
import { formatAmount } from './format.ts';
import { swapProvider } from './swap-comparison.ts';

/** Where our fee is, as the operator reads it: in their wallets already, or still at the services. */

/** One of the operator's wallets: the EVM networks share one, which most services know too. */
export interface FeeWallet {
  readonly key: 'account' | 'solanaAccount' | 'thorchainAccount';
  readonly title: string;
  readonly label: string;
  readonly hint: string;
  /** Told while there is none. */
  readonly missing: string;
  readonly fits: (address: string) => boolean;
}

const isEvm = (address: string): boolean => address.startsWith('0x');
const isThorchain = (address: string): boolean => address.startsWith('thor1');

export const FEE_WALLETS: readonly FeeWallet[] = [
  {
    key: 'account',
    title: 'Ethereum, Arbitrum and the services',
    label: 'Your Ethereum wallet (0x…)',
    hint: 'Not an address of an exchange: to collect what the services hold, this wallet must sign.',
    missing: 'Not charged yet: first choose this wallet.',
    fits: isEvm,
  },
  {
    key: 'solanaAccount',
    title: 'Solana',
    label: 'Your Solana wallet',
    hint: 'A wallet of yours, not an address of an exchange.',
    missing: 'None: on Solana the fee stays in the gas wallet.',
    fits: (address) => address !== '' && !isEvm(address) && !isThorchain(address),
  },
  {
    key: 'thorchainAccount',
    title: 'THORChain',
    label: 'Your THORChain wallet (thor1…)',
    hint: 'A wallet of yours, not an address of an exchange. The fee arrives there in RUNE.',
    missing: 'None: THORChain is not used until you choose this wallet.',
    fits: isThorchain,
  },
];

/** Where each service lets the wallet withdraw. */
const WITHDRAWALS: Readonly<Record<string, string>> = {
  'near-intents': 'https://near-intents.org/account',
  relay: 'https://relay.link/claim-app-fees',
};

export interface HeldLine {
  readonly id: string;
  readonly name: string;
  readonly amounts: readonly string[];
  /** Null with nothing to withdraw. */
  readonly withdrawUrl: string | null;
}

const amountText = (units: string, decimals: number, symbol: string): string =>
  `${formatAmount(fromBaseUnits(units, decimals))} ${symbol}`;

/** What each service holds; one that could not be read is never told as empty. */
export const heldLines = ({ services }: SwapFeesHeldResponse): HeldLine[] =>
  services.map(({ id, held }) => {
    const line = { id, name: swapProvider(id), withdrawUrl: null };
    if (held === null) return { ...line, amounts: ['Could not be read'] };
    if (held.length === 0) return { ...line, amounts: ['Nothing'] };
    const amounts = held.map(({ units, decimals, symbol }) => amountText(units, decimals, symbol));
    return { ...line, amounts, withdrawUrl: WITHDRAWALS[id] ?? null };
  });

/** What the swaps we sign already sent to the operator's wallets, coin by coin. */
export const receivedLines = (kept: OwnSwapsResponse['kept']): { label: string; value: string }[] =>
  kept
    .filter(({ sent }) => sent !== '0')
    .map(({ symbol, network, decimals, sent }) => ({
      label: `${symbol} on ${network}`,
      value: amountText(sent, decimals, symbol),
    }));
