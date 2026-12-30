'use client';

import { createContext, use, type JSX, type ReactNode } from 'react';
import { scanNotice } from '@/lib/scan-text.ts';
import { useSession } from '@/lib/session.tsx';
import { useScanStatus, type ScanningWallet } from '@/lib/use-scan-status.ts';
import { cn } from './ui.tsx';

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
export function ScanNotice({ className }: Readonly<{ className: string }>): JSX.Element | null {
  const notice = scanNotice(useScanning());
  if (notice === undefined) return null;
  return (
    <div role="status" className="border-t border-warn/20 bg-warn/5">
      <p className={cn('flex items-center gap-2 py-1.5 text-xs text-warn', className)}>
        <span
          aria-hidden
          className="size-3 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
        <span className="min-w-0 truncate">{notice}</span>
        <span className="hidden shrink-0 text-warn/60 sm:inline">Coins and activity fill in as they arrive.</span>
      </p>
    </div>
  );
}
