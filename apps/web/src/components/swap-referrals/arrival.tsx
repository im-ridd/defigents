'use client';

import { useEffect, useState, type JSX } from 'react';
import { Alert } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { arrivalText, forgetReferralCode, keepReferralCode, keptReferralCode } from '@/lib/swap-referrals.ts';

/** Hands in the code of the link they came through, once, and says what it means. */
export function ReferralArrival(): JSX.Element | null {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    const code = keptReferralCode();
    if (code === null) return;
    forgetReferralCode();
    api.acceptSwapReferral(code).then(
      ({ outcome }) => {
        setText(arrivalText(outcome));
      },
      () => {
        // For the next time the page opens.
        keepReferralCode(code);
      },
    );
  }, []);
  return text === null ? null : <Alert>{text}</Alert>;
}
