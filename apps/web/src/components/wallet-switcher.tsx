'use client';

import type { PortfolioResponse, WalletSummary } from '@defigents/api-contract';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useState, type JSX } from 'react';
import { api } from '@/lib/api.ts';
import { familyLabel, shortAddress } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { useNavWallet, walletHref } from '@/lib/wallet-scope.ts';
import { CopyButton } from './copy-button.tsx';
import { Popover } from './popover.tsx';
import { cn } from './ui.tsx';

function Avatar({ text, all = false }: Readonly<{ text: string; all?: boolean }>): JSX.Element {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-6 shrink-0 items-center justify-center rounded-full text-tiny font-semibold',
        all ? 'bg-accent/20 text-accent' : 'bg-strong text-sub',
      )}
    >
      {text.slice(0, 1).toUpperCase()}
    </span>
  );
}

function Row({
  href,
  selected,
  onPick,
  avatar,
  title,
  detail,
  address,
  value,
}: Readonly<{
  href: string;
  selected: boolean;
  onPick: () => void;
  avatar: JSX.Element;
  title: string;
  detail?: string;
  /** To copy, where there is one. */
  address?: string | undefined;
  value: string | undefined;
}>): JSX.Element {
  return (
    <div className={cn('flex items-center rounded-lg hover:bg-raised', selected ? 'bg-raised' : '')}>
      <Link
        href={href}
        onClick={onPick}
        aria-current={selected ? 'true' : undefined}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg py-2 pl-3 text-sm"
      >
        {avatar}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-ink">{title}</span>
          {detail ? <span className="block truncate text-xs text-mute">{detail}</span> : null}
        </span>
        <span className="tabular-nums text-sub">{value ?? '…'}</span>
        <span aria-hidden className={cn('w-3 text-accent', selected ? '' : 'invisible')}>
          ✓
        </span>
      </Link>
      <span className="flex w-9 shrink-0 justify-center">
        {address === undefined ? null : <CopyButton text={address} />}
      </span>
    </div>
  );
}

function GroupLabel({ children }: Readonly<{ children: string }>): JSX.Element {
  return <p className="px-3 pt-3 pb-1 text-xs font-medium tracking-wide text-mute uppercase">{children}</p>;
}

/** Entries by hand and exchange accounts have none. */
const addressOf = (wallet: WalletSummary): string | undefined =>
  wallet.family === 'manual' || wallet.family === 'cex' ? undefined : wallet.address;

function walletDetail(wallet: WalletSummary): string {
  const address = addressOf(wallet);
  const family = familyLabel(wallet.family, wallet.address);
  return address === undefined ? family : `${family} · ${shortAddress(address)}`;
}

/**
 * Header control that picks what the home page shows: every wallet together or one of them.
 * Values load when the panel opens, so the header stays cheap on every page.
 */
export function WalletSwitcher(): JSX.Element | null {
  const { tenant } = useSession();
  const tenantId = tenant?.id;
  const selected = useNavWallet();
  const pathname = usePathname();
  const loadWallets = useCallback(() => (tenantId ? api.wallets(tenantId) : Promise.resolve(undefined)), [tenantId]);
  const { data, reload } = useApiData(loadWallets, cacheKey('wallets', tenantId));
  const [values, setValues] = useState<PortfolioResponse | undefined>();
  const [agentsValues, setAgentsValues] = useState<PortfolioResponse | undefined>();
  // In the currency chosen on the home page.
  const money = useMoney(values);
  const byWallet = new Map(
    [...(values?.byWallet ?? []), ...(agentsValues?.byWallet ?? [])].map((w) => [w.walletId, money.format(w.valueUsd)]),
  );

  const loadValues = (): void => {
    if (!tenantId) return;
    // Wallets may have been added or renamed since the page loaded.
    reload().catch(() => undefined);
    // The wallets of Agents are valued apart: they are not part of the total (Agents 1b).
    Promise.all([api.portfolio(tenantId, {}), api.portfolio(tenantId, { group: 'agents' })]).then(
      ([portfolio, agents]) => {
        setValues(portfolio);
        setAgentsValues(agents);
      },
      () => {
        setValues(undefined);
        setAgentsValues(undefined);
      },
    );
  };

  const wallets = data?.wallets ?? [];
  if (!tenantId || wallets.length === 0) return null;
  const current = wallets.find((w) => w.id === selected);
  const own = wallets.filter((w) => w.managedWalletId === null);
  const ofAgents = wallets.filter((w) => w.managedWalletId !== null);
  const row = (wallet: WalletSummary, close: () => void): JSX.Element => (
    <Row
      key={wallet.id}
      href={walletHref(wallet.id, pathname)}
      selected={wallet.id === current?.id}
      onPick={close}
      avatar={<Avatar text={wallet.label} />}
      title={wallet.label}
      detail={walletDetail(wallet)}
      address={addressOf(wallet)}
      value={values ? (byWallet.get(wallet.id) ?? money.format('0')) : undefined}
    />
  );

  return (
    <Popover
      label="Choose the wallets to show"
      onOpen={loadValues}
      panelClassName="sm:w-96"
      trigger={
        <>
          <Avatar text={current?.label ?? 'All'} all={current === undefined} />
          <span className="min-w-0 max-w-28 truncate sm:max-w-36">{current?.label ?? 'All wallets'}</span>
        </>
      }
    >
      {(close) => (
        <div>
          <Row
            href={walletHref(undefined, pathname)}
            selected={current === undefined}
            onPick={close}
            avatar={<Avatar text="All" all />}
            title="All wallets"
            detail={`${String(own.length)} wallets`}
            value={values === undefined ? undefined : money.format(values.totalUsd)}
          />
          <div className="my-1 border-t border-line" />
          <div className="sm:max-h-80 sm:overflow-y-auto">
            {ofAgents.length > 0 ? <GroupLabel>Followed · read-only</GroupLabel> : null}
            {own.map((wallet) => row(wallet, close))}
            {ofAgents.length > 0 ? (
              <>
                <GroupLabel>Managed in Agents · not in the total</GroupLabel>
                {ofAgents.map((wallet) => row(wallet, close))}
              </>
            ) : null}
          </div>
          <div className="my-1 border-t border-line" />
          <Link
            href="/wallets"
            onClick={close}
            className="block rounded-lg px-3 py-2 text-sm text-accent hover:bg-raised"
          >
            + Add or manage wallets
          </Link>
        </div>
      )}
    </Popover>
  );
}
