'use client';

import { useCallback, useEffect, useRef } from 'react';
import { api } from '@/lib/api.ts';
import { scanText } from '@/lib/scan-text.ts';
import { cacheKey, reloadAllData, useApiData } from '@/lib/use-api-data.ts';

/** While something is being scanned, the wallets are asked again this often. */
const POLL_MS = 20_000;

/**
 * When a scan ends, the wallets are asked a few more times: the history of the networks a first
 * check just found starts a moment later, and would otherwise only show after a reload.
 */
const AFTER_SCAN_POLLS_MS = [15_000, 40_000, 90_000] as const;

export interface ScanningWallet {
  readonly id: string;
  readonly label: string;
  readonly doing: string;
}

/**
 * The wallets still being scanned (a new wallet's first check, the history of its networks). They
 * are asked again every 20 seconds meanwhile, and whatever the page shows is reloaded each time a
 * part finishes, so coins, activity and the chart fill in by themselves.
 */
export function useScanStatus(tenantId: string | undefined): readonly ScanningWallet[] {
  const load = useCallback(() => (tenantId ? api.wallets(tenantId) : Promise.resolve(undefined)), [tenantId]);
  const { data, reload } = useApiData(load, cacheKey('wallets', tenantId));
  const scanning = (data?.wallets ?? []).flatMap((w) => {
    const doing = scanText(w);
    return doing === undefined ? [] : [{ id: w.id, label: w.label, doing }];
  });
  const key = scanning.map((w) => `${w.id}:${w.doing}`).join('|');
  const previous = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (key === '') return undefined;
    const timer = setInterval(() => {
      reload().catch(() => undefined);
    }, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [key, reload]);

  // A part finished (or started): what the page shows may have changed.
  useEffect(() => {
    const before = previous.current;
    previous.current = key;
    if (before === undefined || before === key) return undefined;
    reloadAllData().catch(() => undefined);
    if (key !== '') return undefined;
    const timers = AFTER_SCAN_POLLS_MS.map((ms) =>
      setTimeout(() => {
        reload().catch(() => undefined);
      }, ms),
    );
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [key, reload]);

  return scanning;
}
