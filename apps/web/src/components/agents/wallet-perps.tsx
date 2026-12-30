'use client';

import type {
  AgentsStatusResponse,
  ArchAccountResponse,
  ManagedWalletView,
  PortfolioResponse,
  TradeHistoryResponse,
  VenueAccountResponse,
} from '@defigents/api-contract';
import { useCallback, useEffect, useRef, type JSX } from 'react';
import { KeptSection, useVisited } from '@/components/swipe-sections.tsx';
import { useArchApi } from '@/lib/arch-api.ts';
import { archSummary } from '@/lib/arch.ts';
import type { Money } from '@/lib/money.tsx';
import { usePerpVenueChoice, VENUE_KEYS } from '@/lib/perp-choice.ts';
import { useApiData, type ApiData } from '@/lib/use-api-data.ts';
import { useVenueApi } from '@/lib/venue-api.ts';
import { hasAccount, PERP_VENUES, type PerpVenue } from '@/lib/venues.ts';
import { perpProfits, perpProfitUsd, perpSummary, type PerpSummary } from '@/lib/wallet-value.ts';
import { ArchSection } from './arch-section.tsx';
import { PerpSection } from './perp-section.tsx';
import { VenuePicker } from './venue-picker.tsx';

/** A wallet's account on one venue, as the page reads it. */
interface PerpAccount {
  readonly venue: PerpVenue;
  readonly account: ApiData<VenueAccountResponse>;
  /** Its profit in dollars: undefined while it is read, null when nothing tells it. */
  readonly profit: number | null | undefined;
}

/** The perp side of a wallet: its accounts, and what they make together. */
export interface WalletPerps {
  /** Never empty. */
  readonly accounts: readonly PerpAccount[];
  /** Its money on Arch, and whether it can have an account there (ADR 0060). */
  readonly arch: ApiData<ArchAccountResponse>;
  readonly summary: PerpSummary;
  readonly profit: number | null | undefined;
  /** Reads the accounts again; stable. */
  readonly reload: () => Promise<void>;
}

const nothing = (): Promise<never> => Promise.reject(new Error('Nothing to read on this venue'));

/** The open positions, as one key: it changes when one opens, closes or changes size. */
function positionsKey(account: ApiData<VenueAccountResponse>): string | undefined {
  return account.data?.positions.map((p) => `${p.market}:${p.size}`).join('|');
}

/** Reads the closed positions again when the open ones change: one may have just closed. */
function useHistoryAfterCloses(
  account: ApiData<VenueAccountResponse>,
  history: ApiData<TradeHistoryResponse>,
  active: boolean,
): void {
  const key = positionsKey(account);
  const seen = useRef(key);
  const { reload } = history;
  useEffect(() => {
    const before = seen.current;
    if (key === undefined || key === before) return;
    seen.current = key;
    if (active && before !== undefined) reload().catch(() => undefined);
  }, [key, reload, active]);
}

/**
 * The account of a wallet on a venue, null without an address there. Its closed positions are shared
 * with the History tab.
 */
function usePerpAccount(tenantId: string, wallet: ManagedWalletView, venue: PerpVenue): PerpAccount | null {
  const calls = useVenueApi(tenantId, wallet.id, venue.slug);
  const held = hasAccount(venue, wallet);
  const account = useApiData(held ? calls.account : nothing, held ? calls.key('account') : undefined);
  const history = useApiData(held ? calls.history : nothing, held ? calls.key('history') : undefined);
  useHistoryAfterCloses(account, history, held);
  return held ? { venue, account, profit: perpProfitUsd(history, account) } : null;
}

