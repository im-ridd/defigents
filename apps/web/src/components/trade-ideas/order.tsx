'use client';

import type {
  AgentsStatusResponse,
  ManagedWalletView,
  PlaceOrderBody,
  TradeIdeaDetail,
  VenueAccountResponse,
  VenueMarketsResponse,
} from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, useMemo, useState, type JSX } from 'react';
import { SELECT } from '@/components/agents/parts.tsx';
import { blockOf } from '@/components/agents/perp-account.tsx';
import { TradeSheet } from '@/components/agents/trade.tsx';
import { Alert, Button, Card, Field } from '@/components/ui.tsx';
import { agentHref } from '@/lib/agents-view.ts';
import { api } from '@/lib/api.ts';
import { formatUsd } from '@/lib/format.ts';
import { ideaOrder, type IdeaOrder } from '@/lib/idea-order.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { useShowVenue } from '@/lib/perp-choice.ts';
import { useSession } from '@/lib/session.tsx';
import type { TicketStart } from '@/lib/trade.ts';
import { cacheKey, useApiData, useApiDataList, type ApiRequest } from '@/lib/use-api-data.ts';
import { usePerpPlaces, type CallablePlace } from '@/lib/use-perp-places.ts';
import { usePoll } from '@/lib/use-poll.ts';

const USUAL_RISK = '10';

/** An account an order can be placed from. */
interface TradingPlace extends CallablePlace {
  /** That of its markets, too. */
  readonly key: string;
  readonly account: VenueAccountResponse;
}

/** The idea on one of them: an order, or why it cannot be one there. */
interface Offer {
  readonly place: TradingPlace;
  readonly markets: VenueMarketsResponse | undefined;
  readonly order: IdeaOrder | { problem: string };
}

/** The accounts where trading is on, the one with most free margin first; undefined while they are read. */
function useTradingPlaces(
  all: readonly CallablePlace[],
  wallets: readonly ManagedWalletView[],
  status: AgentsStatusResponse,
): readonly TradingPlace[] | undefined {
  const requests = useMemo(
    () =>
      all.map(({ calls }): ApiRequest<VenueAccountResponse> => ({ key: calls.key('account'), fetcher: calls.account })),
    [all],
  );
  const { answers } = useApiDataList(requests);
  const paused = new Set(wallets.filter((w) => blockOf('trading', w, status) !== undefined).map((w) => w.id));
  if (all.some((_, i) => answers[i]?.data === undefined && answers[i]?.error === undefined)) return undefined;
  return all
    .flatMap((place, i): TradingPlace[] => {
      const account = answers[i]?.data;
      if (account?.trading !== 'enabled' || paused.has(place.wallet.id)) return [];
      return [{ ...place, key: place.calls.key('markets'), account }];
    })
    .toSorted((a, b) => Number(b.account.withdrawable) - Number(a.account.withdrawable));
}

/** The idea on each of the accounts, those that can trade it first; undefined while their markets are read. */
function useOffers(
  detail: TradeIdeaDetail,
  risk: string,
  all: readonly CallablePlace[],
  places: readonly TradingPlace[],
): { offers: readonly Offer[] | undefined; reload: (keys: ReadonlySet<string>) => Promise<void> } {
  // As one text: the same accounts at the next reading are the same requests.
  const keys = places.map((p) => p.key).join('\n');
  const requests = useMemo(() => {
    const trading = new Set(keys.split('\n'));
    return all
      .map(({ calls }): ApiRequest<VenueMarketsResponse> => ({ key: calls.key('markets'), fetcher: calls.markets }))
      .filter(({ key }) => trading.has(key));
  }, [all, keys]);
  const { answers, reload } = useApiDataList(requests);
  if (answers.some(({ data, error }) => data === undefined && error === undefined))
    return { offers: undefined, reload };
  const read = new Map(requests.map(({ key }, i) => [key, answers[i]?.data]));
  const offers = places.map((place): Offer => {
    const markets = read.get(place.key);
    const { name } = place.venue;
    const unread = { problem: `The markets of ${name} cannot be read right now.` };
    return { place, markets, order: markets === undefined ? unread : ideaOrder(detail, risk, { name, markets }) };
  });
  // Whatever is typed as the risk: the exchange shown must not change under the fingers.
  const trades = ({ place: { venue }, markets }: Offer): number =>
    markets !== undefined && 'start' in ideaOrder(detail, USUAL_RISK, { name: venue.name, markets }) ? 0 : 1;
  return { offers: offers.toSorted((a, b) => trades(a) - trades(b)), reload };
}

function OrderFacts({ order }: Readonly<{ order: IdeaOrder }>): JSX.Element {
  return (
    <p className="text-sm text-zinc-300">
      A position of about {formatUsd(order.value.toFixed(2))}: the stop would lose about{' '}
      {formatUsd(order.loses.toFixed(2))}, before fees.
      {order.isCut ? ' It is the largest order allowed for now.' : null}
    </p>
  );
}

