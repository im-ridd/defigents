'use client';

import type { BotMode, BotsResponse, BotView, CatalogStrategy } from '@defigents/api-contract';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useState, type JSX } from 'react';
import { Alert, Button, Card, SectionTitle, Stat, Toggle } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { modeTotals } from '@/lib/bots.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { startChoice, strategyKey, type StartChoice } from '@/lib/strategies.ts';
import { cacheKey, useApiData, type ApiData } from '@/lib/use-api-data.ts';
import { BotCard } from './bot-card.tsx';
import { CatalogCard } from './catalog-card.tsx';
import { WIDE } from './choices.tsx';
import { Result, signedUsd } from './parts.tsx';
import { StartSheet } from './start-form.tsx';

const TOTALS_LABEL: Readonly<Record<BotMode, string>> = { live: 'Live, today', paper: 'Paper, today' };

function TotalsTile({ bots, mode }: Readonly<{ bots: readonly BotView[]; mode: BotMode }>): JSX.Element {
  const totals = modeTotals(bots, mode);
  if (totals.bots === 0) return <Stat label={TOTALS_LABEL[mode]} value="—" hint={`No ${mode} bots`} />;
  const count = mode === 'paper' ? 'simulated' : `${String(totals.active)} running`;
  return (
    <Stat
      label={TOTALS_LABEL[mode]}
      value={<Result value={String(totals.today)} />}
      hint={`${signedUsd(totals.total)} in all · ${count}`}
    />
  );
}

type Shown = 'active' | 'stopped';

/** The workspace's bots, the active ones or the stopped ones, with the day of the live and of the paper ones. */
function YourBots({ bots }: Readonly<{ bots: readonly BotView[] }>): JSX.Element | null {
  const [shown, setShown] = useState<Shown>('active');
  if (bots.length === 0) return null;
  const stopped = bots.filter((b) => b.status === 'stopped');
  const active = bots.filter((b) => b.status !== 'stopped');
  const listed = shown === 'active' ? active : stopped;
  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        <TotalsTile bots={bots} mode="live" />
        <TotalsTile bots={bots} mode="paper" />
      </div>
      <section>
        <SectionTitle
          title="Your bots"
          actions={
            <Toggle
              label="Bots shown"
              options={[
                { value: 'active' as const, label: `Active ${String(active.length)}` },
                { value: 'stopped' as const, label: `Stopped ${String(stopped.length)}` },
              ]}
              value={shown}
              onChange={setShown}
            />
          }
        />
        {listed.length === 0 ? (
          <p className="text-sm text-zinc-500">
            {shown === 'active' ? 'No bot is active: start one from a strategy below.' : 'No bot was stopped yet.'}
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {listed.map((bot) => (
              <BotCard key={bot.id} bot={bot} lab={false} />
            ))}
          </div>
        )}
      </section>
    </>
  );
}

/** What a strategy goes through before anyone may use it (the stages of ADR 0044). */
const TESTS = [
  { name: 'Backtest', text: 'Past prices, real costs' },
  { name: 'Paper', text: '7 days or more, simulated' },
  { name: 'Live', text: '7 days or more, our own funds' },
] as const;

function NothingPublished({ onWallets }: Readonly<{ onWallets: () => void }>): JSX.Element {
  return (
    <div className="space-y-4">
      <Card
        title="The first strategies are being tested"
        description="Before you can use one, we run it on past prices, then for at least a week with simulated money and a week with our own. It appears here once it has passed."
      >
        <ol className="divide-y divide-zinc-800">
          {TESTS.map((t) => (
            <li key={t.name} className="flex items-baseline justify-between gap-3 py-2.5 text-sm">
              <span className="font-medium text-zinc-100">{t.name}</span>
              <span className="text-right text-zinc-400">{t.text}</span>
            </li>
          ))}
        </ol>
      </Card>
      <Card
        title="Meanwhile"
        description="A live bot needs a managed wallet of its own with USDC on Hyperliquid. You can prepare it now."
      >
        <Button variant="secondary" onClick={onWallets}>
          Go to wallets
        </Button>
      </Card>
    </div>
  );
}

