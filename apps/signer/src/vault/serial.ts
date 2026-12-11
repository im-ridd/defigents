/**
 * Runs tasks one at a time, in order. The vault uses it so that a passphrase change never runs
 * while a wallet is being sealed with the key it is replacing.
 */
export function createSerialQueue(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task, task);
    tail = run.catch(() => undefined);
    return run;
  };
}
