'use client';

import { useCallback, useState, type JSX } from 'react';
import { api } from '@/lib/api.ts';
import { betWords, coinItems, COIN_SORTS, sortCoins, type CoinItem, type CoinSort } from '@/lib/coins.ts';
import { formatAgo } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { signed, tone } from '@/lib/pnl.ts';
import { usePageState } from '@/lib/preferences.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { InfoButton } from '../sheet.tsx';
import { TokenLogo } from '../token-logo.tsx';
import { Alert, Card, cn, ShowMore, Toggle } from '../ui.tsx';
import { CoinSheet } from './coin-sheet.tsx';
import { Change, SignalMark } from './figures.tsx';
import { SideBar } from './holders.tsx';

/** Coins shown before "Show more". */
const FIRST_COINS = 20;

/** The figure the list is sorted on, under the price. */
function SortFigure({ item, sort }: Readonly<{ item: CoinItem; sort: CoinSort }>): JSX.Element | null {
  const money = useMoney();
  const { market, positioning } = item;
  switch (sort) {
    case 'traded':
      return market ? <>Vol {money.format(market.volume24hUsd, 'compact')}</> : null;
    case 'bets': {
      const net = positioning?.top?.netUsd;
      if (net === undefined) return null;
      const value = money.convert(net);
      return <span className={tone(value)}>Net {signed(value, money, 'compact')}</span>;
    }
    case 'funding':
      return market?.funding.hyperliquid ? (
        <>
          Funding <Change value={market.funding.hyperliquid} places={0} />
        </>
      ) : null;
    case 'signals':
      return item.signals.length > 0 ? (
        <>
          {item.signals.length} {item.signals.length === 1 ? 'signal' : 'signals'}
        </>
      ) : null;
  }
}

function CoinRow({
  item,
  sort,
  onOpen,
}: Readonly<{ item: CoinItem; sort: CoinSort; onOpen: () => void }>): JSX.Element {
  const money = useMoney();
  const top = item.positioning?.top;
  const bet = betWords(top);
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="grid w-full grid-cols-[auto_minmax(0,1fr)_8.5rem] items-center gap-x-3 py-3 text-left sm:grid-cols-[auto_minmax(0,1fr)_11rem]"
      >
        <TokenLogo url={item.logoUrl} symbol={item.coin} />
        <div className="min-w-0 space-y-1">
          <p className="flex items-center gap-2 text-sm font-medium text-zinc-100">
            <span className="truncate">{item.coin}</span>
            <SignalMark signals={item.signals} />
          </p>
          {bet && top ? (
            <>
              <p className={cn('text-xs', bet.side === 'long' ? 'text-emerald-300' : 'text-red-300')}>{bet.text}</p>
              <SideBar side={top} />
            </>
          ) : (
            <p className="text-xs text-zinc-500">No best trader holds it</p>
          )}
        </div>
        <div className="text-right tabular-nums">
          <p className="text-sm text-zinc-100">
            {item.market ? money.format(item.market.price, 'fine') : '—'}{' '}
            <Change value={item.market?.change24h ?? null} />
          </p>
          <p className="text-xs text-zinc-400">
            <SortFigure item={item} sort={sort} />
          </p>
        </div>
      </button>
    </li>
  );
}

/**
 * Coins (SM-2e, SM-2f): where the best traders bet, coin by coin: the most traded perps and the
 * coins they hold, each with their side in words, sorted on demand; a row opens the coin's panel.
 */
export function Coins({
  tenantId,
  canEdit,
  onFollowed,
}: Readonly<{ tenantId: string; canEdit: boolean; onFollowed: () => Promise<void> }>): JSX.Element {
  const loadMarket = useCallback(() => api.market(tenantId), [tenantId]);
  const market = useApiData(loadMarket, cacheKey('smart-market', tenantId));
  const loadPositioning = useCallback(() => api.positioning(tenantId), [tenantId]);
  const positioning = useApiData(loadPositioning, cacheKey('smart-positioning', tenantId));
  const [sort, setSort] = usePageState<CoinSort>('smart-coins-order', 'bets');
  const [openAsset, setOpenAsset] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const reloadPositioning = positioning.reload;
  const followed = useCallback(async () => {
    await Promise.all([reloadPositioning(), onFollowed()]);
  }, [reloadPositioning, onFollowed]);
  const close = useCallback(() => {
    setOpenAsset(null);
  }, []);

  const failure = market.error ?? positioning.error;
  if (failure !== undefined) return <Alert tone="error">{errorMessage(failure)}</Alert>;
  if (!market.data || !positioning.data) return <p className="text-sm text-zinc-500">Loading…</p>;
  const items = sortCoins(coinItems(market.data.coins, positioning.data.coins, market.data.signals), sort);
  const shown = all ? items : items.slice(0, FIRST_COINS);
  const updated = market.data.updatedAt ?? positioning.data.updatedAt;
  return (
    <Card
      title="Where the best traders bet"
      description={updated ? `On Hyperliquid · read ${formatAgo(updated)}` : 'On Hyperliquid'}
      actions={
        <InfoButton title="Reading the list">
          <p>
            Which coins the best analysed traders on Hyperliquid bet on, and which way. The list holds the most traded
            perps and every other coin they hold. Tap a coin to see who holds it (and follow them), the crowd on Binance
            and Bybit, funding and the signals on it.
          </p>
          <p>
            &quot;80% short · 12 traders&quot;: of the money the 12 best traders holding the coin have on it, 80% is
            short. The bar says the same: <span className="text-emerald-300">green long</span>,{' '}
            <span className="text-red-300">red short</span>.
          </p>
          <p>
            The chip counts the signals firing on the coin: <span className="text-emerald-300">▲ up</span>,{' '}
            <span className="text-red-300">▼ down</span>, ◆ both ways.
          </p>
          <p>
            Biggest bets: where they have the most money on one side (Net, long minus short). Most traded: by volume.
            Funding: how far it is from zero, where a crowded side pays the most. Signals: the most signals first.
          </p>
        </InfoButton>
      }
    >
      <Toggle
        label="Sort by"
        options={COIN_SORTS}
        value={sort}
        onChange={setSort}
        className="mb-2 w-fit max-w-full overflow-x-auto"
      />
      {items.length === 0 ? (
        <p className="py-3 text-sm text-zinc-400">
          The market is read every hour: the coins show up after the first reading.
        </p>
      ) : (
        <ul className="divide-y divide-zinc-800">
          {shown.map((item) => (
            <CoinRow
              key={item.asset}
              item={item}
              sort={sort}
              onOpen={() => {
                setOpenAsset(item.asset);
              }}
            />
          ))}
        </ul>
      )}
      <ShowMore
        hidden={items.length - shown.length}
        open={all}
        onToggle={() => {
          setAll(!all);
        }}
        what="coins"
      />
      <CoinSheet
        item={items.find((i) => i.asset === openAsset) ?? null}
        tenantId={tenantId}
        canEdit={canEdit}
        onFollowed={followed}
        onClose={close}
      />
    </Card>
  );
}
