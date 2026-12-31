import type { DepositSwapView, PortfolioResponse, WalletSummary } from '@defigents/api-contract';
import { familyLabel } from './format.ts';

/** The user's own wallets as addresses to pick: those that can receive on a network, the likeliest first. */

/** The families whose addresses are told apart by more than the family (ADR 0023, 0024, 0029). */
const NAMED: ReadonlyMap<string, string> = new Map([
  ['bip122:000000000019d6689c085ae165831e93', 'Bitcoin'],
  ['bip122:12a765e31ffd4059bada1e25190f6e98', 'Litecoin'],
  ['bip122:1a91e3dace36e2be3bf030a65679fe82', 'Dogecoin'],
  ['cosmos:cosmoshub-4', 'Cosmos Hub'],
  ['cosmos:thorchain-1', 'THORChain'],
]);
/** One address of these works on every network of the family. */
const WHOLE: ReadonlySet<string> = new Set(['eip155', 'solana', 'tron', 'ton']);

/** A key that gives all the addresses of an account, and is not one of them. */
const EXTENDED = /^(?:[xyz]pub|[LM]tub)/u;
export const isExtendedKey = ({ address }: Pick<WalletSummary, 'address'>): boolean => EXTENDED.test(address);

type Followed = Pick<WalletSummary, 'id' | 'family' | 'address' | 'label' | 'managedWalletId'>;

function isOn({ family, address }: Followed, chain: string): boolean {
  const namespace = chain.slice(0, chain.indexOf(':'));
  if (family !== namespace) return false;
  return WHOLE.has(namespace) || NAMED.get(chain) === familyLabel(family, address);
}

const same = (a: string, b: string): boolean => a === b || (a.startsWith('0x') && a.toLowerCase() === b.toLowerCase());

/** The wallet an address belongs to, picked or pasted; undefined when it is not one of the user's. */
export const walletAt = <T extends Followed>(wallets: readonly T[], address: string): T | undefined =>
  wallets.find((wallet) => same(wallet.address, address.trim()));

export interface OwnWallet {
  readonly id: string;
  readonly label: string;
  readonly address: string;
  /** One of Agents: the app has its keys. */
  readonly managed: boolean;
  /** Followed by its extended key: there is no address to send to. */
  readonly extended: boolean;
  readonly valueUsd: string | undefined;
}

/**
 * The wallets for a coin's network: first the one used in the last swap there, then those that hold the coin, then
 * by value; those of Agents after the others, and last those followed by an extended key.
 */
export function ownWallets(
  wallets: readonly Followed[],
  { chain, asset }: Readonly<{ chain: string; asset: string }>,
  known: Readonly<{
    lastUsed: string | undefined;
    portfolios: readonly Pick<PortfolioResponse, 'byWallet' | 'assets'>[];
  }>,
): OwnWallet[] {
  const values = new Map(known.portfolios.flatMap((p) => p.byWallet.map((w) => [w.walletId, w.valueUsd] as const)));
  const holding = new Set(
    known.portfolios
      .flatMap((p) =>
        p.assets
          .filter((held) => same(held.assetId.toLowerCase(), asset.toLowerCase()))
          .flatMap((held) => held.wallets),
      )
      .map(({ walletId }) => walletId),
  );
  const rank = (wallet: OwnWallet): readonly number[] => [
    Number(wallet.extended),
    Number(wallet.managed),
    Number(known.lastUsed === undefined || !same(wallet.address, known.lastUsed)),
    Number(!holding.has(wallet.id)),
    -Number(wallet.valueUsd ?? '0'),
  ];
  return wallets
    .filter((wallet) => isOn(wallet, chain))
    .map((wallet) => ({
      id: wallet.id,
      label: wallet.label,
      address: wallet.address,
      managed: wallet.managedWalletId !== null,
      extended: isExtendedKey(wallet),
      valueUsd: values.get(wallet.id),
    }))
    .toSorted((a, b) => {
      const [first, second] = [rank(a), rank(b)];
      const at = first.findIndex((value, index) => value !== second[index]);
      return at === -1 ? 0 : (first[at] ?? 0) - (second[at] ?? 0);
    });
}

/** The address used last on a network, among the swaps opened (the newest first): received there, or refunded there. */
export function lastAddress(
  swaps: readonly Pick<DepositSwapView, 'sell' | 'buy' | 'recipient' | 'refundTo'>[],
  chain: string,
): string | undefined {
  const on = (asset: string): boolean => asset.startsWith(`${chain}/`);
  const used = swaps.find(({ sell, buy }) => on(buy) || on(sell));
  if (used === undefined) return undefined;
  return on(used.buy) ? used.recipient : used.refundTo;
}
