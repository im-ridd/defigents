'use client';

import type { DepositSwapCoinView, DepositSwapQuoteResponse, DepositSwapRouteView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { valueOf } from '@/components/agents/swap-parts.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { CoinBox, FlipButton, ReceivedAmount } from '@/components/swap/coin-box.tsx';
import { CoinPicker } from '@/components/swap/coin-picker.tsx';
import { useQuote } from '@/components/swap/use-quote.ts';
import { Alert, cn, Section, Toggle } from '@/components/ui.tsx';
import { fromBaseUnits, toBaseUnits } from '@/lib/agents-send.ts';
import { api } from '@/lib/api.ts';
import {
  bestRoute,
  canSwap,
  firstDraft,
  flipped,
  marketGap,
  missingLines,
  shareUsd,
  shortTime,
  withCoin,
  type SwapDraft,
  type SwapSide,
} from '@/lib/deposit-swap.ts';
import { formatAmount, formatPercent } from '@/lib/format.ts';
import { useMoney, type Money } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { swapProvider } from '@/lib/swap-comparison.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

const CELL = 'py-2 pr-3 align-top last:pr-0';

function RouteRow({
  route,
  best,
  sell,
  buy,
  sentUsd,
  money,
}: Readonly<{
  route: DepositSwapRouteView;
  best: boolean;
  sell: DepositSwapCoinView;
  buy: DepositSwapCoinView;
  sentUsd: string | null;
  money: Money;
}>): JSX.Element {
  const keptUsd = shareUsd(route.kept, sentUsd);
  return (
    <tr className="border-t border-line">
      <th scope="row" className={cn(CELL, 'text-left font-normal')}>
        <span className="block font-medium text-ink">{swapProvider(route.provider)}</span>
        {best ? <span className="block text-xs text-accent">Offered</span> : null}
        {route.opens ? null : <span className="block text-xs text-mute">Price only</span>}
      </th>
      <td className={cn(CELL, 'text-right tabular-nums')}>
        <span className="block">
          {formatAmount(fromBaseUnits(route.expectedBuy, buy.decimals))} {buy.symbol}
        </span>
        {route.comesBack === null ? null : (
          <span className="block text-xs text-mute">
            + {formatAmount(fromBaseUnits(route.comesBack, sell.decimals))} {sell.symbol} back
          </span>
        )}
        <span className="block text-xs text-mute">
          {[route.cost === null ? '' : marketGap(route.cost), route.seconds === null ? '' : shortTime(route.seconds)]
            .filter((part) => part !== '')
            .join(' · ')}
        </span>
      </td>
      <td className={cn(CELL, 'text-right tabular-nums', Number(route.kept) > 0 ? 'text-gain' : 'text-mute')}>
        <span className="block">{keptUsd === null ? '—' : money.format(keptUsd)}</span>
        <span className="block text-xs">{formatPercent(route.kept)}</span>
      </td>
    </tr>
  );
}

/** The quotes with or without what we keep: how much that is, is chosen on the operator's page. */
function FeeToggle({ withFee, onFee }: Readonly<{ withFee: boolean; onFee: (withFee: boolean) => void }>): JSX.Element {
  const { data: fee } = useApiData(api.depositSwapFee, cacheKey('deposit-swap-fee'));
  const options = [
    { value: 'none', label: 'No fee' },
    { value: 'ours', label: fee ? `With our ${formatPercent(String(fee.keepBps / 100))}` : 'With our fee' },
  ] as const;
  return (
    <Toggle
      label="Our fee"
      options={options}
      value={withFee ? 'ours' : 'none'}
      onChange={(chosen) => {
        onFee(chosen === 'ours');
      }}
      className="w-fit"
    />
  );
}

/** Every route with what it delivers and leaves us; those without a price say why. */
function RoutesTable({
  quote,
  sell,
  buy,
  sentUsd,
  money,
}: Readonly<{
  quote: DepositSwapQuoteResponse;
  sell: DepositSwapCoinView;
  buy: DepositSwapCoinView;
  sentUsd: string | null;
  money: Money;
}>): JSX.Element {
  const offered = bestRoute(quote.routes);
  return (
    <>
      {quote.routes.length === 0 ? null : (
        <table className="w-full text-left text-sm text-ink">
          <thead className="text-xs text-mute">
            <tr>
              <th scope="col" className={cn(CELL, 'font-medium')}>
                Route
              </th>
              <th scope="col" className={cn(CELL, 'text-right font-medium')}>
                User receives
              </th>
              <th scope="col" className={cn(CELL, 'text-right font-medium')}>
                We keep
              </th>
            </tr>
          </thead>
          <tbody>
            {quote.routes.map((route) => (
              <RouteRow
                key={route.provider}
                route={route}
                best={route === offered}
                sell={sell}
                buy={buy}
                sentUsd={sentUsd}
                money={money}
              />
            ))}
          </tbody>
        </table>
      )}
      {missingLines(quote.missing, swapProvider).map((line) => (
        <p key={line} className="text-xs text-mute">
          {line}
        </p>
      ))}
    </>
  );
}

function Compare({ coins }: Readonly<{ coins: readonly DepositSwapCoinView[] }>): JSX.Element | null {
  const money = useMoney();
  const [draft, setDraft] = useState<SwapDraft>(() => firstDraft(coins));
  const [picking, setPicking] = useState<SwapSide | null>(null);
  const [withFee, setWithFee] = useState(false);
  const [added, setAdded] = useState<readonly DepositSwapCoinView[]>([]);
  const all = [...coins, ...added];
  const sell = all.find(({ asset }) => asset === draft.sell);
  const buy = all.find(({ asset }) => asset === draft.buy);
  const amount = sell ? toBaseUnits(draft.typed, sell.decimals) : null;
  const { quote, error } = useQuote(amount === null ? null : { sell: draft.sell, buy: draft.buy, amount, withFee });
  if (!sell || !buy) return null;
  const best = quote && bestRoute(quote.routes);
  const sentUsd = amount && valueOf(fromBaseUnits(amount, sell.decimals), quote?.sellPriceUsd ?? null);
  const pick = (side: SwapSide, asset: string, among: readonly DepositSwapCoinView[]): void => {
    setDraft((now) => withCoin(now, side, asset, among));
    setPicking(null);
  };
  return (
    <div className="space-y-4">
      <div className="space-y-3 @2xl:grid @2xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] @2xl:items-center @2xl:space-y-0">
        <CoinBox
          label={
            <label htmlFor="deposit-swap-amount" className="font-medium text-ink">
              Sent
            </label>
          }
          caption={sentUsd ? `≈ ${money.format(sentUsd)}` : ''}
          coin={sell}
          pickLabel="Choose what is sent"
          onPick={() => {
            setPicking('sell');
          }}
        >
          <input
            id="deposit-swap-amount"
            inputMode="decimal"
            autoComplete="off"
            value={draft.typed}
            placeholder="0.0"
            onChange={(event) => {
              const typed = event.target.value;
              setDraft((now) => ({ ...now, typed }));
            }}
            className="min-w-0 flex-1 bg-transparent text-2xl font-semibold text-ink tabular-nums placeholder:text-mute focus:outline-none"
          />
        </CoinBox>
        <FlipButton
          blocked={canSwap(buy, sell) ? null : `Nobody swaps ${buy.symbol} back to ${sell.symbol} right now`}
          onFlip={() => {
            setDraft(flipped);
          }}
        />
        <CoinBox
          label={<span className="font-medium text-ink">Best route</span>}
          caption=""
          coin={buy}
          pickLabel="Choose what is received"
          onPick={() => {
            setPicking('buy');
          }}
        >
          <ReceivedAmount
            amount={best ? fromBaseUnits(best.expectedBuy, buy.decimals) : null}
            asking={amount !== null && quote === undefined && error === undefined}
          />
        </CoinBox>
      </div>
      <FeeToggle withFee={withFee} onFee={setWithFee} />
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      {quote === undefined ? null : <RoutesTable quote={quote} sell={sell} buy={buy} sentUsd={sentUsd} money={money} />}
      {picking === null ? null : (
        <CoinPicker
          side={picking}
          coins={all}
          chosen={draft[picking]}
          other={picking === 'sell' ? buy : sell}
          onPick={(asset) => {
            pick(picking, asset, all);
          }}
          onAdded={(coin) => {
            setAdded((now) => [...now, coin]);
            pick(picking, coin.asset, [...all, coin]);
          }}
          onClose={() => {
            setPicking(null);
          }}
        />
      )}
    </div>
  );
}

/** What each service gives for the same swap and leaves us, with or without our fee (ADR 0056, section 9). */
export function CompareRoutes(): JSX.Element {
  const coins = useApiData(api.depositSwapCoins, cacheKey('deposit-swap-coins'));
  return (
    <Section title="Compare the routes">
      <RefreshError requests={[coins]} className="mb-3" />
      {coins.data ? <Compare coins={coins.data.coins} /> : null}
    </Section>
  );
}
