import type { AirdropFactsView, AirdropHackView, AirdropRaiseView } from '@defigents/api-contract';
import type { JSX, ReactNode } from 'react';
import { Card } from '@/components/ui.tsx';
import { ageLabel, raisedTotal } from '@/lib/airdrops.ts';
import { formatAgo, formatMonth, formatPercent, formatUsd, formatUsdFine } from '@/lib/format.ts';

function Row({ label, children }: Readonly<{ label: string; children: ReactNode }>): JSX.Element {
  return (
    <div className="flex justify-between gap-3 py-2">
      <dt className="shrink-0 text-zinc-400">{label}</dt>
      <dd className="min-w-0 text-right break-words text-zinc-100">{children}</dd>
    </div>
  );
}

function External({ href, children }: Readonly<{ href: string; children: ReactNode }>): JSX.Element {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-emerald-300 hover:underline">
      {children}
    </a>
  );
}

function Token({ token }: Readonly<{ token: AirdropFactsView['token'] }>): JSX.Element {
  if (token === null) return <span className="text-zinc-400">Not launched</span>;
  return (
    <span>
      <External href={token.url}>{token.symbol ?? token.coingeckoId}</External>
      {token.priceUsd === null ? null : <span> · {formatUsdFine(token.priceUsd)}</span>}
      {token.marketCapUsd === null ? null : (
        <span className="block text-xs text-zinc-500">Market cap {formatUsd(token.marketCapUsd, true)}</span>
      )}
    </span>
  );
}

function Tvl({ facts }: Readonly<{ facts: AirdropFactsView }>): JSX.Element {
  const change = facts.tvlChange30d;
  const tone = change !== null && Number(change) < 0 ? 'text-red-300' : 'text-emerald-300';
  return (
    <span>
      {formatUsd(facts.tvlUsd, true)}
      {change === null ? null : (
        <span className={`block text-xs ${tone}`}>
          {Number(change) > 0 ? '+' : ''}
          {formatPercent(change)} in 30 days
        </span>
      )}
    </span>
  );
}

function Rounds({ raises }: Readonly<{ raises: readonly AirdropRaiseView[] }>): JSX.Element {
  return (
    <ul className="space-y-2 py-2">
      {raises.toReversed().map((r) => {
        const investors = [...r.leadInvestors, ...r.otherInvestors];
        return (
          <li key={`${r.date}-${r.round ?? ''}`}>
            <span className="flex justify-between gap-3">
              <span className="min-w-0 text-zinc-100">{r.round ?? 'Round'}</span>
              <span className="shrink-0 text-zinc-100">
                {r.amountUsd === null ? '—' : formatUsd(r.amountUsd, true)}
              </span>
            </span>
            <span className="block text-xs text-zinc-500">
              {formatMonth(r.date)}
              {r.valuationUsd === null ? '' : ` · valued ${formatUsd(r.valuationUsd, true)}`}
              {investors.length > 0 ? ` · ${investors.join(', ')}` : ''}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Hacks({ hacks }: Readonly<{ hacks: readonly AirdropHackView[] }>): JSX.Element {
  if (hacks.length === 0) return <span className="text-emerald-300">None recorded</span>;
  return (
    <ul className="space-y-1 text-red-200">
      {hacks.toReversed().map((h) => (
        <li key={h.date}>
          {formatMonth(h.date)} · {h.lostUsd === null ? 'amount unknown' : `${formatUsd(h.lostUsd, true)} lost`}
          {h.returnedUsd !== null && Number(h.returnedUsd) > 0 ? (
            <span className="block text-xs text-zinc-400">{formatUsd(h.returnedUsd, true)} returned</span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function Source({ facts, now }: Readonly<{ facts: AirdropFactsView; now: Date }>): JSX.Element {
  const { defillama } = facts;
  return (
    <p className="mt-3 text-xs text-zinc-500">
      {defillama === null ? (
        'Token price from DefiLlama'
      ) : (
        <>
          From <External href={defillama.url}>DefiLlama</External>
          {defillama.matchedBy === 'name' ? ` (found by name: ${defillama.name})` : ''}
        </>
      )}
      {` · updated ${formatAgo(facts.checkedAt, now.getTime())}`}
    </p>
  );
}

/** For the curator, when nothing is known about the project: how to link the card. */
export function ProjectDataMissing(): JSX.Element {
  return (
    <Card title="Project data">
      <p className="text-sm text-zinc-400">
        Not found on DefiLlama by its name. Set its DefiLlama or CoinGecko id in Edit card.
      </p>
    </Card>
  );
}

/** Public facts about the project (Fase 2 A3): token, TVL, age, funding rounds and hacks, from DefiLlama. */
export function ProjectData({ facts, now }: Readonly<{ facts: AirdropFactsView; now: Date }>): JSX.Element {
  const raised = raisedTotal(facts.raises);
  return (
    <Card title="Project data">
      <dl className="divide-y divide-zinc-800 text-sm">
        <Row label="Token">
          <Token token={facts.token} />
        </Row>
        {facts.tvlUsd === null ? null : (
          <Row label="TVL">
            <Tvl facts={facts} />
          </Row>
        )}
        {facts.since === null ? null : (
          <Row label="Around for">
            {ageLabel(facts.since, now)}
            <span className="block text-xs text-zinc-500">since {formatMonth(facts.since)}</span>
          </Row>
        )}
        {raised === null ? null : <Row label="Raised">{formatUsd(raised, true)}</Row>}
        {facts.raises.length > 0 ? <Rounds raises={facts.raises} /> : null}
        {facts.defillama === null ? null : (
          <Row label="Hacks">
            <Hacks hacks={facts.hacks} />
          </Row>
        )}
      </dl>
      <Source facts={facts} now={now} />
    </Card>
  );
}
