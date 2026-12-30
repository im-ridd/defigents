'use client';

import { type JSX } from 'react';
import { TokenLogo } from '@/components/token-logo.tsx';
import { cn } from '@/components/ui.tsx';
import { toBaseUnits, type SendableAsset } from '@/lib/agents-send.ts';
import type { SwapAsset } from '@/lib/agents-swap.ts';
import { multiplyDecimals } from '@/lib/agents-view.ts';
import { formatAmount } from '@/lib/format.ts';
import type { Money } from '@/lib/money.tsx';
import { ChainDot } from './look.tsx';

/** The parts of the swap sheet shared by a swap done now and a synthetic order (Agents 3-8c, 3-9). */

/** The dollar value of an exact amount, or null without a price. */
export function valueOf(amount: string | null, priceUsd: string | null): string | null {
  return amount === null || priceUsd === null ? null : multiplyDecimals(amount, priceUsd);
}

/** A row of the token lists: logo with its network, symbol, what is held and its value. */
export interface TokenRow {
  asset: string;
  symbol: string;
  logoUrl: string | null;
  chain: string;
  chainName: string;
  held: string | null;
  valueUsd: string | null;
}

export function TokenList({
  title,
  rows,
  chosen,
  money,
  onPick,
  onBack,
}: Readonly<{
  title: string;
  rows: readonly TokenRow[];
  chosen: string;
  money: Money;
  onPick: (asset: string) => void;
  onBack: () => void;
}>): JSX.Element {
  return (
    <div className="space-y-3">
      <button type="button" onClick={onBack} className="text-sm text-sub hover:text-ink">
        ← {title}
      </button>
      <ul className="max-h-[60vh] space-y-1.5 overflow-y-auto pr-1">
        {rows.map((row) => (
          <li key={row.asset}>
            <button
              type="button"
              aria-pressed={row.asset === chosen}
              onClick={() => {
                onPick(row.asset);
              }}
              className={cn(
                'flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition',
                row.asset === chosen ? 'border-accent/60 bg-accent/10' : 'border-line bg-raised hover:border-edge',
              )}
            >
              <TokenMark row={row} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-ink">{row.symbol}</span>
                <span className="block truncate text-xs text-sub">{row.chainName}</span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block text-sm text-ink tabular-nums">
                  {row.held === null ? '' : formatAmount(row.held)}
                </span>
                <span className="block text-xs text-sub tabular-nums">
                  {row.valueUsd === null ? '' : money.format(row.valueUsd)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The logo of a token with its network on the corner. */
export function TokenMark({
  row,
}: Readonly<{ row: Pick<TokenRow, 'logoUrl' | 'symbol' | 'chain' | 'chainName'> }>): JSX.Element {
  return (
    <span className="relative shrink-0">
      <TokenLogo url={row.logoUrl} symbol={row.symbol} />
      <span className="absolute -right-1 -bottom-1">
        <ChainDot chainId={row.chain} name={row.chainName} />
      </span>
    </span>
  );
}

/** The token of a box: a button that opens its list. */
export function TokenButton({
  row,
  label,
  onClick,
}: Readonly<{ row: TokenRow | undefined; label: string; onClick: () => void }>): JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="flex shrink-0 items-center gap-2 rounded-full border border-line bg-raised py-1 pr-3 pl-1 text-sm font-medium text-ink hover:border-edge"
    >
      {row ? <TokenMark row={row} /> : null}
      <span>{row?.symbol ?? 'Choose'}</span>
      <span aria-hidden className="text-sub">
        ▾
      </span>
    </button>
  );
}

export const BOX = 'rounded-xl border border-line bg-raised p-3';

export function PayBox({
  sell,
  typed,
  money,
  onTyped,
  onPick,
}: Readonly<{
  sell: SendableAsset | undefined;
  typed: string;
  money: Money;
  onTyped: (typed: string) => void;
  onPick: () => void;
}>): JSX.Element {
  const amount = sell && toBaseUnits(typed, sell.decimals) !== null ? typed.trim().replace(',', '.') : null;
  const value = valueOf(amount, sell?.priceUsd ?? null);
  const native = sell?.asset.includes('/slip44:') === true;
  return (
    <div className={BOX}>
      <div className="flex items-center justify-between text-sm">
        <label htmlFor="swap-amount" className="font-medium text-ink">
          You pay
        </label>
        <span className="flex items-center gap-2 text-xs text-sub tabular-nums">
          {sell ? `${formatAmount(sell.amount)} held` : ''}
          {sell && !native ? (
            <button
              type="button"
              onClick={() => {
                onTyped(sell.amount);
              }}
              className="rounded-full bg-strong px-2 py-0.5 font-semibold text-ink hover:bg-edge"
            >
              Max
            </button>
          ) : null}
        </span>
      </div>
      <div className="mt-1 flex items-center gap-2">
        <input
          id="swap-amount"
          inputMode="decimal"
          autoComplete="off"
          value={typed}
          placeholder="0.0"
          onChange={(event) => {
            onTyped(event.target.value);
          }}
          className="min-w-0 flex-1 bg-transparent text-2xl font-semibold text-ink tabular-nums placeholder:text-mute focus:outline-none"
        />
        <TokenButton row={sell && { ...sell, held: sell.amount }} label="Choose what to sell" onClick={onPick} />
      </div>
      <p className="mt-1 min-h-4 text-xs text-sub tabular-nums">
        {[value === null ? '' : `≈ ${money.format(value)}`, native ? 'Keep some for the network fee' : '']
          .filter((part) => part !== '')
          .join(' · ')}
      </p>
    </div>
  );
}

export function ReceiveBox({
  buy,
  chainName,
  chain,
  amount,
  caption,
  money,
  onPick,
}: Readonly<{
  buy: SwapAsset | undefined;
  chain: string;
  chainName: string;
  /** What it receives, as a decimal; null while unknown. */
  amount: string | null;
  /** Where the amount comes from ("At your price"), before its value. */
  caption?: string;
  money: Money;
  onPick: () => void;
}>): JSX.Element {
  const value = valueOf(amount, buy?.priceUsd ?? null);
  return (
    <div className={BOX}>
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium text-ink">You receive</span>
        <span className="text-xs text-sub tabular-nums">{buy?.held ? `${formatAmount(buy.held)} held` : ''}</span>
      </div>
      <div className="mt-1 flex items-center gap-2">
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-2xl font-semibold tabular-nums',
            amount === null ? 'text-mute' : 'text-ink',
          )}
        >
          {amount === null ? '0.0' : formatAmount(amount)}
        </span>
        <TokenButton
          row={buy && { ...buy, chain, chainName, valueUsd: null }}
          label="Choose what to buy"
          onClick={onPick}
        />
      </div>
      <p className="mt-1 min-h-4 text-xs text-sub tabular-nums">
        {[amount === null ? '' : (caption ?? ''), value === null ? '' : `≈ ${money.format(value)}`]
          .filter((part) => part !== '')
          .join(' · ')}
      </p>
    </div>
  );
}

/** A row of chips to pick one number: slippage, days. */
export function Chips({
  label,
  choices,
  value,
  format,
  onChange,
}: Readonly<{
  label: string;
  choices: readonly number[];
  value: number;
  format: (choice: number) => string;
  onChange: (choice: number) => void;
}>): JSX.Element {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="text-sub">{label}</span>
      <div className="flex gap-1.5" role="group" aria-label={label}>
        {choices.map((choice) => (
          <button
            key={choice}
            type="button"
            aria-pressed={choice === value}
            onClick={() => {
              onChange(choice);
            }}
            className={cn(
              'rounded-full px-3 py-1 text-xs font-semibold tabular-nums transition',
              choice === value ? 'bg-ink text-page' : 'bg-strong text-ink hover:bg-edge',
            )}
          >
            {format(choice)}
          </button>
        ))}
      </div>
    </div>
  );
}
