import type { DepositSwapQuoteBody, DepositSwapQuoteResponse } from '@defigents/api-contract';
import { useCallback, useMemo } from 'react';
import { api } from '@/lib/api.ts';
import { cacheKey, useApiDataList } from '@/lib/use-api-data.ts';
import { useDebounced } from '@/lib/use-debounced.ts';
import { usePoll } from '@/lib/use-poll.ts';

/** How long the amount must stay unchanged before it is quoted. */
const PAUSE_MS = 600;
/** The quotes hold for a minute. */
const POLL_MS = 60_000;

export interface Quoted {
  /** The quote of what is typed now; undefined while it is asked. */
  readonly quote: DepositSwapQuoteResponse | undefined;
  readonly error: unknown;
  readonly askAgain: () => void;
}

/** The quotes of a swap, asked once it stops changing and again every minute while the page is in view. */
export function useQuote(body: DepositSwapQuoteBody | null): Quoted {
  const asked = body === null ? '' : JSON.stringify(body);
  const settled = useDebounced(asked, PAUSE_MS);
  const requests = useMemo(
    () =>
      settled === ''
        ? []
        : [
            {
              key: cacheKey('deposit-swap-quote', settled),
              fetcher: () => api.depositSwapQuote(JSON.parse(settled) as DepositSwapQuoteBody),
            },
          ],
    [settled],
  );
  const { answers, reload } = useApiDataList(requests);
  const tick = useCallback(() => reload(), [reload]);
  usePoll(tick, POLL_MS, settled !== '');
  const askAgain = useCallback(() => {
    void reload();
  }, [reload]);
  const answer = settled === asked ? answers[0] : undefined;
  // A price that could not be read again is not shown as if it still held.
  return { quote: answer?.error === undefined ? answer?.data : undefined, error: answer?.error, askAgain };
}
