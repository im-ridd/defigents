'use client';

import type { FollowedListResponse } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Toggle } from '../ui.tsx';
import { Discover } from './discover.tsx';
import { Following } from './following.tsx';

type View = 'following' | 'discover';

const VIEWS: readonly { value: View; label: string }[] = [
  { value: 'following', label: 'Following' },
  { value: 'discover', label: 'Discover' },
];

/**
 * Traders (SM-2e): the followed wallets and the traders worth finding, one switch apart. It opens on
 * the followed wallets once there are some, on Discover before.
 */
export function Traders({
  tenantId,
  canEdit,
  data,
  onChange,
}: Readonly<{
  tenantId: string;
  canEdit: boolean;
  data: FollowedListResponse;
  onChange: () => Promise<void>;
}>): JSX.Element {
  const [view, setView] = useState<View>(data.wallets.length > 0 ? 'following' : 'discover');
  return (
    <div className="space-y-4">
      <Toggle label="Traders" options={VIEWS} value={view} onChange={setView} className="w-fit" />
      {view === 'following' ? (
        <Following tenantId={tenantId} canEdit={canEdit} data={data} onChange={onChange} />
      ) : (
        <Discover tenantId={tenantId} canEdit={canEdit} onFollowed={onChange} />
      )}
    </div>
  );
}
