'use client';

import { useCallback, type JSX, type ReactNode } from 'react';
import { api } from '@/lib/api.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { RefreshError, type Refreshable } from '../refresh-error.tsx';
import { Columns, Empty } from '../ui.tsx';
import { Mood, MoodWaiting } from './mood.tsx';

/**
 * The first tab of Market: its mood, then the news where there are any.
 */
export function Today({
  tenantId,
  front,
  latest,
  requests = [],
}: Readonly<{
  tenantId: string;
  /** The main stories, under the mood. */
  front?: ReactNode;
  /** The other stories. */
  latest?: ReactNode;
  /** What the news were read with: one line says all that could not be. */
  requests?: readonly Refreshable[];
}>): JSX.Element {
  const load = useCallback(() => api.market(tenantId), [tenantId]);
  const market = useApiData(load, cacheKey('smart-market', tenantId));
  const { data } = market;
  const read = data !== undefined && data.updatedAt !== null;
  return (
    <Columns side={null} last={latest}>
      <div data-framed className="space-y-6">
        <RefreshError requests={[market, ...requests]} />
        {read ? <Mood data={data} /> : null}
        {data === undefined && market.error === undefined ? <MoodWaiting /> : null}
        {data?.updatedAt === null ? (
          <Empty>The market is read every hour: it shows up after the first reading.</Empty>
        ) : null}
        {front}
      </div>
    </Columns>
  );
}
