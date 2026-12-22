'use client';

import type { BotDetailResponse, BotView } from '@defigents/api-contract';
import { useCallback, useMemo, type JSX } from 'react';
import { CandleChart } from '@/components/candle-chart.tsx';
import { api } from '@/lib/api.ts';
import { botLevels, tradeMarks } from '@/lib/bots.ts';
import { formatPrice } from '@/lib/format.ts';
import { withLiveClose } from '@/lib/price-chart.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';

const POLL_MS = 60_000;

/** The candles the bot decides on, with the prices it waits for or its position, and its trades. */
export function BotChart({
  tenantId,
  bot,
  trades,
}: Readonly<{ tenantId: string; bot: BotView; trades: BotDetailResponse['trades'] }>): JSX.Element {
  const fetcher = useCallback(() => api.botChart(tenantId, bot.id), [tenantId, bot.id]);
  const { data, error, reload } = useApiData(fetcher, cacheKey('bot-chart', tenantId, bot.id));
  usePoll(reload, POLL_MS, true);
  const candles = useMemo(() => [...withLiveClose(data?.candles ?? [], bot.price)], [data, bot.price]);
  if (data === undefined && error !== undefined) {
    return <p className="py-12 text-center text-sm text-zinc-500">No chart right now.</p>;
  }
  return (
    <CandleChart
      candles={candles}
      busy={data === undefined}
      format={(value) => formatPrice(String(value))}
      levels={botLevels(bot)}
      marks={tradeMarks(candles, trades, bot.position)}
    />
  );
}
