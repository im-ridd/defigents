'use client';

import { useState, type JSX } from 'react';
import { cn } from '@/components/ui.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { retryFailed, type ApiData } from '@/lib/use-api-data.ts';

export type Refreshable = Pick<ApiData<unknown>, 'data' | 'error'>;

/**
 * The line of a box whose request failed, the only one in the app: what was already read stays on the
 * page and only that box says it could not be refreshed (or loaded, when it had nothing yet). Several
 * requests behind one box make one line. "Try again" asks for everything the page could not read, so one
 * click is enough after an outage. Nothing without errors.
 */
export function RefreshError({
  requests,
  className,
}: Readonly<{ requests: readonly Refreshable[]; className?: string }>): JSX.Element | null {
  const [trying, setTrying] = useState(false);
  const failed = requests.filter((r) => r.error !== undefined);
  if (failed.length === 0) return null;
  const missing = failed.find((r) => r.data === undefined);
  const again = async (): Promise<void> => {
    setTrying(true);
    // It never throws: a new failure is the request's own error, and this line stays.
    await retryFailed();
    setTrying(false);
  };
  return (
    <span role="status" className={cn('block text-xs text-amber-300', className)}>
      {missing === undefined ? 'Could not refresh' : `Could not load: ${errorMessage(missing.error)}`} ·{' '}
      <button
        type="button"
        disabled={trying}
        onClick={() => {
          void again();
        }}
        className="font-medium underline underline-offset-2 hover:text-amber-200 disabled:opacity-60"
      >
        {trying ? 'Trying…' : 'Try again'}
      </button>
    </span>
  );
}

/** A figure not there yet: on its way, or its request failed. */
export function noFigure(request: Refreshable): string {
  return request.error === undefined ? '…' : '—';
}
