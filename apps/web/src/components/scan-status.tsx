'use client';

import { createContext, use, type JSX, type ReactNode } from 'react';
import { scanNotice } from '@/lib/scan-text.ts';
import { useSession } from '@/lib/session.tsx';
import { useScanStatus, type ScanningWallet } from '@/lib/use-scan-status.ts';

const ScanContext = createContext<readonly ScanningWallet[]>([]);

/** Asks once for the whole shell what is still being scanned (one poll, however many readers). */
export function ScanStatusProvider({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  const { tenant } = useSession();
  const scanning = useScanStatus(tenant?.id);
  return <ScanContext value={scanning}>{children}</ScanContext>;
}

/** The wallets still being scanned (a first check, the history of their networks). */
export function useScanning(): readonly ScanningWallet[] {
  return use(ScanContext);
}

/**
 * A line under the header while wallets are being read, so a new wallet's empty coins and
 * activity read as "on their way" rather than "nothing there".
 */
export function ScanNotice(): JSX.Element | null {
  const notice = scanNotice(useScanning());
  if (notice === undefined) return null;
  return (
    <div role="status" className="border-t border-amber-500/20 bg-amber-500/5">
      <p className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-1.5 text-xs text-amber-200">
        <span
          aria-hidden
          className="size-3 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
        <span className="min-w-0 truncate">{notice}</span>
        <span className="hidden shrink-0 text-amber-200/60 sm:inline">Coins and activity fill in as they arrive.</span>
      </p>
    </div>
  );
}
