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
import { Popover } from './popover.tsx';
import { cn } from './ui.tsx';

function Avatar({ text, all = false }: Readonly<{ text: string; all?: boolean }>): JSX.Element {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
        all ? 'bg-emerald-500/20 text-emerald-300' : 'bg-zinc-800 text-zinc-300',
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
  value,
}: Readonly<{
  href: string;
  selected: boolean;
  onPick: () => void;
  avatar: JSX.Element;
  title: string;
  detail?: string;
  value: string | undefined;
}>): JSX.Element {
  return (
    <Link
      href={href}
      onClick={onPick}
      aria-current={selected ? 'true' : undefined}
      className={cn(
        'flex items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-zinc-900',
        selected ? 'bg-zinc-900' : '',
      )}
    >
      {avatar}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-zinc-100">{title}</span>
        {detail ? <span className="block truncate text-xs text-zinc-500">{detail}</span> : null}
      </span>
      <span className="tabular-nums text-zinc-300">{value ?? '…'}</span>
      <span aria-hidden className={cn('w-3 text-emerald-400', selected ? '' : 'invisible')}>
        ✓
      </span>
    </Link>
  );
}

function GroupLabel({ children }: Readonly<{ children: string }>): JSX.Element {
  return <p className="px-3 pt-3 pb-1 text-xs font-medium tracking-wide text-zinc-500 uppercase">{children}</p>;
}

function walletDetail(wallet: WalletSummary): string {
  // Entries by hand and exchange accounts have no address worth showing.
  if (wallet.family === 'manual' || wallet.family === 'cex') return familyLabel(wallet.family, wallet.address);
  return `${familyLabel(wallet.family, wallet.address)} · ${shortAddress(wallet.address)}`;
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
      value={values ? (byWallet.get(wallet.id) ?? money.format('0')) : undefined}
    />
  );

  return (
    <Popover
      label="Choose the wallets to show"
      onOpen={loadValues}
      panelClassName="sm:w-80"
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
          <div className="my-1 border-t border-zinc-800" />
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
          <div className="my-1 border-t border-zinc-800" />
          <Link
            href="/wallets"
            onClick={close}
            className="block rounded-lg px-3 py-2 text-sm text-emerald-400 hover:bg-zinc-900"
          >
            + Add or manage wallets
          </Link>
        </div>
      )}
    </Popover>
  );
}
