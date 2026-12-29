'use client';

import type { ComparedSwap, OperatorSwapComparisonResponse, SwapWayView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Card, cn, Page, Toggle } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatDateTime, formatPercent } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import {
  bestWays,
  shareOf,
  swapName,
  swapNames,
  swapProvider,
  swapSizes,
  swapTrial,
  throughUs,
  WAY_NOTES,
} from '@/lib/swap-comparison.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { Select } from './select.tsx';
import { TrialPage } from './trial-parts.tsx';

/** There is a new round every hour at most. */
const POLL_MS = 300_000;
/** The size shown first, when it was collected. */
const USUAL_USD = 1000;

const CELL = 'py-2 pr-3 align-top last:pr-0';
const FIGURE = 'text-right tabular-nums';

function Head({ names }: Readonly<{ names: readonly string[] }>): JSX.Element {
  return (
    <thead className="text-xs text-zinc-500">
      <tr>
        {names.map((name, i) => (
          <th key={name} scope="col" className={cn(CELL, 'font-medium', i > 0 && 'text-right')}>
            {name}
          </th>
        ))}
      </tr>
    </thead>
  );
}

/** Dollars, with the percentage under them. */
function Share({ percent, usd }: Readonly<{ percent: string | null; usd: number }>): JSX.Element {
  if (percent === null) return <span className="text-zinc-500">—</span>;
  return (
    <>
      <span className="block">{shareOf(percent, usd)}</span>
      <span className="block text-xs text-zinc-500">{formatPercent(percent)}</span>
    </>
  );
}

function WayRow({ way, usd }: Readonly<{ way: SwapWayView; usd: number }>): JSX.Element {
  return (
    <tr className="border-t border-zinc-800">
      <th scope="row" className={cn(CELL, 'text-left font-normal')}>
        <span className="block font-medium text-zinc-100">{swapProvider(way.provider)}</span>
        <span className={cn('block text-xs', throughUs(way) ? 'text-amber-300' : 'text-zinc-500')}>
          {WAY_NOTES[way.kind]}
        </span>
      </th>
      <td className={cn(CELL, FIGURE)}>
        <Share percent={way.typicalCost} usd={usd} />
      </td>
      <td className={cn(CELL, FIGURE)}>
        <Share percent={way.latestCost} usd={usd} />
      </td>
      <td className={cn(CELL, FIGURE, Number(way.kept) > 0 ? 'text-emerald-300' : 'text-zinc-500')}>
        <Share percent={way.kept} usd={usd} />
      </td>
    </tr>
  );
}

/** Every way to do one swap, the cheapest for the user first. */
function Ways({ swap }: Readonly<{ swap: ComparedSwap }>): JSX.Element {
  const { ways, missing, usd } = swap;
  return (
    <div className="space-y-3">
      {ways.length === 0 ? (
        <p className="text-sm text-zinc-500">Nobody quoted this swap.</p>
      ) : (
        <table className="w-full text-left text-sm text-zinc-200">
          <Head names={['Way', 'User pays', 'Last round', 'We keep']} />
          <tbody>
            {ways.map((way) => (
              <WayRow key={`${way.provider} ${way.kind}`} way={way} usd={usd} />
            ))}
          </tbody>
        </table>
      )}
      {missing.length === 0 ? null : (
        <p className="text-xs text-zinc-500">Not possible with: {missing.map(swapProvider).join(', ')}.</p>
      )}
    </div>
  );
}

function Best({ way, usd }: Readonly<{ way: SwapWayView | undefined; usd: number }>): JSX.Element {
  if (way === undefined) return <span className="text-zinc-500">—</span>;
  return (
    <>
      <span className="block text-xs text-zinc-500">{swapProvider(way.provider)}</span>
      <span className="block">{shareOf(way.typicalCost, usd)}</span>
      <span className="block text-xs whitespace-nowrap text-emerald-300">{shareOf(way.kept, usd)} for us</span>
    </>
  );
}

