'use client';

import { useRouter } from 'next/navigation';
import { use, type JSX } from 'react';
import { FrontDoor } from '@/components/front-door.tsx';
import { Button } from '@/components/ui.tsx';
import { keepReferralCode } from '@/lib/swap-referrals.ts';

/** An invitation to Swap. The code stays in this browser, for the swaps it opens. */
export default function InvitationPage({ params }: Readonly<{ params: Promise<{ code: string }> }>): JSX.Element {
  const { code } = use(params);
  const router = useRouter();
  const start = (): void => {
    keepReferralCode(code);
    router.push('/swap');
  };
  return (
    <FrontDoor title="You are invited to Swap" description="From one coin to another, even on different networks.">
      <div className="space-y-4">
        <Button onClick={start} className="w-full py-3">
          Go to Swap
        </Button>
        <p className="text-center text-xs text-mute">
          Who invited you gets a part of our fee on your swaps. Your price stays the same.
        </p>
      </div>
    </FrontDoor>
  );
}
