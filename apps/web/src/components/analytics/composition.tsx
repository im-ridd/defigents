'use client';

import type { CompositionResponse } from '@defigents/api-contract';
import type { JSX } from 'react';
import { SplitBar, type SplitPart } from '@/components/split-bar.tsx';
import { Facts, Section } from '@/components/ui.tsx';
import { CATEGORY_LABEL, PLACE_LABEL } from '@/lib/analytics.ts';
import { formatPercent } from '@/lib/format.ts';
import type { Money } from '@/lib/money.tsx';
import { PART_FILLS } from '@/lib/theme.ts';

const partsOf = (
  parts: readonly { readonly key: string; readonly label: string; readonly valueUsd: string; readonly share: string }[],
): SplitPart[] =>
  parts.map((part, index) => ({
    key: part.key,
    label: part.label,
    valueUsd: Number(part.valueUsd),
    share: Number(part.share),
    fill: PART_FILLS[index % PART_FILLS.length] ?? PART_FILLS[0],
  }));

/** How the portfolio is made: how concentrated, how much in dollars and in Earn, of what and where. */
export function Composition({ data, money }: Readonly<{ data: CompositionResponse; money: Money }>): JSX.Element {
  const top = data.coins[0];
  const stable = data.categories.find((c) => c.category === 'stablecoins');
  return (
    <>
      <Section title="Composition">
        <Facts
          rows={[
            {
              label: 'Largest coin',
              value: top ? `${top.name} · ${formatPercent(top.share)}` : 'No coins yet',
              ...(top ? { hint: money.format(top.valueUsd) } : {}),
            },
            { label: 'Top five', value: formatPercent(data.concentration.top5), hint: 'Of the total' },
            {
              label: 'Diversification',
              value: `${data.concentration.effectiveCoins} coins`,
              hint: 'Your mix counts like this many coins of the same weight',
            },
            { label: 'Stablecoins', value: formatPercent(stable?.share ?? '0') },
            {
              label: 'At work in Earn',
              value: formatPercent(data.earning.share),
              hint: 'Staking, delegations, lending, liquidity',
            },
          ]}
        />
      </Section>
      <Section title="Kinds of coin">
        <SplitBar
          label="Kinds of coin"
          parts={partsOf(data.categories.map((c) => ({ ...c, key: c.category, label: CATEGORY_LABEL[c.category] })))}
        />
      </Section>
      <Section title="Where">
        <SplitBar
          label="Where"
          parts={partsOf(data.places.map((p) => ({ ...p, key: p.place, label: PLACE_LABEL[p.place] })))}
        />
      </Section>
    </>
  );
}
