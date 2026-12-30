'use client';

import type { PortfolioResponse } from '@defigents/api-contract';
import { useCallback, useState, type JSX, type ReactNode } from 'react';
import { useAgentsPortfolio } from '@/components/agents/values.tsx';
import { BIG_FIGURE, Figure } from '@/components/figure.tsx';
import { noFigure, RefreshError, type Refreshable } from '@/components/refresh-error.tsx';
import { Sheet } from '@/components/sheet.tsx';
import { Button, Card, cn, Columns, Empty, Page, Section } from '@/components/ui.tsx';
import { AddForms, type AddFormsProps } from '@/components/wallets/add-forms.tsx';
import { FollowedWallets } from '@/components/wallets/followed-wallets.tsx';
import { ManagedWallets } from '@/components/wallets/managed-wallets.tsx';
import { api } from '@/lib/api.ts';
import { plural } from '@/lib/format.ts';
import { useMoney, type Money } from '@/lib/money.tsx';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData, type ApiData } from '@/lib/use-api-data.ts';
import { walletList } from '@/lib/wallet-list.ts';

/** Over this many wallets the list has a search. */
const SEARCH_FROM = 6;

/** Adding from a phone: a button by the total, the forms in a panel over the list. */
function AddButton({ forms }: Readonly<{ forms: AddFormsProps }>): JSX.Element {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => {
    setOpen(false);
  }, []);
  return (
    <>
      <Button
        className="lg:hidden"
        onClick={() => {
          setOpen(true);
        }}
      >
        + Add
      </Button>
      <Sheet open={open} onClose={close} title="Add">
        <AddForms
          {...forms}
          onAdded={async () => {
            await forms.onAdded();
            close();
          }}
        />
      </Sheet>
    </>
  );
}

function WalletSearch({ value, onChange }: Readonly<{ value: string; onChange: (value: string) => void }>) {
  return (
    <input
      type="search"
      aria-label="Search"
      placeholder="Name, address, network or tag"
      value={value}
      onChange={(event) => {
        onChange(event.target.value);
      }}
      className="w-full rounded-lg border border-edge bg-page px-3 py-1.5 text-sm text-ink placeholder:text-mute focus:border-accent focus:outline-none sm:w-72"
    />
  );
}

const Loading = ({ request }: Readonly<{ request: Refreshable }>): JSX.Element | null =>
  request.error === undefined ? <Empty>Loading…</Empty> : null;

/** How many are followed and what they are worth together. */
function Total({
  counts,
  portfolio,
  money,
  children,
}: Readonly<{
  /** Undefined until they are read. */
  counts: readonly string[] | undefined;
  portfolio: ApiData<PortfolioResponse | undefined>;
  money: Money;
  children: ReactNode;
}>): JSX.Element {
  return (
    <section className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <p className="text-sm text-sub">
          {counts === undefined ? 'Total' : new Intl.ListFormat('en-US').format(counts)}
        </p>
        <p className={cn('mt-1', BIG_FIGURE)}>
          {portfolio.data ? (
            <Figure amount={money.convert(portfolio.data.totalUsd)} money={money} />
          ) : (
            noFigure(portfolio)
          )}
        </p>
        <p className="mt-2 max-w-2xl text-sm text-mute">
          Read-only: the app sees what they hold and cannot move it. Addresses stay private to your workspace.
        </p>
      </div>
      {children}
    </section>
  );
}

