import {
  fundingTrialEvent,
  fundingTrialStatus,
  type FundingAccountView,
  type FundingPositionView,
  type FundingTrialEvent,
  type FundingTrialStatus,
} from '@defigents/api-contract';
import { multiplyDecimals, roundDecimal, type DecimalString } from '@defigents/core';
import type { FundingEquityRow, FundingEventRow, FundingTrialRow } from '@defigents/db';
import {
  priceGap,
  type FundingBook,
  type FundingBookState,
  type FundingLeg,
  type FundingPosition,
  type FundingVenue,
} from '@defigents/strategies';

/** What the operator sees of the simulated funding bots, trials (ADR 0045) and points plans (ADR 0047) alike. */

export interface RowView {
  readonly id: string;
  readonly status: FundingTrialStatus;
  readonly createdAt: string;
  readonly steppedAt: string | null;
  readonly stoppedAt: string | null;
}

export function rowView(row: FundingTrialRow): RowView {
  return {
    id: row.id,
    status: fundingTrialStatus.parse(row.status),
    createdAt: row.createdAt.toISOString(),
    steppedAt: row.steppedAt?.toISOString() ?? null,
    stoppedAt: row.stoppedAt?.toISOString() ?? null,
  };
}

export const curveView = (rows: readonly FundingEquityRow[]): { at: string; equity: string }[] =>
  rows.map((p) => ({ at: p.at.toISOString(), equity: p.equity }));

export const eventViews = (rows: readonly FundingEventRow[]): FundingTrialEvent[] =>
  rows.map((e) => fundingTrialEvent.parse({ ...e, at: e.at.toISOString() }));

const legView = ({ venue, entry, mark, funding }: FundingLeg) => ({ venue, entry, mark, funding });

export function positionView(book: FundingBook, position: FundingPosition): FundingPositionView {
  const { id, coin, size, openedAt, spread, short, long } = position;
  return {
    id,
    coin,
    size,
    value: roundDecimal(multiplyDecimals(size, short.mark), 2),
    openedAt: new Date(openedAt).toISOString(),
    spread,
    gap: priceGap(short.mark, long.mark),
    short: legView(short),
    long: legView(long),
    ...book.resultOf(position),
  };
}

export function accountViews(
  book: FundingBook,
  accounts: FundingBookState['accounts'],
  hasPoints: (venue: FundingVenue) => boolean,
): FundingAccountView[] {
  return book.venues.flatMap((venue) => {
    const account = accounts[venue];
    if (account === undefined) return [];
    const { volume, positionHours, fees, funding } = account;
    const view = {
      venue,
      points: hasPoints(venue),
      equity: book.equityOn(venue),
      margin: book.marginOn(venue) ?? null,
      volume,
      positionHours,
      fees,
      funding,
    };
    return [view];
  });
}

/** One figure of every account, to add up. */
export const eachAccount = (
  accounts: FundingBookState['accounts'],
  figure: 'fees' | 'funding',
): readonly DecimalString[] => Object.values(accounts).map((a) => a[figure]);
