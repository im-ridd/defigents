'use client';

import type { DepositSwapRouteView, OwnSwapsResponse } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { valueOf } from '@/components/agents/swap-parts.tsx';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button, Field } from '@/components/ui.tsx';
import { fromBaseUnits, toBaseUnits } from '@/lib/agents-send.ts';
import { api } from '@/lib/api.ts';
import { amountOf, marketGap } from '@/lib/deposit-swap.ts';
import { formatUsdFine } from '@/lib/format.ts';
import { refillCost, refillProblem, refillWarning, type Refill } from '@/lib/own-swaps.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { DETAILS, Row } from './quote-parts.tsx';
import { useQuote, type Quoted } from './use-quote.ts';

/** What would come back, or why nothing can be told yet. */
function Offer({
  refill: { into },
  usd,
  route,
  quoted,
}: Readonly<{
  refill: Refill;
  usd: string | null;
  route: DepositSwapRouteView | undefined;
  quoted: Quoted;
}>): JSX.Element {
  if (quoted.error !== undefined) return <Alert tone="error">{errorMessage(quoted.error)}</Alert>;
  if (quoted.quote === undefined) return <p className="text-sm text-zinc-500">Asking…</p>;
  if (route === undefined) {
    return <Alert tone="warning">Nobody swaps this right now. With a small amount, the network costs too much.</Alert>;
  }
  const { cost } = route;
  const warning = refillWarning(cost);
  return (
    <>
      <dl className={DETAILS}>
        {usd === null ? null : <Row label="Worth">{formatUsdFine(usd)}</Row>}
        <Row label="Comes back about">
          {amountOf(route.expectedBuy, into)}
          <span className="block text-xs text-zinc-500">at least {amountOf(route.minBuy, into)}</span>
        </Row>
        <Row label="Costs">
          {cost === null ? 'Unknown' : refillCost(cost, usd)}
          {cost === null ? null : <span className="block text-xs text-zinc-500">{marketGap(cost)}, all costs in</span>}
        </Row>
      </dl>
      {warning === null ? null : <Alert tone="warning">{warning}</Alert>}
    </>
  );
}

/** The tokens the gas wallet gathered, swapped for the coin that pays the gas: when the operator says so. */
export function RefillGasSheet({
  refill,
  limits,
  onStarted,
  onClose,
}: Readonly<{
  refill: Refill;
  limits: OwnSwapsResponse['limits'];
  onStarted: () => void;
  onClose: () => void;
}>): JSX.Element {
  const { tenant } = useSession();
  const { asset, symbol, network, decimals, held, into } = refill;
  const [typed, setTyped] = useState(() => fromBaseUnits(held, decimals));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const amount = toBaseUnits(typed, decimals);
  const asked = amount !== null && BigInt(amount) <= BigInt(held);
  const quoted = useQuote(asked ? { sell: asset, buy: into.asset, amount, withFee: false } : null);
  const { quote } = quoted;
  const usd = amount && valueOf(fromBaseUnits(amount, decimals), quote?.sellPriceUsd ?? null);
  const problem = refillProblem(refill, amount, usd, limits);
  // Only the routes we sign start from a wallet of ours.
  const route = quote?.routes.find(({ signed, opens }) => signed && opens);
  const start = async (tenantId: string, sold: string, { provider, expectedBuy }: DepositSwapRouteView) => {
    setBusy(true);
    setFailure(undefined);
    try {
      await withReauth(() => api.refillSwapGas(tenantId, { provider, sell: asset, amount: sold, expectedBuy }));
      onStarted();
    } catch (error) {
      setFailure(error);
      setBusy(false);
      quoted.askAgain();
    }
  };
  return (
    <Sheet open onClose={onClose} title={`Turn ${symbol} into ${into.symbol}`}>
      <form
        className="space-y-4"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          if (tenant && amount !== null && route && problem === null) void start(tenant.id, amount, route);
        }}
      >
        <Field
          label={`${symbol} of the gas wallet, on ${network}`}
          hint={`It holds ${fromBaseUnits(held, decimals)} ${symbol}.`}
          inputMode="decimal"
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
        />
        {problem === null ? null : <Alert tone="warning">{problem}</Alert>}
        {asked ? <Offer refill={refill} usd={usd} route={route} quoted={quoted} /> : null}
        <p className="text-xs text-zinc-400">
          The {into.symbol} goes back to the gas wallet, with a little {symbol}: the gas of this swap, left out as in
          any other. If no price reaches the least shown here, all the {symbol} comes back.
        </p>
        {failure === undefined ? null : <Alert tone="error">{errorMessage(failure)}</Alert>}
        <Button
          type="submit"
          className="w-full"
          busy={busy}
          disabled={!tenant || route === undefined || problem !== null}
        >
          Turn into {into.symbol}
        </Button>
      </form>
    </Sheet>
  );
}
