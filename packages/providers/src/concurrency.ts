/**
 * Runs `work` on every item, at most `limit` at a time, and answers in the order of the items. For
 * reads whose time goes in waiting for the answer: the spacing between calls stays the gate's.
 * The first failure is thrown, and nothing more is started after it.
 */
export async function mapConcurrent<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Map<number, R>();
  const pending = [...items.entries()].toReversed();
  const lane = async (): Promise<void> => {
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      const [index, item] = next;
      try {
        results.set(index, await work(item));
      } catch (error) {
        pending.length = 0;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, limit) }, lane));
  return [...results].toSorted(([a], [b]) => a - b).map(([, result]) => result);
}
