import type { FetchFn } from '@defigents/providers';

const LATEST_BLOCK_ACTIONS = new Set(['eth_blockNumber', 'eth_block_number']);

/**
 * The explorer's latest block asked once per recording: every step of the fixture reads up to the
 * same head, so the replay (one answer per request) gives each step the block it was recorded with.
 */
export function sameHead(fetch: FetchFn): FetchFn {
  let head: ReturnType<FetchFn> | undefined;
  return (url, init) => {
    if (!LATEST_BLOCK_ACTIONS.has(new URL(url).searchParams.get('action') ?? '')) return fetch(url, init);
    head ??= fetch(url, init);
    return head.then((response) => response.clone());
  };
}
