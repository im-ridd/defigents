'use client';

import type { DepositSwapCoinView, DepositSwapView } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, useMemo, useState, type JSX } from 'react';
import { ReferralArrival } from '@/components/swap-referrals/arrival.tsx';
import { Alert, Page } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { firstDraft, type SwapDraft } from '@/lib/deposit-swap.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { DepositSheet, OpenedSwaps } from './opened-swaps.tsx';
import { SwapForm } from './swap-form.tsx';

/** While a swap is open, its line follows what the worker reads. */
const FOLLOW_MS = 10_000;

/** The form once the coins are known: it starts on the first two. */
function SwapBody({
  listed,
  onProviders,
}: Readonly<{
  listed: readonly DepositSwapCoinView[];
  onProviders: () => void;
}>): JSX.Element | null {
  const [draft, setDraft] = useState<SwapDraft>(() => firstDraft(listed));
  // Found by searching since the list was read.
  const [added, setAdded] = useState<readonly DepositSwapCoinView[]>([]);
  const coins = useMemo(() => {
    const known = new Set(added.map(({ asset }) => asset));
    return [...listed.filter(({ asset }) => !known.has(asset)), ...added];
  }, [listed, added]);
  const { tenant } = useSession();
  const tenantId = tenant?.id ?? '';
  const load = useCallback(() => api.depositSwaps(tenantId), [tenantId]);
  const opened = useApiData(load, cacheKey('deposit-swaps', tenantId));
  const { reload } = opened;
  const swaps = opened.data?.swaps ?? [];
  const [shown, setShown] = useState<DepositSwapView | null>(null);
  usePoll(reload, FOLLOW_MS, shown !== null || swaps.some(({ status }) => !status.over));
  const show = (swap: DepositSwapView): void => {
    setShown(swap);
    void reload();
  };
  const coinOf = (asset: string): DepositSwapCoinView | undefined => coins.find((c) => c.asset === asset);
  const sell = coinOf(draft.sell);
  const buy = coinOf(draft.buy);
  // As it was just opened, until the list has it with its news.
  const current = shown && (swaps.find(({ id }) => id === shown.id) ?? shown);
  const sent = coinOf(current?.sell ?? '');
  const bought = coinOf(current?.buy ?? '');
  if (!sell || !buy) return null;
  return (
    <div className="space-y-4">
      <SwapForm
        coins={coins}
        sell={sell}
        buy={buy}
        draft={draft}
        onDraft={setDraft}
        onOpened={show}
        onAdded={(coin) => {
          setAdded((now) => [...now, coin]);
        }}
        onProviders={onProviders}
      >
        <OpenedSwaps swaps={swaps} coins={coins} onShow={show} />
        {opened.error === undefined ? null : <Alert tone="error">{errorMessage(opened.error)}</Alert>}
      </SwapForm>
      {current && sent && bought ? (
        <DepositSheet
          swap={current}
          sell={sent}
          buy={bought}
          onClose={() => {
            setShown(null);
          }}
        />
      ) : null}
    </div>
  );
}

/** Coins in, other coins out at an address of the user's (ADR 0056). */
export function DepositSwapPage(): JSX.Element {
  const { data, error, reload } = useApiData(api.depositSwapCoins, cacheKey('deposit-swap-coins'));
  return (
    <div className="mx-auto max-w-lg lg:max-w-none">
      <Page
        title="Swap"
        width="wide"
        description="From one coin to another, even on different networks."
        actions={
          <Link href="/swap/referrals" className="py-1 text-sm text-accent hover:underline">
            Invite and earn
          </Link>
        }
      >
        <ReferralArrival />
        {data ? <SwapBody listed={data.coins} onProviders={() => void reload()} /> : null}
        {!data && error !== undefined ? <Alert tone="error">{errorMessage(error)}</Alert> : null}
        {!data && error === undefined ? <p className="text-sm text-zinc-500">Loading…</p> : null}
      </Page>
    </div>
  );
}
