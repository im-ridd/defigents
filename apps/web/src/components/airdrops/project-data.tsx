import type { AirdropFactsView, AirdropHackView, AirdropRaiseView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { ageLabel, raisedTotal } from '@/lib/airdrops.ts';
import { formatAgo, formatMonth, formatPercent, formatUsd, formatUsdFine } from '@/lib/format.ts';
import { External, Part, Row, RowList, Under } from './rows.tsx';

function Token({ token }: Readonly<{ token: AirdropFactsView['token'] }>): JSX.Element {
  if (token === null) return <span className="text-sub">Not launched</span>;
  return (
    <span>
      <External href={token.url}>{token.symbol ?? token.coingeckoId}</External>
      {token.priceUsd === null ? null : <span> · {formatUsdFine(token.priceUsd)}</span>}
      {token.marketCapUsd === null ? null : <Under>Market cap {formatUsd(token.marketCapUsd, true)}</Under>}
    </span>
  );
}

function Tvl({ facts }: Readonly<{ facts: AirdropFactsView }>): JSX.Element {
  const change = facts.tvlChange30d;
  const tone = change !== null && Number(change) < 0 ? 'text-loss' : 'text-gain';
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
              <span className="min-w-0 text-ink">{r.round ?? 'Round'}</span>
              <span className="shrink-0 text-ink">{r.amountUsd === null ? '—' : formatUsd(r.amountUsd, true)}</span>
            </span>
            <Under>
              {formatMonth(r.date)}
              {r.valuationUsd === null ? '' : ` · valued ${formatUsd(r.valuationUsd, true)}`}
              {investors.length > 0 ? ` · ${investors.join(', ')}` : ''}
            </Under>
          </li>
        );
      })}
    </ul>
  );
}

function Hacks({ hacks }: Readonly<{ hacks: readonly AirdropHackView[] }>): JSX.Element {
  if (hacks.length === 0) return <span>None recorded</span>;
  return (
    <ul className="space-y-1 text-loss">
      {hacks.toReversed().map((h) => (
        <li key={h.date}>
          {formatMonth(h.date)} · {h.lostUsd === null ? 'amount unknown' : `${formatUsd(h.lostUsd, true)} lost`}
          {h.returnedUsd !== null && Number(h.returnedUsd) > 0 ? (
            <span className="block text-xs text-sub">{formatUsd(h.returnedUsd, true)} returned</span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function Source({ facts, now }: Readonly<{ facts: AirdropFactsView; now: Date }>): JSX.Element {
  const { defillama } = facts;
  return (
    <p className="mt-3 text-xs text-mute">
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
    <Part title="Project data">
      <p className="text-sm text-sub">
        Not found on DefiLlama by its name. Set its DefiLlama or CoinGecko id in Edit card.
      </p>
    </Part>
  );
}

/** Public facts about the project (Fase 2 A3): token, TVL, age, funding rounds and hacks, from DefiLlama. */
export function ProjectData({ facts, now }: Readonly<{ facts: AirdropFactsView; now: Date }>): JSX.Element {
  const raised = raisedTotal(facts.raises);
  return (
    <Part title="Project data">
      <RowList>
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
            <Under>since {formatMonth(facts.since)}</Under>
          </Row>
        )}
        {raised === null ? null : <Row label="Raised">{formatUsd(raised, true)}</Row>}
        {facts.raises.length > 0 ? <Rounds raises={facts.raises} /> : null}
        {facts.defillama === null ? null : (
          <Row label="Hacks">
            <Hacks hacks={facts.hacks} />
          </Row>
        )}
      </RowList>
      <Source facts={facts} now={now} />
    </Part>
  );
}