/** Everything the page reads: what is followed, what it is worth, and how to read it again after a change. */
function useFollowed(tenantId: string | undefined) {
  const load = useCallback(() => (tenantId ? api.wallets(tenantId) : Promise.resolve(undefined)), [tenantId]);
  const wallets = useApiData(load, cacheKey('wallets', tenantId));
  const loadManual = useCallback(
    () => (tenantId ? api.manualEntries(tenantId) : Promise.resolve(undefined)),
    [tenantId],
  );
  const manual = useApiData(loadManual, cacheKey('manual-entries', tenantId));
  const loadExchanges = useCallback(
    () => (tenantId ? api.exchangeAccounts(tenantId) : Promise.resolve(undefined)),
    [tenantId],
  );
  const exchanges = useApiData(loadExchanges, cacheKey('exchange-accounts', tenantId));
  // Values per wallet: the same reading as the home page.
  const loadPortfolio = useCallback(
    () => (tenantId ? api.portfolio(tenantId, { includeHidden: 'false' }) : Promise.resolve(undefined)),
    [tenantId],
  );
  const portfolio = useApiData(loadPortfolio, cacheKey('portfolio', tenantId, undefined, false));
  const agentsPortfolio = useAgentsPortfolio(tenantId);
  const values = new Map(
    [...(portfolio.data?.byWallet ?? []), ...(agentsPortfolio.data?.byWallet ?? [])].map((w) => [
      w.walletId,
      w.valueUsd,
    ]),
  );
  const { reload } = wallets;
  const { reload: manualReload } = manual;
  const { reload: exchangesReload } = exchanges;
  const reloadAll = useCallback(async () => {
    await Promise.all([reload(), manualReload(), exchangesReload()]);
  }, [reload, manualReload, exchangesReload]);
  return {
    requests: { wallets, manual, exchanges, portfolio },
    listed: wallets.data?.wallets ?? [],
    accounts: exchanges.data?.accounts ?? [],
    exchangesEnabled: exchanges.data?.enabled ?? false,
    entries: manual.data?.entries.length ?? 0,
    coins: manual.data?.coins ?? [],
    values,
    reloadAll,
  };
}

export default function WalletsPage(): JSX.Element {
  const { tenant } = useSession();
  const tenantId = tenant?.id;
  const canEdit = tenant?.role === 'owner' || tenant?.role === 'admin';
  const { requests, listed, accounts, exchangesEnabled, entries, coins, values, reloadAll } = useFollowed(tenantId);
  const { wallets, manual, portfolio } = requests;
  const money = useMoney(portfolio.data);
  const [search, setSearch] = useState('');
  const { followed, groups, managed } = walletList(listed, values, search);
  const onChain = followed.filter((w) => w.family !== 'cex' && w.family !== 'manual').length;
  const none = wallets.data !== undefined && followed.length === 0;
  const forms: AddFormsProps | undefined =
    tenantId && canEdit ? { tenantId, wallets: listed, coins, exchangesEnabled, onAdded: reloadAll } : undefined;

  return (
    <Page width="full" title="Wallets and exchanges">
      <div className="space-y-10">
        <Total
          counts={
            wallets.data && [
              plural(onChain, 'wallet'),
              ...(accounts.length > 0 ? [plural(accounts.length, 'exchange')] : []),
              ...(entries > 0 ? [`${String(entries)} manual`] : []),
            ]
          }
          portfolio={portfolio}
          money={money}
        >
          {forms && !none ? <AddButton forms={forms} /> : null}
        </Total>
        <Columns
          side={
            <>
              {forms ? (
                <Card title="Add" className={none ? '' : 'max-lg:hidden'}>
                  <AddForms {...forms} />
                </Card>
              ) : null}
              {managed.length > 0 ? <ManagedWallets wallets={managed} values={values} format={money.format} /> : null}
            </>
          }
        >
          <Section
            title="Followed wallets"
            hint="To see one wallet on its own, open it here or pick it from the selector at the top right."
            actions={followed.length > SEARCH_FROM ? <WalletSearch value={search} onChange={setSearch} /> : null}
            wideActions
          >
            <RefreshError requests={Object.values(requests)} className="mb-3" />
            {tenantId && wallets.data ? (
              <FollowedWallets
                tenantId={tenantId}
                groups={groups}
                searching={search.trim() !== ''}
                accounts={accounts}
                manual={manual.data}
                manualWallet={followed.find((w) => w.family === 'manual')}
                values={values}
                format={money.format}
                canEdit={canEdit}
                onChanged={reloadAll}
              />
            ) : (
              <Loading request={wallets} />
            )}
          </Section>
        </Columns>
      </div>
    </Page>
  );
}
