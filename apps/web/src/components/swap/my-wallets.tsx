'use client';

import { useState, type JSX } from 'react';
import { AgentAvatar } from '@/components/agents/look.tsx';
import { PickSheet, type Choice } from '@/components/picker.tsx';
import { shortAddress } from '@/lib/format.ts';
import { useMoney, type Money } from '@/lib/money.tsx';
import type { OwnWallet } from '@/lib/own-wallets.ts';

function walletChoice({ address, label, managed, extended, valueUsd }: OwnWallet, money: Money): Choice {
  const where = managed ? `Agents · ${shortAddress(address)}` : shortAddress(address);
  return {
    value: address,
    label,
    note: extended ? 'Account key: paste an address' : where,
    find: address,
    mark: <AgentAvatar seed={address} name={label} />,
    aside: valueUsd === undefined ? undefined : money.format(valueUsd),
    disabled: extended,
  };
}

/** The user's wallets on one network, behind a button in the field of an address. Nothing is filled in by itself. */
export function MyWallets({
  title,
  about,
  wallets,
  value,
  onPick,
}: Readonly<{
  title: string;
  /** The field it fills, for who does not see it. */
  about: string;
  wallets: readonly OwnWallet[];
  value: string;
  onPick: (address: string) => void;
}>): JSX.Element {
  const [open, setOpen] = useState(false);
  const money = useMoney();
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`My wallets: ${about}`}
        onClick={() => {
          setOpen(true);
        }}
        className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md bg-strong px-2.5 py-1 text-xs font-semibold text-ink hover:bg-edge"
      >
        My wallets
      </button>
      {open ? (
        <PickSheet
          title={title}
          search="Search a name or an address"
          options={wallets.map((wallet) => walletChoice(wallet, money))}
          value={value}
          foot="Pick one you can open: for the wallets you follow, the app does not know who has the keys."
          onPick={onPick}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