/** Every swap at one size: the best service against the best way through our wallets. */
function AllSwaps({
  swaps,
  shown,
  onPick,
}: Readonly<{ swaps: readonly ComparedSwap[]; shown: string; onPick: (name: string) => void }>): JSX.Element {
  return (
    <table className="w-full text-left text-sm text-zinc-200">
      <Head names={['Swap', 'Best service', 'Our wallets']} />
      <tbody>
        {swaps.map((swap) => {
          const name = swapName(swap);
          const { outside, ours } = bestWays(swap);
          return (
            <tr key={name} className="border-t border-zinc-800">
              <th scope="row" className={cn(CELL, 'text-left font-normal')}>
                <button
                  type="button"
                  aria-pressed={name === shown}
                  onClick={() => {
                    onPick(name);
                  }}
                  className={cn('text-left hover:underline', name === shown ? 'text-emerald-300' : 'text-zinc-100')}
                >
                  {name}
                </button>
              </th>
              <td className={cn(CELL, FIGURE)}>
                <Best way={outside} usd={swap.usd} />
              </td>
              <td className={cn(CELL, FIGURE)}>
                <Best way={ours} usd={swap.usd} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Comparison({ data }: Readonly<{ data: OperatorSwapComparisonResponse }>): JSX.Element {
  const { swaps, last } = data;
  const names = swapNames(swaps);
  const sizes = swapSizes(swaps);
  const [picked, setPicked] = useState<string>();
  const [size, setSize] = useState(String(USUAL_USD));
  const usd = sizes.find((s) => String(s) === size) ?? sizes[0];
  const ofSize = swaps.filter((s) => s.usd === usd);
  const shown = picked ?? names[0] ?? '';
  const swap = ofSize.find((s) => swapName(s) === shown);
  return (
    <>
      <Card title="Every way, side by side" description={`Last quotes: ${formatDateTime(last)}`}>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0 grow sm:max-w-sm">
            <Select
              label="Swap"
              value={shown}
              options={names.map((name) => ({ value: name, label: name }))}
              onChange={setPicked}
            />
          </div>
          <Toggle
            label="Amount"
            options={sizes.map((s) => ({ value: String(s), label: `$${s.toLocaleString('en-US')}` }))}
            value={String(usd)}
            onChange={setSize}
          />
        </div>
        {swap === undefined ? (
          <p className="text-sm text-zinc-500">Not collected at this amount.</p>
        ) : (
          <Ways swap={swap} />
        )}
        <p className="mt-3 text-xs text-zinc-500">
          “User pays” is everything lost against the market price, our fee included, in the median round of the last
          seven days. What the user’s own wallet pays to send the deposit is not counted: it is the same for every way.
        </p>
      </Card>
      <Card
        title={`All swaps, $${(usd ?? 0).toLocaleString('en-US')} each`}
        description="What the user pays, and what stays with us. Press a swap to see all its ways."
      >
        <AllSwaps swaps={ofSize} shown={shown} onPick={setPicked} />
        <p className="mt-3 text-xs text-zinc-500">
          Through our wallets one transfer more is counted, at the network fees of Dec 26, 2026. A route we would sign
          ourselves already counts every transaction of ours. NEAR Intents is never paid from our wallets because its
          terms forbid a wallet in between that hides the sender; Relay and Chainflip because they already leave us the
          whole fee.
        </p>
      </Card>
    </>
  );
}

/** What each way to do a swap with a deposit address costs the user and leaves us (ADR 0056). */
export function SwapComparisonPage(): JSX.Element {
  const { data, error, reload } = useApiData(api.swapComparison, cacheKey('swap-comparison'));
  usePoll(reload, POLL_MS, true);
  const failure = error === undefined ? null : errorMessage(error);
  if (data?.first === null) {
    return (
      <Page title="Swap with a deposit address">
        <Alert tone="info">No quotes yet: the first ones come within an hour.</Alert>
      </Page>
    );
  }
  return (
    <TrialPage trial={data === undefined ? undefined : swapTrial(data)} failure={failure}>
      {data === undefined ? null : <Comparison data={data} />}
    </TrialPage>
  );
}
