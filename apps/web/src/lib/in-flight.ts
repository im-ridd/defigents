/**
 * Requests on their way, by key: the header, the page and the scan status all want the wallets as
 * the app opens, and one request answers them all.
 */
const inFlight = new Map<string, Promise<unknown>>();
/** When each of them left. */
const leftAt = new Map<string, number>();
/** Everything a page shows is read again in one go: what left this short a while ago is as fresh. */
const SAME_GO_MS = 100;

/** The request already on its way under the key, else a new one. Without a key, always a new one. */
export function shareInFlight<T>(key: string | undefined, fetcher: () => Promise<T>): Promise<T> {
  if (key === undefined) return fetcher();
  // Always the fetcher's own result type: a key names one request and its parameters.
  const running = inFlight.get(key) as Promise<T> | undefined;
  if (running) return running;
  return start(key, fetcher);
}

function start<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const started = fetcher().finally(() => {
    if (inFlight.get(key) === started) inFlight.delete(key);
  });
  inFlight.set(key, started);
  leftAt.set(key, performance.now());
  return started;
}

/**
 * A fresh answer, after a change: a request that left before it may not know of it, so only one that
 * left in the same go is shared (several components reload the same data together).
 */
export function askAgain<T>(key: string | undefined, fetcher: () => Promise<T>): Promise<T> {
  if (key === undefined) return fetcher();
  const running = inFlight.get(key) as Promise<T> | undefined;
  const age = performance.now() - (leftAt.get(key) ?? Number.NEGATIVE_INFINITY);
  return running !== undefined && age < SAME_GO_MS ? running : start(key, fetcher);
}

/** At sign-out: the next user never gets an answer asked for by the previous one. */
export function forgetInFlight(): void {
  inFlight.clear();
  leftAt.clear();
}
