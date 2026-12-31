'use client';

import type { MarketResponse } from '@defigents/api-contract';
import { useCallback, useState, type JSX, type ReactNode } from 'react';
import { api } from '@/lib/api.ts';
import { coinItems } from '@/lib/coins.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { RefreshError, type Refreshable } from '../refresh-error.tsx';
import { CoinSheet } from '../smart-money/coin-sheet.tsx';
import { Columns, Empty } from '../ui.tsx';
import { Mood } from './mood.tsx';
import { Signals } from './signals.tsx';

/** The signals firing now; a coin opens its panel, with what the traders hold on it. */
function SignalsWithCoin({
  data,
  tenantId,
  canEdit,
  onFollowed,
}: Readonly<{
  data: MarketResponse;
  tenantId: string;
  canEdit: boolean;
  onFollowed: () => Promise<void>;
}>): JSX.Element {
  const loadPositioning = useCallback(() => api.positioning(tenantId), [tenantId]);
  const positioning = useApiData(loadPositioning, cacheKey('smart-positioning', tenantId));
  const [openCoin, setOpenCoin] = useState<string>();
  const reloadPositioning = positioning.reload;
  const followed = useCallback(async () => {
    await Promise.all([reloadPositioning(), onFollowed()]);
  }, [reloadPositioning, onFollowed]);
  const close = useCallback(() => {
    setOpenCoin(undefined);
  }, []);
  const item = coinItems(data.coins, positioning.data?.coins ?? [], data.signals).find((i) => i.coin === openCoin);
  return (
    <>
      <Signals data={data} onCoin={setOpenCoin} />
      <CoinSheet item={item ?? null} tenantId={tenantId} canEdit={canEdit} onFollowed={followed} onClose={close} />
    </>
  );
}

/**
 * The first tab of Market: its mood, then the news where there are any, with the signals beside
 * them. Without news the mood shows every figure it has.
 */
export function Today({
  tenantId,
  canEdit,
  onFollowed,
  front,
  latest,
  requests = [],
}: Readonly<{
  tenantId: string;
  canEdit: boolean;
  onFollowed: () => Promise<void>;
  /** The main stories, under the mood. */
  front?: ReactNode;
  /** The other stories: on phones after the signals. */
  latest?: ReactNode;
  /** What the news were read with: one line says all that could not be. */
  requests?: readonly Refreshable[];
}>): JSX.Element {
  const load = useCallback(() => api.market(tenantId), [tenantId]);
  const market = useApiData(load, cacheKey('smart-market', tenantId));
  const { data } = market;
  const read = data !== undefined && data.updatedAt !== null;
  return (
    <Columns
      side={read ? <SignalsWithCoin data={data} tenantId={tenantId} canEdit={canEdit} onFollowed={onFollowed} /> : null}
      last={latest}
    >
      <div data-framed className="space-y-6">
        <RefreshError requests={[market, ...requests]} />
        {read ? <Mood data={data} all={front === undefined} /> : null}
        {data === undefined && market.error === undefined ? <Empty>Loading…</Empty> : null}
        {data?.updatedAt === null ? (
          <Empty>The market is read every hour: it shows up after the first reading.</Empty>
        ) : null}
        {front}
      </div>
    </Columns>
  );
}