/** The exchange and the risk, then the usual ticket already filled in: it is confirmed there, with the passkey. */
function OrderForm({
  detail,
  all,
  places,
  onSent,
}: Readonly<{
  detail: TradeIdeaDetail;
  all: readonly CallablePlace[];
  places: readonly TradingPlace[];
  onSent: (place: TradingPlace) => void;
}>): JSX.Element {
  const [chosen, setChosen] = useState<string | null>(null);
  const [risk, setRisk] = useState(USUAL_RISK);
  /** What the ticket opened with: it stays as it is while the price moves. */
  const [ticket, setTicket] = useState<TicketStart | null>(null);
  const { offers, reload } = useOffers(detail, risk, all, places);
  const offer = offers?.find(({ place }) => place.key === chosen) ?? offers?.[0];
  const calls = offer?.place.calls;
  const loadOrders = useCallback(() => calls?.orders() ?? Promise.resolve(undefined), [calls]);
  const orders = useApiData(loadOrders, calls?.key('orders'));
  const key = offer?.place.key ?? '';
  const poll = useCallback(() => reload(new Set([key])), [reload, key]);
  usePoll(poll, offer?.place.venue.pollMs ?? 0, offer !== undefined);
  if (offers === undefined || offer === undefined) return <p className="text-sm text-zinc-500">Reading the markets…</p>;
  const { place, markets, order } = offer;
  const ready = 'start' in order ? order : undefined;
  const send = async (body: PlaceOrderBody): Promise<void> => {
    await withReauth(() => place.calls.place(body));
    setTicket(null);
    onSent(place);
  };
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="font-medium text-zinc-200">Exchange</span>
          <select
            value={place.key}
            onChange={(event) => {
              setChosen(event.target.value);
            }}
            className={SELECT}
          >
            {offers.map(({ place: { key: id, venue, wallet, account } }) => (
              <option key={id} value={id}>
                {venue.name} · {wallet.name} · {formatUsd(account.withdrawable)} free
              </option>
            ))}
          </select>
        </label>
        <Field
          label="Risk (USD)"
          inputMode="decimal"
          autoComplete="off"
          value={risk}
          onChange={(event) => {
            setRisk(event.target.value);
          }}
          hint="What you lose if the stop is reached."
        />
      </div>
      {'problem' in order ? <Alert tone="warning">{order.problem}</Alert> : null}
      {ready === undefined ? null : <OrderFacts order={ready} />}
      <Button
        disabled={ready === undefined}
        onClick={() => {
          setChosen(place.key);
          setTicket(ready?.start ?? null);
        }}
      >
        Review the order
      </Button>
      {ticket !== null && markets !== undefined ? (
        <TradeSheet
          venue={place.venue}
          markets={markets}
          free={place.account.withdrawable}
          positions={place.account.positions}
          orders={orders.data?.orders ?? []}
          loadCandles={place.calls.candles}
          start={ticket}
          onClose={() => {
            setTicket(null);
          }}
          onPlace={send}
        />
      ) : null}
    </div>
  );
}

function Sent({ place }: Readonly<{ place: TradingPlace }>): JSX.Element {
  const showVenue = useShowVenue();
  return (
    <Alert tone="success">
      Order sent to {place.venue.name}.{' '}
      <Link
        href={agentHref(place.wallet.id)}
        onClick={() => {
          showVenue(place.venue.slug);
        }}
        className="font-medium underline"
      >
        Follow it in {place.wallet.name}
      </Link>
    </Alert>
  );
}

const LATE: Readonly<Record<'moved' | 'over', string>> = {
  moved: 'The price has moved too far from the entry: the order is no longer offered.',
  over: 'The time to enter is over: the order is no longer offered.',
};

function OrderBody({
  detail,
  tenantId,
  wallets,
  status,
}: Readonly<{
  detail: TradeIdeaDetail;
  tenantId: string;
  wallets: readonly ManagedWalletView[];
  status: AgentsStatusResponse;
}>): JSX.Element {
  const [sentTo, setSentTo] = useState<TradingPlace | null>(null);
  const all = usePerpPlaces(tenantId, wallets);
  const places = useTradingPlaces(all, wallets, status);
  if (sentTo !== null) return <Sent place={sentTo} />;
  if (detail.timing !== 'open') return <p className="text-sm text-zinc-400">{LATE[detail.timing]}</p>;
  if (places === undefined) return <p className="text-sm text-zinc-500">Reading your accounts…</p>;
  if (places.length === 0) {
    return (
      <p className="text-sm text-zinc-400">No account of yours can trade now: enable trading in a wallet first.</p>
    );
  }
  return <OrderForm detail={detail} all={all} places={places} onSent={setSentTo} />;
}

/** The order of an idea the person would take, filled in with its plan (Agents 14-3). Nothing leaves without the passkey. */
export function OrderFromIdea({ detail }: Readonly<{ detail: TradeIdeaDetail }>): JSX.Element | null {
  const { tenant } = useSession();
  const tenantId = tenant?.id;
  const loadStatus = useCallback(() => (tenantId ? api.agents(tenantId) : Promise.resolve(undefined)), [tenantId]);
  const loadWallets = useCallback(
    () => (tenantId ? api.managedWallets(tenantId) : Promise.resolve(undefined)),
    [tenantId],
  );
  const status = useApiData(loadStatus, cacheKey('agents', tenantId));
  const wallets = useApiData(loadWallets, cacheKey('managed-wallets', tenantId));
  const failure = status.error ?? wallets.error;
  return (
    <Card
      title="Trade it for real"
      description="Optional. The usual order form opens with this plan filled in, and you confirm it with your passkey."
    >
      {failure === undefined ? null : <Alert tone="error">{errorMessage(failure)}</Alert>}
      {tenantId && status.data && wallets.data ? (
        <OrderBody detail={detail} tenantId={tenantId} wallets={wallets.data.wallets} status={status.data} />
      ) : null}
      {detail.trail === null ? null : (
        <p className="mt-3 text-xs text-zinc-500">
          This signal can also close earlier, by a rule of its own: with a real order that is up to you.
        </p>
      )}
    </Card>
  );
}
