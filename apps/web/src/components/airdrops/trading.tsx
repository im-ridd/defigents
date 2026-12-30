import type { AirdropCardResponse, AirdropTradingView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { Alert, Section } from '@/components/ui.tsx';
import { idleDays, VENUE_LABELS } from '@/lib/airdrops.ts';
import { formatAgo, formatDate, formatUsd } from '@/lib/format.ts';
import { agoLabel, Row, RowList, Under } from './rows.tsx';

const pnlTone = (value: string | null): string => {
  if (value === null || Number(value) === 0) return 'text-ink';
  return value.startsWith('-') ? 'text-loss' : 'text-gain';
};

function Pnl({ value }: Readonly<{ value: string | null }>): JSX.Element {
  return <span className={pnlTone(value)}>{formatUsd(value)}</span>;
}

/** Why there is nothing to show: not read yet, no account at the venue, or no trades. */
function emptyText(trading: AirdropTradingView, venue: string, scope: string): string {
  if (trading.checkedAt === null) return 'Not read yet: the wallets are read within the hour.';
  if (trading.accounts === 0) return `${venue} has no account for ${scope}.`;
  return 'No trades yet.';
}

function Figures({ trading, now }: Readonly<{ trading: AirdropTradingView; now: Date }>): JSX.Element | null {
  if (trading.fills === 0 || trading.lastAt === null || trading.firstAt === null) return null;
  return (
    <RowList>
      <Row label="Last trade">
        {agoLabel(trading.lastAt, now)}
        <Under>{formatDate(trading.lastAt)}</Under>
      </Row>
      <Row label="Volume">
        {formatUsd(trading.volumeUsd)}
        <Under>{formatUsd(trading.volume7dUsd)} in the last 7 days</Under>
      </Row>
      <Row label="Trades">
        {trading.fills.toLocaleString('en-US')}
        <Under>since {formatDate(trading.firstAt)}</Under>
      </Row>
      <Row label="Fees paid">{formatUsd(trading.feesUsd)}</Row>
      <Row label="Realized PnL">
        <Pnl value={trading.realizedPnlUsd} />
        <Under>closed trades, after fees</Under>
      </Row>
    </RowList>
  );
}

/**
 * What the workspace's wallets did on the card's venue (Fase 2 A5), read from the venue by their
 * addresses: volume, fees, PnL and the accounts' equity, with the reminder of a farm left idle
 * when the card has no contracts to show it (see ActivityCard).
 */
export function TradingCard({ card, now }: Readonly<{ card: AirdropCardResponse; now: Date }>): JSX.Element | null {
  const trading = card.trading;
  if (trading === null) return null;
  const venue = VENUE_LABELS[trading.venue];
  const scope = card.mine && card.mine.walletIds.length > 0 ? 'the wallets you use for it' : 'your wallets';
  const idle = card.activity === null ? idleDays(card.tracking, card.lastActivityAt, now) : null;
  return (
    <Section title={`My trading on ${venue}`} hint={`Trades of ${scope} on ${venue}.`}>
      {idle === null ? null : (
        <div className="mb-3">
          <Alert tone="warning">No trades for {idle} days.</Alert>
        </div>
      )}
      {trading.fills === 0 ? <p className="text-sm text-sub">{emptyText(trading, venue, scope)}</p> : null}
      <Figures trading={trading} now={now} />
      {trading.accounts > 0 ? (
        <div className="border-t border-line first:border-t-0">
          <RowList>
            <Row label="Equity">{formatUsd(trading.equityUsd)}</Row>
            <Row label="Account PnL">
              <Pnl value={trading.pnlUsd} />
              <Under>since opened, open positions included</Under>
            </Row>
          </RowList>
        </div>
      ) : null}
      {trading.checkedAt === null ? null : (
        <p className="mt-2 text-xs text-mute">
          {trading.complete || trading.accounts === 0 ? 'Read' : 'Older trades still being read; read'}{' '}
          {formatAgo(trading.checkedAt, now.getTime())}.
        </p>
      )}
    </Section>
  );
}