type Preview = 'operator' | 'users';

/** Told only to the operator, whose workspaces also list the strategies still on trial. */
function PreviewNotice({
  value,
  onChange,
}: Readonly<{ value: Preview; onChange: (value: Preview) => void }>): JSX.Element {
  return (
    <Alert tone="info">
      <p>
        Only you see this. Strategies not published yet show here so you can try them as users will.{' '}
        <Link href="/agents/lab" className="font-medium underline">
          Open the Bot lab
        </Link>
      </p>
      <Toggle
        label="Catalog shown"
        options={[
          { value: 'operator' as const, label: 'Preview' },
          { value: 'users' as const, label: 'As users see it' },
        ]}
        value={value}
        onChange={onChange}
        className={`mt-3 ${WIDE}`}
      />
    </Alert>
  );
}

function Catalog({
  strategies,
  canManage,
  onStart,
  onWallets,
}: Readonly<{
  strategies: readonly CatalogStrategy[];
  canManage: boolean;
  onStart: (choice: StartChoice) => void;
  onWallets: () => void;
}>): JSX.Element {
  const { me } = useSession();
  const [preview, setPreview] = useState<Preview>('operator');
  const published = strategies.filter((s) => s.stage === 'published');
  const trying = me.operator && published.length < strategies.length;
  const listed = trying && preview === 'operator' ? strategies : published;
  return (
    <div className="space-y-4">
      {trying ? <PreviewNotice value={preview} onChange={setPreview} /> : null}
      {listed.length === 0 ? (
        <NothingPublished onWallets={onWallets} />
      ) : (
        <section>
          <SectionTitle title="Strategies" />
          <div className="grid gap-3 sm:grid-cols-2">
            {listed.map((strategy) => {
              const key = strategyKey(strategy);
              const start = (): void => {
                onStart({ strategy: key });
              };
              return <CatalogCard key={key} strategy={strategy} onStart={canManage ? start : null} />;
            })}
          </div>
        </section>
      )}
    </div>
  );
}

/**
 * The Bots tab of Agents (4-9): the workspace's bots with their day, and the catalog of strategies
 * to start one from. A bot that moves to a newer version comes here with the form asked for in the
 * address (`switchHref`).
 */
export function BotsTab({
  tenantId,
  canManage,
  bots,
  onWallets,
}: Readonly<{
  tenantId: string;
  canManage: boolean;
  /** Read by the page: the Overview shows them too. */
  bots: ApiData<BotsResponse | undefined>;
  onWallets: () => void;
}>): JSX.Element {
  const load = useCallback(() => api.strategies(tenantId), [tenantId]);
  const catalog = useApiData(load, cacheKey('strategies', tenantId));
  const params = useSearchParams();
  const [starting, setStarting] = useState<StartChoice | null>(() => (canManage ? startChoice(params) : null));
  const close = useCallback(() => {
    setStarting(null);
    window.history.replaceState(null, '', '?tab=bots');
  }, []);
  const failure = bots.error ?? catalog.error;
  const loading = bots.data === undefined || catalog.data === undefined;
  return (
    <div className="space-y-6">
      {failure === undefined ? null : <Alert tone="error">{errorMessage(failure)}</Alert>}
      {bots.data === undefined ? null : <YourBots bots={bots.data.bots} />}
      {catalog.data === undefined ? null : (
        <Catalog
          strategies={catalog.data.strategies}
          canManage={canManage}
          onStart={setStarting}
          onWallets={onWallets}
        />
      )}
      {loading && failure === undefined ? <p className="text-sm text-zinc-500">Loading…</p> : null}
      <StartSheet
        open={starting !== null}
        onClose={close}
        tenantId={tenantId}
        data={bots.data}
        choice={starting ?? undefined}
        lab={false}
        onChanged={() => {
          bots.reload().catch(() => undefined);
        }}
        onStarted={close}
      />
    </div>
  );
}
