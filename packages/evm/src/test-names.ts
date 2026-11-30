/** Public, well-known ENS names for the fixtures (never the user's). */
export const ENS_TEST_NAMES = {
  known: 'vitalik.eth',
  knownAddress: '0xd8da6bf26964af9d7eed9e03e53415d37aa96045',
  unknown: 'defigents-no-such-name-zz9.eth',
} as const;

/** Public, well-known wallet for the history fixtures (never the user's), with tiny pages. */
export const HISTORY_FIXTURE = {
  wallet: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045',
  pageSize: 3,
  /** The catch-up step starts this many blocks before the recorded head (about 2 hours on Ethereum). */
  catchUpBlocks: 600,
} as const;