/** The wallet's accounts on every venue; null for a wallet without an address on any. */
export function useWalletPerps(tenantId: string, wallet: ManagedWalletView): WalletPerps | null {
  const hyperliquid = usePerpAccount(tenantId, wallet, PERP_VENUES.hyperliquid);
  const pacifica = usePerpAccount(tenantId, wallet, PERP_VENUES.pacifica);
  const imperial = usePerpAccount(tenantId, wallet, PERP_VENUES.imperial);
  const onArch = usePerpAccount(tenantId, wallet, PERP_VENUES.arch);
  const archCalls = useArchApi(tenantId, wallet.id);
  const arch = useApiData(archCalls.account, archCalls.key);
  const reloadArch = arch.reload;
  const reloadHyperliquid = hyperliquid?.account.reload;
  const reloadPacifica = pacifica?.account.reload;
  const reloadImperial = imperial?.account.reload;
  const reloadOnArch = onArch?.account.reload;
  const reload = useCallback(async (): Promise<void> => {
    await Promise.all([reloadHyperliquid?.(), reloadPacifica?.(), reloadImperial?.(), reloadOnArch?.(), reloadArch()]);
  }, [reloadHyperliquid, reloadPacifica, reloadImperial, reloadOnArch, reloadArch]);
  const accounts = [hyperliquid, pacifica, imperial, onArch].filter((a) => a !== null);
  if (accounts.length === 0) return null;
  return {
    accounts,
    arch,
    summary: perpSummary(accounts.map((a) => ({ venue: a.venue.name, account: a.account }))),
    profit: perpProfits(accounts.map((a) => a.profit)),
    reload,
  };
}

/**
 * The perp section of a managed wallet's page: its account on the exchange picked (Agents 8-3), the
 * choice kept for the next visit. Each account stays mounted once opened; only the one in view is
 * read again and again.
 */
export function PerpAccounts({
  tenantId,
  wallet,
  wallets,
  status,
  perps: { accounts, arch },
  money,
  live,
  holdings,
  onMoved,
  onOpened,
}: Readonly<{
  tenantId: string;
  wallet: ManagedWalletView;
  wallets: readonly ManagedWalletView[];
  status: AgentsStatusResponse;
  perps: Pick<WalletPerps, 'accounts' | 'arch'>;
  money: Money;
  /** The perp section shows. */
  live: boolean;
  /** What the wallet holds on chain (its portfolio): a deposit is checked against it. */
  holdings: PortfolioResponse['assets'] | undefined;
  /** A deposit or a withdrawal was recorded. */
  onMoved: () => void;
  /** An account was opened: the wallet has one more address. */
  onOpened: () => Promise<void>;
}>): JSX.Element {
  const [chosen, setChosen] = usePerpVenueChoice();
  const onArch = accounts.find((a) => a.venue.slug === 'arch');
  const known = chosen === 'arch' || accounts.some((a) => a.venue.slug === chosen);
  const shown = known ? chosen : (accounts[0]?.venue.slug ?? 'arch');
  const visited = useVisited(shown, VENUE_KEYS);
  const others = accounts.filter((a) => a !== onArch);
  const picker = (
    <VenuePicker
      venues={[
        ...accounts.map(({ venue: { slug, name }, account }) => ({
          slug,
          name,
          summary: perpSummary([{ venue: name, account }]),
        })),
        ...(onArch ? [] : [{ slug: 'arch' as const, name: PERP_VENUES.arch.name, summary: archSummary(arch) }]),
      ]}
      value={shown}
      money={money}
      onChange={setChosen}
    />
  );
  return (
    <>
      {others.map(({ venue, account }) => (
        <KeptSection key={venue.slug} shown={shown === venue.slug} visited={visited.has(venue.slug)}>
          <PerpSection
            tenantId={tenantId}
            venue={venue}
            wallet={wallet}
            status={status}
            account={account}
            live={live && shown === venue.slug}
            holdings={holdings}
            picker={picker}
            onMoved={onMoved}
          />
        </KeptSection>
      ))}
      <KeptSection shown={shown === 'arch'} visited={visited.has('arch')}>
        <ArchSection
          tenantId={tenantId}
          wallet={wallet}
          wallets={wallets}
          status={status}
          arch={arch}
          trading={onArch?.account}
          live={live && shown === 'arch'}
          holdings={holdings}
          picker={picker}
          onMoved={onMoved}
          onOpened={onOpened}
        />
      </KeptSection>
    </>
  );
}
