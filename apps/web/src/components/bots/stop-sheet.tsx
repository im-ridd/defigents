'use client';

import type { BotView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button, cn } from '@/components/ui.tsx';
import { signedUsd } from '@/lib/format.ts';
import { PERP_VENUES } from '@/lib/venues.ts';
import { useAction } from './use-action.ts';

function Choice({
  title,
  text,
  checked,
  onPick,
}: Readonly<{ title: string; text: string; checked: boolean; onPick: () => void }>): JSX.Element {
  return (
    <label
      className={cn(
        'flex cursor-pointer gap-3 rounded-xl border bg-zinc-900/60 p-3.5',
        checked ? 'border-emerald-400' : 'border-zinc-700',
      )}
    >
      <input
        type="radio"
        name="close-position"
        checked={checked}
        onChange={onPick}
        className="mt-0.5 size-4 shrink-0 accent-emerald-500"
      />
      <span className="min-w-0 text-sm">
        <span className="block font-semibold text-zinc-100">{title}</span>
        <span className="mt-0.5 block text-zinc-400">{text}</span>
      </span>
    </label>
  );
}

/** What it holds now, in a line. */
function heldText({ position, params, mode }: BotView): string {
  if (position === null) return 'It holds no position now; one opened in the meantime closes with it.';
  const result = position.unrealized === null ? '' : `, ${signedUsd(Number(position.unrealized))} right now`;
  const held = `It holds a ${position.side} of ${position.size} ${params.market}${result}.`;
  return mode === 'paper' ? `${held} It closes at the market price, in its simulated books.` : held;
}

/**
 * The kill switch (Agents 4-7, 4-9): a live bot's position closes at the market, or stays with its
 * stop on the venue; a paper one always closes. No passkey: it only reduces risk.
 */
export function StopSheet({
  bot,
  next,
  onClose,
  onStop,
}: Readonly<{
  bot: BotView;
  /** The version the bot is stopped for, when it moves to a newer one. */
  next?: number | undefined;
  onClose: () => void;
  onStop: (closePosition: boolean) => Promise<void>;
}>): JSX.Element {
  const [close, setClose] = useState(true);
  const { busy, failure, act } = useAction();
  const live = bot.mode === 'live';
  const choosing = live && bot.position !== null;
  const confirm = choosing && close ? 'Stop and close' : 'Stop this bot';
  return (
    <Sheet open onClose={onClose} title={next === undefined ? 'Stop this bot' : `Switch to version ${String(next)}`}>
      <div className="space-y-4">
        <p className="text-sm text-zinc-300">
          {live ? 'It stops for good and its mandate ends now. No passkey needed.' : 'It stops for good.'}
          {next === undefined ? '' : ' The form of the new bot opens next, set up as this one.'}
        </p>
        <p className="text-sm text-zinc-100 tabular-nums">{heldText(bot)}</p>
        {choosing ? (
          <fieldset className="space-y-2">
            <legend className="sr-only">What happens to its position</legend>
            <Choice
              title="Close the position now"
              text="At the market price. All its orders are cancelled."
              checked={close}
              onPick={() => {
                setClose(true);
              }}
            />
            <Choice
              title="Leave the position open"
              text={`Its stop stays on ${PERP_VENUES[bot.venue].name}. You follow it from the wallet’s page.`}
              checked={!close}
              onPick={() => {
                setClose(false);
              }}
            />
          </fieldset>
        ) : null}
        {failure === null ? null : <Alert tone="error">{failure}</Alert>}
        <div className="space-y-2">
          <Button
            variant="danger"
            className="w-full"
            busy={busy}
            onClick={() => {
              // Without a position to choose for, one opened in the meantime closes with the bot.
              act(() => onStop(choosing ? close : true));
            }}
          >
            {confirm}
          </Button>
          <Button variant="secondary" className="w-full" disabled={busy} onClick={onClose}>
            Keep it running
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
