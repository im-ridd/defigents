import type { HistoryResponse } from '@defigents/api-contract';
import { formatAmount, formatUsd } from './format.ts';

type Reason = HistoryResponse['rebuilt']['reasons'][number];

/** A dollar value as shown (dollars, or the currency chosen on the total). */
type Format = (usd: string) => string;

const gapList = (assets: Reason['assets'], format: Format): string =>
  new Intl.ListFormat('en-US').format(
    assets.map((a) => `${formatAmount(a.amount.replace(/^-/, ''))} ${a.symbol ?? ''} (${format(a.valueUsd)})`),
  );

const inDollars: Format = (usd) => formatUsd(usd);

/** Why a network's earlier values are approximate, in words, with what exactly does not add up. */
export function reasonText(r: Reason, format: Format = inDollars): string {
  if (r.reason === 'no-history') {
    return `${r.chainName}: no transaction history is read on this network, so its value starts on the first day its balance was read.`;
  }
  const more = r.assets.filter((a) => !a.amount.startsWith('-'));
  const less = r.assets.filter((a) => a.amount.startsWith('-'));
  const parts: string[] = [];
  if (more.length > 0) {
    parts.push(
      `the balance held ${gapList(more, format)} more than the transactions add up to: it came in without a transaction that can be read (staking or vote rewards, airdrops, or a transaction the provider does not list)`,
    );
  }
  if (less.length > 0) {
    parts.push(
      `the balance held ${gapList(less, format)} less than the transactions add up to: it left without a transaction that can be read`,
    );
  }
  const lead = r.reason === 'incomplete' ? 'some old transactions could not be read entirely' : '';
  const body = [lead, ...parts].filter((p) => p !== '').join('; ');
  return `${r.chainName}: ${body}.`;
}
