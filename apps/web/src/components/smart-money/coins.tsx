'use client';

import { useCallback, useState, type JSX } from 'react';
import { api } from '@/lib/api.ts';
import { betWords, byBets, coinItems, type CoinItem } from '@/lib/coins.ts';
import { formatAgo } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { signed, tone } from '@/lib/pnl.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { Crowd } from '../market/crowd.tsx';
import { InfoButton } from '../sheet.tsx';
import { TokenLogo } from '../token-logo.tsx';
import { Alert, Card, cn, Columns, ShowMore } from '../ui.tsx';
import { CoinSheet } from './coin-sheet.tsx';
import { Change, SignalMark } from './figures.tsx';
import { SideBar } from './holders.tsx';

/** Coins shown before "Show more". */
const FIRST_COINS = 20;

/** The best traders' net bet, the figure the list is sorted on, under the price. */
function NetBet({ item }: Readonly<{ item: CoinItem }>): JSX.Element | null {
  const money = useMoney();
  const net = item.positioning?.top?.netUsd;
  if (net === undefined) return null;
  const value = money.convert(net);
  return <span className={tone(value)}>Net {signed(value, money, 'compact')}</span>;
}

function CoinRow({ item, onOpen }: Readonly<{ item: CoinItem; onOpen: () => void }>): JSX.Element {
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
          <p className="flex items-center gap-2 text-sm font-medium text-ink">
            <span className="truncate">{item.coin}</span>
            <SignalMark signals={item.signals} />
          </p>
          {bet && top ? (
            <>
              <p className={cn('text-xs', bet.side === 'long' ? 'text-gain' : 'text-loss')}>{bet.text}</p>
              <SideBar side={top} />
            </>
          ) : (
            <p className="text-xs text-mute">No best trader holds it</p>
          )}
        </div>
        <div className="text-right tabular-nums">
          <p className="text-sm text-ink">
            {item.market ? money.format(item.market.price, 'fine') : '—'}{' '}
            <Change value={item.market?.change24h ?? null} />
          </p>
          <p className="text-xs text-sub">
            <NetBet item={item} />
          </p>
        </div>
      </button>
    </li>
  );
}

/**
 * Coins (SM-2e, SM-2f): where the best traders bet, coin by coin: the most traded perps and the
 * coins they hold, each with their side in words, the biggest bets first; a row opens the coin's panel.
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
  if (!market.data || !positioning.data) return <p className="text-sm text-mute">Loading…</p>;
  const items = byBets(coinItems(market.data.coins, positioning.data.coins, market.data.signals));
  const shown = all ? items : items.slice(0, FIRST_COINS);
  const openCoin = (coin: string): void => {
    setOpenAsset(items.find((i) => i.coin === coin)?.asset ?? null);
  };
  const updated = market.data.updatedAt ?? positioning.data.updatedAt;
  return (
    <Columns side={<Crowd coins={market.data.coins} onCoin={openCoin} />}>
      <Card
        title="Where the best traders bet"
        description={updated ? `On Hyperliquid · read ${formatAgo(updated)}` : 'On Hyperliquid'}
        actions={
          <InfoButton title="Reading the list">
            <p>
              Which coins the best analysed traders on Hyperliquid bet on, and which way. The list holds the most traded
              perps and every other coin they hold. Tap a coin to see who holds it (and follow them), the crowd on
              Binance and Bybit, funding and the signals on it.
            </p>
            <p>
              &quot;80% short · 12 traders&quot;: of the money the 12 best traders holding the coin have on it, 80% is
              short. The bar says the same: <span className="text-gain">green long</span>,{' '}
              <span className="text-loss">red short</span>.
            </p>
            <p>
              The chip counts the signals firing on the coin: <span className="text-gain">▲ up</span>,{' '}
              <span className="text-loss">▼ down</span>, ◆ both ways.
            </p>
            <p>
              The biggest bets come first: where they have the most money on one side (Net, long minus short, under the
              price).
            </p>
          </InfoButton>
        }
      >
        {items.length === 0 ? (
          <p className="py-3 text-sm text-sub">
            The market is read every hour: the coins show up after the first reading.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {shown.map((item) => (
              <CoinRow
                key={item.asset}
                item={item}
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
    </Columns>
  );
}
