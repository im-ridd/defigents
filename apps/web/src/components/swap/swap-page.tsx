'use client';

import type { DepositSwapCoinView, DepositSwapView } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, useMemo, useState, type JSX } from 'react';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Alert, Empty, Page } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { firstDraft, type SwapDraft } from '@/lib/deposit-swap.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { SwapSheet, OpenedSwaps } from './opened-swaps.tsx';
import { SwapForm } from './swap-form.tsx';

const NO_SWAPS: readonly DepositSwapView[] = [];

/** While a swap is open, its line follows what the worker reads; sooner while its panel is looked at. */
const FOLLOW_MS = 10_000;
const WATCH_MS = 4_000;

/** The form once the coins are known: it starts on the first two. */
function SwapBody({ listed }: Readonly<{ listed: readonly DepositSwapCoinView[] }>): JSX.Element | null {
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
  const swaps = opened.data?.swaps ?? NO_SWAPS;
  const [shown, setShown] = useState<DepositSwapView | null>(null);
  const show = (swap: DepositSwapView): void => {
    setShown(swap);
    void reload();
  };
  const coinOf = (asset: string): DepositSwapCoinView | undefined => coins.find((c) => c.asset === asset);
  const sell = coinOf(draft.sell);
  const buy = coinOf(draft.buy);
  // As it was just opened, until the list has it with its news.
  const current = shown && (swaps.find(({ id }) => id === shown.id) ?? shown);
  const watched = current !== null && !current.status.over;
  usePoll(reload, watched ? WATCH_MS : FOLLOW_MS, watched || swaps.some(({ status }) => !status.over));
  const sent = coinOf(current?.sell ?? '');
  const bought = coinOf(current?.buy ?? '');
  if (!sell || !buy) return null;
  return (
    <>
      <SwapForm
        coins={coins}
        sell={sell}
        buy={buy}
        draft={draft}
        swaps={swaps}
        onDraft={setDraft}
        onOpened={show}
        onAdded={(coin) => {
          setAdded((now) => [...now, coin]);
        }}
      >
        <RefreshError requests={[opened]} />
        <OpenedSwaps swaps={swaps} coins={coins} onShow={show} />
      </SwapForm>
      {current && sent && bought ? (
        <SwapSheet
          swap={current}
          sell={sent}
          buy={bought}
          onClose={() => {
            setShown(null);
          }}
        />
      ) : null}
    </>
  );
}

/** Coins in, other coins out at an address of the user's (ADR 0056). */
export function DepositSwapPage(): JSX.Element {
  const { me } = useSession();
  const { data, error } = useApiData(api.depositSwapCoins, cacheKey('deposit-swap-coins'));
  return (
    <Page
      title="Swap"
      width="full"
      actions={
        <nav aria-label="More of Swap" className="flex items-center gap-5 py-1 text-sm font-medium text-accent">
          {me.operator ? (
            <Link href="/swap/operator" className="hover:text-ink">
              Operator
            </Link>
          ) : null}
          <Link href="/swap/referrals" className="hover:text-ink">
            Invite and earn
          </Link>
        </nav>
      }
    >
      {data ? <SwapBody listed={data.coins} /> : null}
      {!data && error !== undefined ? <Alert tone="error">{errorMessage(error)}</Alert> : null}
      {!data && error === undefined ? <Empty>Loading…</Empty> : null}
    </Page>
  );
}
