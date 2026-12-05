'use client';

import { useState, type JSX } from 'react';
import { api } from '@/lib/api.ts';
import { shortAddress } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { Badge, Button } from '../ui.tsx';

/**
 * "Follow" on a trader not followed yet: the trader is followed at once under the name given (its
 * public name, or the short address), which can be changed on its page. Followed: a badge.
 */
export function FollowButton({
  tenantId,
  address,
  name,
  followedId,
  canEdit,
  onFollowed,
}: Readonly<{
  tenantId: string;
  address: string;
  name: string | null;
  followedId: string | null;
  canEdit: boolean;
  onFollowed: () => Promise<void>;
}>): JSX.Element | null {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (followedId !== null) return <Badge tone="good">Following</Badge>;
  if (!canEdit) return null;
  const follow = (): void => {
    setBusy(true);
    setError(null);
    api
      .follow(tenantId, { address, label: (name ?? shortAddress(address)).slice(0, 100) })
      .then(onFollowed)
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <div className="flex flex-col items-end gap-1">
      <Button variant="secondary" className="px-3 py-1 text-xs" busy={busy} onClick={follow}>
        Follow
      </Button>
      {error ? <p className="max-w-56 text-right text-xs text-red-300">{error}</p> : null}
    </div>
  );
}
