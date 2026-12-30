'use client';

import { useRouter } from 'next/navigation';
import { use, type JSX } from 'react';
import { Button, Card } from '@/components/ui.tsx';
import { keepReferralCode } from '@/lib/swap-referrals.ts';

/** An invitation to Swap. The code waits in this browser until whoever came is signed in and opens Swap. */
export default function InvitationPage({ params }: Readonly<{ params: Promise<{ code: string }> }>): JSX.Element {
  const { code } = use(params);
  const router = useRouter();
  const start = (): void => {
    keepReferralCode(code);
    router.push('/swap');
  };
  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <Card title="You are invited to Swap" description="From one coin to another, even on different networks.">
          <p className="text-sm text-sub">
            Who invited you gets a part of our fee on your swaps. Your price stays the same.
          </p>
          <Button onClick={start} className="mt-4 w-full py-3">
            Go to Swap
          </Button>
        </Card>
      </div>
    </main>
  );
}
