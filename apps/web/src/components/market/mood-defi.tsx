import type { DefiTvlView, DexVolumeView, HacksView, MarketCapView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { formatDay } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { chainRows, Changes, Explain, MoneyRows, MonthLine } from './mood-parts.tsx';

/** The panels about the size of the market and DeFi as a whole. */

/** A hack has a day, not an hour: read at noon UTC so no time zone moves it. */
const hackDay = (at: string): string => formatDay(`${at.slice(0, 10)}T12:00:00Z`);

export function MarketCapDetail({ cap }: Readonly<{ cap: MarketCapView }>): JSX.Element {
  const money = useMoney();
  return (
    <>
      <p className="text-2xl font-semibold tabular-nums">{money.format(cap.valueUsd, 'compact')}</p>
      <Changes
        changes={[
          { over: '24 hours', value: cap.change24h },
          { over: '7 days', value: cap.change7d },
          { over: '30 days', value: cap.change30d },
        ]}
      />
      <MonthLine history={cap.history} />
      {cap.volume24hUsd === null ? null : (
        <p className="flex items-baseline justify-between gap-3 text-sm tabular-nums">
          <span className="text-sub">Traded in 24 hours</span>
          <span>{money.format(cap.volume24hUsd, 'compact')}</span>
        </p>
      )}
      <Explain>
        All the coins together at today&apos;s prices, stablecoins included, from CoinGecko. Read here every hour; the
        changes over a week and a month appear as the readings build up.
      </Explain>
    </>
  );
}

export function DefiTvlDetail({ tvl }: Readonly<{ tvl: DefiTvlView }>): JSX.Element {
  const money = useMoney();
  return (
    <>
      <p className="text-2xl font-semibold tabular-nums">{money.format(tvl.valueUsd, 'compact')}</p>
      <Changes
        changes={[
          { over: '7 days', value: tvl.change7d },
          { over: '30 days', value: tvl.change30d },
        ]}
      />
      <MonthLine history={tvl.history} />
      <MoneyRows rows={chainRows(tvl.chains)} />
      <Explain>
        Money deposited in DeFi protocols (TVL), from DefiLlama, by network. Most of it is in coins, so it also moves
        with their prices: a fall may be cheaper coins, not only money leaving.
      </Explain>
    </>
  );
}

export function DexVolumeDetail({ volume }: Readonly<{ volume: DexVolumeView }>): JSX.Element {
  const money = useMoney();
  return (
    <>
      <p className="text-2xl font-semibold tabular-nums">{money.format(volume.volume24hUsd, 'compact')}</p>
      <Changes changes={[{ over: 'a week, against the week before', value: volume.change7d }]} />
      <MoneyRows rows={volume.dexs.map((d) => ({ name: d.name, valueUsd: d.volume24hUsd, change7d: d.change7d }))} />
      <Explain>
        Traded in 24 hours on decentralized exchanges, from DefiLlama, and on the most used ones. Rising: more people
        trading on-chain. Perps and prediction markets are not counted.
      </Explain>
    </>
  );
}

export function HacksDetail({ hacks }: Readonly<{ hacks: HacksView }>): JSX.Element {
  const money = useMoney();
  return (
    <>
      <p className="text-2xl font-semibold tabular-nums">{money.format(hacks.lostUsd, 'compact')}</p>
      <p className="text-sm text-sub">
        {hacks.count} {hacks.count === 1 ? 'hack' : 'hacks'} in 30 days · {money.format(hacks.previousUsd, 'compact')}{' '}
        in the 30 days before
      </p>
      {hacks.largest.length > 0 ? (
        <>
          <p className="text-xs font-medium tracking-wide text-sub uppercase">Largest</p>
          <ul className="space-y-1.5">
            {hacks.largest.map((h) => (
              <li key={`${h.at}|${h.name}`} className="flex items-baseline justify-between gap-3 text-sm tabular-nums">
                <span className="min-w-0 truncate text-sub">
                  {h.name} <span className="text-xs text-mute">{hackDay(h.at)}</span>
                </span>
                <span className="shrink-0">{money.format(h.lostUsd, 'compact')}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <Explain>
        Stolen from protocols, exchanges and wallets, from DefiLlama. The amount of some hacks is not known yet, so the
        total may still grow.
      </Explain>
    </>
  );
}
