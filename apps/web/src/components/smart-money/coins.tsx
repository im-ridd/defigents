'use client';

import { useCallback, useState, type JSX } from 'react';
import { api } from '@/lib/api.ts';
import { betWords, byBets, coinItems, type CoinItem } from '@/lib/coins.ts';
import { formatAgo } from '@/lib/format.ts';
import { fundingOn } from '@/lib/market.ts';
import { useMoney } from '@/lib/money.tsx';
import { signed, tone } from '@/lib/pnl.ts';
import { fractionPercent } from '@/lib/smart-money.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { Cut } from '../cut-list.tsx';
import { ListTable, ListTableButton, type ColumnTitle } from '../list-table.tsx';
import { Crowd } from '../market/crowd.tsx';
import { Signals } from '../market/signals.tsx';
import { RefreshError } from '../refresh-error.tsx';
import { InfoButton } from '../sheet.tsx';
import { TokenLogo } from '../token-logo.tsx';
import { cn, Columns, Empty, Section } from '../ui.tsx';
import { CoinSheet } from './coin-sheet.tsx';
import { Change, SignalMark } from './figures.tsx';
import { SideBar } from './holders.tsx';

/** Coins shown before "Show more". */
const FIRST_COINS = 20;

/** Without room for every column, the net bet goes under the price and the funding waits in the panel. */
const COLUMNS =
  '@xl:grid-cols-[minmax(0,1fr)_minmax(0,14rem)_9rem] @2xl:grid-cols-[minmax(0,1fr)_minmax(0,14rem)_5.5rem_6.5rem_7rem]';
const WIDE = 'hidden @2xl:block';
const HEAD: readonly ColumnTitle[] = [
  { label: 'Coin' },
  { label: 'Best traders', align: 'left' },
  { label: 'Net bet', className: WIDE },
  { label: 'Funding a year', className: WIDE },
  { label: 'Price' },
];

/** The best traders' net bet, the figure the list is sorted on. */
function NetBet({ item }: Readonly<{ item: CoinItem }>): JSX.Element {
  const money = useMoney();
  const net = item.positioning?.top?.netUsd;
  if (net === undefined) return <span className="text-mute">—</span>;
  const value = money.convert(net);
  return <span className={tone(value)}>{signed(value, money, 'compact')}</span>;
}

/** Which side the best traders take, in words and as a bar. */
function Traders({ item }: Readonly<{ item: CoinItem }>): JSX.Element {
  const top = item.positioning?.top;
  const bet = betWords(top);
  if (!bet || !top) return <p className="text-xs text-mute">No best trader holds it</p>;
  return (
    <div className="space-y-1.5">
      <p className={cn('truncate text-xs', bet.side === 'long' ? 'text-gain' : 'text-loss')}>{bet.text}</p>
      <SideBar side={top} />
    </div>
  );
}

function CoinRow({ item, onOpen }: Readonly<{ item: CoinItem; onOpen: () => void }>): JSX.Element {
  const money = useMoney();
  const { market } = item;
  const funding = fundingOn(market, 'hyperliquid');
  return (
    <ListTableButton columns={COLUMNS} label={`${item.coin}: the market and the best traders`} onOpen={onOpen}>
      <div className="flex min-w-0 items-center gap-3">
        <TokenLogo url={item.logoUrl} symbol={item.coin} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 font-medium text-ink">
            <span className="truncate">{item.coin}</span>
            <SignalMark signals={item.signals} />
          </p>
          <div className="mt-1 @xl:hidden">
            <Traders item={item} />
          </div>
        </div>
      </div>
      <div className="hidden @xl:block">
        <Traders item={item} />
      </div>
      <div className={cn(WIDE, 'text-right tabular-nums')}>
        <NetBet item={item} />
      </div>
      <div className={cn(WIDE, 'text-right tabular-nums', funding === null ? 'text-mute' : 'text-ink')}>
        {funding === null ? '—' : fractionPercent(funding)}
      </div>
      <div className="w-30 text-right tabular-nums @xl:w-auto">
        {market ? (
          <p className="text-ink">{money.format(market.price, 'fine')}</p>
        ) : (
          <p className={cn(WIDE, 'text-mute')}>—</p>
        )}
        <p className="text-xs text-sub">
          <Change value={market?.change24h ?? null} />
          <span className="@2xl:hidden">
            {(market?.change24h ?? null) === null ? '' : ' · '}Net <NetBet item={item} />
          </span>
        </p>
      </div>
    </ListTableButton>
  );
}

