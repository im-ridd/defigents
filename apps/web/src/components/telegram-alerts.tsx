'use client';

import type { AlertCategoryName, TelegramLinkResponse, TelegramResponse } from '@defigents/api-contract';
import { useEffect, useState, type JSX } from 'react';
import { Alert, Badge, Button, Card } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatDateTime } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { useApiData } from '@/lib/use-api-data.ts';
import type { Act } from '@/lib/use-keyed-action.ts';

/** While a link waits for Start in Telegram, the page asks this often whether the chat is linked. */
const LINK_POLL_MS = 3000;

const CATEGORIES: readonly { value: AlertCategoryName; label: string; hint: string; operatorOnly: boolean }[] = [
  {
    value: 'agents',
    label: 'Agents',
    hint: 'Everything that happens on managed wallets: orders, positions opened and closed, stops, transfers, deposits, live bots.',
    operatorOnly: false,
  },
  {
    value: 'swap',
    label: 'Swaps',
    hint: 'Swaps with a deposit address: deposit seen, coins delivered, refunds, delays.',
    // Nobody else can open one yet (ADR 0056).
    operatorOnly: true,
  },
  {
    value: 'paper',
    label: 'Simulated bots and trials',
    hint: 'What paper bots and the trials of the Lab open and close. No real funds.',
    operatorOnly: false,
  },
  {
    value: 'ideas',
    label: 'Trade ideas',
    hint: 'Trades worth a look, up to five a day. You decide: nothing is ordered.',
    // They are on trial in the Lab (ADR 0064).
    operatorOnly: true,
  },
  {
    value: 'operator',
    label: 'Platform',
    hint: 'Signer locked, jobs failing in a row, provider budgets used up.',
    operatorOnly: true,
  },
];

const PRIVACY_NOTE =
  'Messages pass through Telegram: it sees wallet names and amounts, never addresses or keys. From the chat you can only read and pause Agents, never resume or unlock it.';

function useLinkPolling(link: TelegramLinkResponse | null, linked: boolean, reload: () => Promise<void>): void {
  useEffect(() => {
    if (link === null || linked) return undefined;
    const until = new Date(link.expiresAt).getTime();
    const timer = setInterval(() => {
      if (Date.now() > until) clearInterval(timer);
      else void reload();
    }, LINK_POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [link, linked, reload]);
}

function LinkedChat({
  link,
  operator,
  busy,
  act,
}: Readonly<{
  link: NonNullable<TelegramResponse['link']>;
  operator: boolean;
  busy: string | null;
  act: Act;
}>): JSX.Element {
  const toggle = (category: AlertCategoryName, on: boolean): void => {
    const muted = on ? link.muted.filter((c) => c !== category) : [...link.muted, category];
    act(`telegram:${category}`, () => api.setTelegramMuted(muted));
  };

  return (
    <div className="space-y-4">
      <p className="flex flex-wrap items-center gap-2 text-sm text-zinc-300">
        <Badge tone="good">linked</Badge>
        {link.username === null ? 'A Telegram chat' : `@${link.username}`} · since {formatDateTime(link.linkedAt)}
      </p>
      <ul className="space-y-3">
        {CATEGORIES.filter((c) => operator || !c.operatorOnly).map((c) => (
          <li key={c.value}>
            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                checked={!link.muted.includes(c.value)}
                disabled={busy === `telegram:${c.value}`}
                onChange={(event) => {
                  toggle(c.value, event.target.checked);
                }}
                className="mt-0.5 size-4 accent-emerald-500"
              />
              <span>
                <span className="font-medium text-zinc-100">{c.label}</span>
                <span className="block text-xs text-zinc-500">{c.hint}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <Button
        variant="danger"
        busy={busy === 'telegram:unlink'}
        onClick={() => {
          act('telegram:unlink', () => api.unlinkTelegram());
        }}
      >
        Disconnect
      </Button>
    </div>
  );
}

function PendingLink({ link, onCancel }: Readonly<{ link: TelegramLinkResponse; onCancel: () => void }>): JSX.Element {
  return (
    <div className="space-y-3 text-sm text-zinc-300">
      <p>
        Open the bot and press <span className="font-medium text-zinc-100">Start</span>. This page updates by itself
        once the chat is linked. The link works once, until {formatDateTime(link.expiresAt)}.
      </p>
      <div className="flex flex-wrap gap-2">
        <a
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center justify-center rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-emerald-400"
        >
          Open Telegram
        </a>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** Alerts on Telegram (ADR 0043): link a chat, choose what it receives, disconnect it. */
export function TelegramAlertsCard({
  operator,
  busy,
  act,
}: Readonly<{ operator: boolean; busy: string | null; act: Act }>): JSX.Element {
  const { data, error, reload } = useApiData(api.telegram);
  const [pending, setPending] = useState<TelegramLinkResponse | null>(null);
  const linked = data?.link !== null && data?.link !== undefined;
  useLinkPolling(pending, linked, reload);

  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (data === undefined) return <p className="text-sm text-zinc-500">Loading…</p>;
  if (!data.available) return <Alert tone="info">Telegram alerts are not enabled on this server yet.</Alert>;

  const connect = (): void => {
    act('telegram:link', async () => {
      setPending(await withReauth(() => api.createTelegramLink()));
    });
  };
  // Actions on a linked chat: the link that linked it is spent.
  const run: Act = (key, action) => {
    act(key, async () => {
      setPending(null);
      await action();
      await reload();
    });
  };

  let body: JSX.Element | null = null;
  if (data.link !== null) body = <LinkedChat link={data.link} operator={operator} busy={busy} act={run} />;
  else if (pending !== null)
    body = (
      <PendingLink
        link={pending}
        onCancel={() => {
          setPending(null);
        }}
      />
    );

  return (
    <Card
      title="Your chat"
      description={PRIVACY_NOTE}
      actions={
        data.link === null && pending === null ? (
          <Button variant="secondary" busy={busy === 'telegram:link'} onClick={connect}>
            Connect Telegram
          </Button>
        ) : null
      }
    >
      {body}
    </Card>
  );
}
