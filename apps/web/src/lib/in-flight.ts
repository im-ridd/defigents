/**
 * Requests on their way, by key: the header, the page and the scan status all want the wallets as
 * the app opens, and one request answers them all.
 */
const inFlight = new Map<string, Promise<unknown>>();

/** The request already on its way under the key, else a new one. Without a key, always a new one. */
export function shareInFlight<T>(key: string | undefined, fetcher: () => Promise<T>): Promise<T> {
  if (key === undefined) return fetcher();
  // Always the fetcher's own result type: a key names one request and its parameters.
  const running = inFlight.get(key) as Promise<T> | undefined;
  if (running) return running;
  const started = fetcher().finally(() => {
    if (inFlight.get(key) === started) inFlight.delete(key);
  });
  inFlight.set(key, started);
  return started;
}

/** At sign-out: the next user never gets an answer asked for by the previous one. */
export function forgetInFlight(): void {
  inFlight.clear();
}