/** What the list says, behind the "i" beside its title. */
function AboutCoins(): JSX.Element {
  return (
    <InfoButton title="Reading the list">
      <p>
        Which coins the best analysed traders on Hyperliquid bet on, and which way. The list holds the most traded perps
        and every other coin they hold. Tap a coin for the crowd on Binance and Bybit, funding and the signals on it.
      </p>
      <p>
        It shows how they are placed, it is no advice: in our first check, in December 2026, traders picked by recent
        results did worse than traders picked at random.
      </p>
      <p>
        &quot;80% short · 12 traders&quot;: of the money the 12 best traders holding the coin have on it, 80% is short.
        The bar says the same: <span className="text-gain">green long</span>,{' '}
        <span className="text-loss">red short</span>.
      </p>
      <p>
        The chip counts the signals firing on the coin: <span className="text-gain">▲ up</span>,{' '}
        <span className="text-loss">▼ down</span>, ◆ both ways.
      </p>
      <p>
        The biggest bets come first: where they have the most money on one side (net bet: long minus short). Funding is
        what longs pay shorts in a year on Hyperliquid; negative, shorts pay longs.
      </p>
    </InfoButton>
  );
}

/**
 * Coins (SM-2e, SM-2f): where the best traders bet, coin by coin: the most traded perps and the
 * coins they hold, each with their side in words, the biggest bets first; a row opens the coin's panel.
 * With them the signals firing now and the crowd's side.
 */
export function Coins({ tenantId }: Readonly<{ tenantId: string }>): JSX.Element {
  const loadMarket = useCallback(() => api.market(tenantId), [tenantId]);
  const market = useApiData(loadMarket, cacheKey('smart-market', tenantId));
  const loadPositioning = useCallback(() => api.positioning(tenantId), [tenantId]);
  const positioning = useApiData(loadPositioning, cacheKey('smart-positioning', tenantId));
  const [openAsset, setOpenAsset] = useState<string | null>(null);
  const close = useCallback(() => {
    setOpenAsset(null);
  }, []);

  const coins = market.data?.coins ?? [];
  const items = byBets(coinItems(coins, positioning.data?.coins ?? [], market.data?.signals ?? []));
  const loading = (!market.data && !market.error) || (!positioning.data && !positioning.error);
  const openCoin = (coin: string): void => {
    setOpenAsset(items.find((i) => i.coin === coin)?.asset ?? null);
  };
  const read = market.data && market.data.updatedAt !== null ? market.data : undefined;
  const updated = market.data?.updatedAt ?? positioning.data?.updatedAt;
  return (
    <div className="space-y-4">
      <RefreshError requests={[market, positioning]} />
      {read ? <Signals data={read} place="line" onCoin={openCoin} /> : null}
      <Columns
        side={
          read ? (
            <>
              <Signals data={read} place="side" onCoin={openCoin} />
              <Crowd coins={coins} onCoin={openCoin} />
            </>
          ) : null
        }
      >
        <Section
          title="Where the best traders bet"
          hint={updated ? `Hyperliquid, read ${formatAgo(updated)}` : undefined}
          actions={<AboutCoins />}
        >
          {loading ? <Empty>Loading…</Empty> : null}
          {market.data && positioning.data && items.length === 0 ? (
            <Empty>The market is read every hour: the coins show up after the first reading.</Empty>
          ) : null}
          {!loading && items.length > 0 ? (
            <Cut items={items} count={FIRST_COINS} what="coins">
              {(shown) => (
                <ListTable columns={COLUMNS} head={HEAD}>
                  {shown.map((item) => (
                    <CoinRow
                      key={item.asset}
                      item={item}
                      onOpen={() => {
                        setOpenAsset(item.asset);
                      }}
                    />
                  ))}
                </ListTable>
              )}
            </Cut>
          ) : null}
        </Section>
      </Columns>
      <CoinSheet item={items.find((i) => i.asset === openAsset) ?? null} tenantId={tenantId} onClose={close} />
    </div>
  );
}
