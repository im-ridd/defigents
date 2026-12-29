import type { FoundSwapTokenView, SwapTokenSearchBody, SwapTokenSearchResponse } from '@defigents/api-contract';
import { useMemo } from 'react';
import { api } from '@/lib/api.ts';
import { tokensLike } from '@/lib/deposit-swap.ts';
import { cacheKey, useApiDataList, type ApiRequest } from '@/lib/use-api-data.ts';
import { useDebounced } from '@/lib/use-debounced.ts';

/** How long the text must stay unchanged before it is searched. */
const PAUSE_MS = 500;
const SHORTEST = 2;
const LONGEST = 64;

export interface FoundTokens {
  /** On the network chosen; undefined while they are searched, and when there is nothing to search. */
  readonly tokens: readonly FoundSwapTokenView[] | undefined;
  /** On every network, as far as they are known. */
  readonly everywhere: readonly FoundSwapTokenView[];
  readonly searching: boolean;
  readonly error: unknown;
}

const request = (body: SwapTokenSearchBody): ApiRequest<SwapTokenSearchResponse> => ({
  key: cacheKey('swap-token-search', JSON.stringify(body)),
  fetcher: () => api.findSwapTokens(body),
});

/**
 * The tokens besides the coins of the page that fit what is typed. With a network chosen they are searched there,
 * where more of them fit in an answer, and everywhere, to know which networks have some.
 */
export function useTokenSearch(typed: string, chain: string | null): FoundTokens {
  const text = typed.trim();
  const asked = text.length < SHORTEST || text.length > LONGEST ? '' : text;
  const settled = useDebounced(asked, PAUSE_MS);
  const requests = useMemo(() => {
    if (settled === '') return [];
    const all = request({ text: settled, chain: null });
    return chain === null ? [all] : [request({ text: settled, chain }), all];
  }, [settled, chain]);
  const { answers } = useApiDataList(requests);
  const current = settled === asked ? answers : [];
  const { data, error } = current[0] ?? {};
  const like = (answer: SwapTokenSearchResponse | undefined): readonly FoundSwapTokenView[] =>
    tokensLike(answer?.tokens ?? [], settled);
  return {
    tokens: data && like(data),
    everywhere: like(current.at(-1)?.data),
    searching: asked !== '' && data === undefined && error === undefined,
    error,
  };
}
