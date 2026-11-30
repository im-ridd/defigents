import type { ChainId, ChainScopedProvider } from '@defigents/core';
import { failureReason } from './errors.ts';
import type { ProviderRegistry } from './registry.ts';

/** What one adapter did with the items it was given (chains, assets...). */
export interface RoundOutcome<I extends string, R> {
  readonly done: readonly I[];
  /** Optional reasons for items the adapter could not handle. */
  readonly failed?: readonly ItemFailure<I>[] | undefined;
  readonly result: R;
}

export interface ItemFailure<I extends string> {
  readonly item: I;
  readonly reason: string;
}

/** An item no adapter could handle. */
export interface FallbackFailure<I extends string> extends ItemFailure<I> {
  /**
   * True when at least one adapter answered for the item without an error (it simply had nothing),
   * false when every attempt failed: only the first case is a reliable "not available".
   */
  readonly answered: boolean;
}

export interface FallbackResult<I extends string, R> {
  /** Results in the order adapters answered, with the adapter that produced each. */
  readonly results: readonly { readonly provider: string; readonly result: R }[];
  readonly done: readonly I[];
  readonly failed: readonly FallbackFailure<I>[];
}

export interface FallbackOptions<P extends ChainScopedProvider, I extends string, R> {
  readonly registry: ProviderRegistry<P>;
  readonly items: readonly I[];
  readonly chainOf: (item: I) => ChainId;
  /** Items missing from `done` (or a thrown error) send the items to the next adapter. */
  readonly call: (provider: P, items: readonly I[]) => Promise<RoundOutcome<I, R>>;
}

interface Group<P, I> {
  provider: P;
  items: I[];
}

class FallbackState<P extends ChainScopedProvider, I extends string, R> {
  readonly tried = new Map<I, Set<string>>();
  readonly reasons = new Map<I, string[]>();
  readonly answered = new Set<I>();
  readonly results: { provider: string; result: R }[] = [];
  readonly done: I[] = [];
  readonly failed: FallbackFailure<I>[] = [];
  readonly options: FallbackOptions<P, I, R>;

  constructor(options: FallbackOptions<P, I, R>) {
    this.options = options;
  }

  /** Groups pending items by the next adapter to try; items with no adapter left fail. */
  plan(pending: readonly I[]): Group<P, I>[] {
    const groups = new Map<string, Group<P, I>>();
    for (const item of pending) {
      const tried = this.tried.get(item);
      const next = this.options.registry.candidates(this.options.chainOf(item)).find((p) => !tried?.has(p.id));
      if (next === undefined) {
        this.fail(item);
        continue;
      }
      const group = groups.get(next.id) ?? { provider: next, items: [] };
      group.items.push(item);
      groups.set(next.id, group);
    }
    return [...groups.values()];
  }

  fail(item: I): void {
    const reasons = this.reasons.get(item) ?? [];
    this.failed.push({
      item,
      reason: reasons.length > 0 ? reasons.join('; ') : 'no provider available',
      answered: this.answered.has(item),
    });
  }

  note(item: I, reason: string): void {
    const reasons = this.reasons.get(item) ?? [];
    reasons.push(reason);
    this.reasons.set(item, reasons);
  }

  /** Runs one group and returns the items that must go to the next adapter. */
  async run(group: Group<P, I>): Promise<I[]> {
    for (const item of group.items) {
      const tried = this.tried.get(item) ?? new Set<string>();
      tried.add(group.provider.id);
      this.tried.set(item, tried);
    }
    try {
      const outcome = await this.options.call(group.provider, group.items);
      this.results.push({ provider: group.provider.id, result: outcome.result });
      const done = new Set(outcome.done);
      const ok = group.items.filter((item) => done.has(item));
      this.done.push(...ok);
      const reasons = new Map((outcome.failed ?? []).map((f) => [f.item, f.reason]));
      const retry = group.items.filter((item) => !done.has(item));
      for (const item of retry) {
        this.answered.add(item);
        this.note(item, `${group.provider.id}: ${reasons.get(item) ?? 'not returned'}`);
      }
      return retry;
    } catch (error) {
      for (const item of group.items) this.note(item, failureReason(error));
      return group.items;
    }
  }
}

/**
 * Asks each item to the first suitable adapter; whatever fails goes to the next one (ADR 0002).
 * Adapters of the same round run in parallel; each adapter is tried at most once per item.
 */
export async function withFallback<P extends ChainScopedProvider, I extends string, R>(
  options: FallbackOptions<P, I, R>,
): Promise<FallbackResult<I, R>> {
  const state = new FallbackState(options);
  let pending: I[] = [...new Set(options.items)];
  while (pending.length > 0) {
    const groups = state.plan(pending);
    const retries = await Promise.all(groups.map((group) => state.run(group)));
    pending = retries.flat();
  }
  return { results: state.results, done: state.done, failed: state.failed };
}
