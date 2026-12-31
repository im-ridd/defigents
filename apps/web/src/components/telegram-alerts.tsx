'use client';

import type { AlertCategoryName, TelegramLinkResponse } from '@defigents/api-contract';
import { useEffect, useState, type JSX } from 'react';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Switch } from '@/components/switch.tsx';
import { Alert, Badge, Button, Section } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatDateTime } from '@/lib/format.ts';
import { withReauth } from '@/lib/passkeys.ts';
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

/** What the chat receives: a switch for each kind of message, saved at once. */
function Categories({
  muted,
  operator,
  busy,
  act,
}: Readonly<{
  muted: readonly AlertCategoryName[];
  operator: boolean;
  busy: string | null;
  act: Act;
}>): JSX.Element {
  const toggle = (category: AlertCategoryName, on: boolean): void => {
    const next = on ? muted.filter((c) => c !== category) : [...muted, category];
    act(`telegram:${category}`, () => api.setTelegramMuted(next));
  };
  return (
    <Section title="What you receive">
      <ul className="divide-y divide-line">
        {CATEGORIES.filter((c) => operator || !c.operatorOnly).map((c) => (
          <li key={c.value}>
            <Switch
              label={c.label}
              hint={c.hint}
              checked={!muted.includes(c.value)}
              disabled={busy === `telegram:${c.value}`}
              onChange={(on) => {
                toggle(c.value, on);
              }}
            />
          </li>
        ))}
      </ul>
    </Section>
  );
}

function PendingLink({ link, onCancel }: Readonly<{ link: TelegramLinkResponse; onCancel: () => void }>): JSX.Element {
  return (
    <div className="space-y-3 text-sm text-sub">
      <p>
        Open the bot and press <span className="font-medium text-ink">Start</span>. This page updates by itself once the
        chat is linked. The link works once, until {formatDateTime(link.expiresAt)}.
      </p>
      <div className="flex flex-wrap gap-2">
        <a
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center justify-center rounded-lg bg-ink px-4 py-2 text-sm font-medium text-page hover:bg-white"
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
export function TelegramAlerts({
  operator,
  busy,
  act,
}: Readonly<{ operator: boolean; busy: string | null; act: Act }>): JSX.Element {
  const telegram = useApiData(api.telegram);
  const { data, reload } = telegram;
  const [pending, setPending] = useState<TelegramLinkResponse | null>(null);
  const linked = data?.link !== null && data?.link !== undefined;
  useLinkPolling(pending, linked, reload);

  if (data === undefined) {
    return telegram.error === undefined ? (
      <p className="text-sm text-mute">Loading…</p>
    ) : (
      <RefreshError requests={[telegram]} />
    );
  }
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

  const { link } = data;
  let action: JSX.Element | null = null;
  if (link !== null) {
    action = (
      <Button
        variant="danger"
        busy={busy === 'telegram:unlink'}
        onClick={() => {
          run('telegram:unlink', () => api.unlinkTelegram());
        }}
      >
        Disconnect
      </Button>
    );
  } else if (pending === null) {
    action = (
      <Button busy={busy === 'telegram:link'} onClick={connect}>
        Connect Telegram
      </Button>
    );
  }

  return (
    <>
      <RefreshError requests={[telegram]} />
      <Section title="Your chat" actions={action} hint={PRIVACY_NOTE}>
        {link === null ? null : (
          <p className="flex flex-wrap items-center gap-2 text-sm text-sub">
            <Badge tone="good">linked</Badge>
            <span>
              {link.username === null ? 'A Telegram chat' : `@${link.username}`} · since {formatDateTime(link.linkedAt)}
            </span>
          </p>
        )}
        {link === null && pending !== null ? (
          <PendingLink
            link={pending}
            onCancel={() => {
              setPending(null);
            }}
          />
        ) : null}
      </Section>
      {link === null ? null : <Categories muted={link.muted} operator={operator} busy={busy} act={run} />}
    </>
  );
}
