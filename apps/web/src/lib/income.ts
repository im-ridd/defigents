import type { EarnSource } from '@defigents/api-contract';

/** Income types (Fase 3, block 3d): content rewards of Steem/Hive are not income here. */
const TYPE_LABEL: Readonly<Record<string, string>> = {
  delegation: 'Delegation rewards',
  producer: 'Witness rewards',
  interest: 'Savings interest',
  staking: 'Staking rewards',
};

/** "Delegation rewards from @cur8", "Savings interest". */
export function incomeLabel(source: Pick<EarnSource, 'type' | 'counterparty'>): string {
  const label = TYPE_LABEL[source.type] ?? source.type;
  return source.counterparty === null ? label : `${label} from @${source.counterparty}`;
}

export const incomeKey = (source: Pick<EarnSource, 'chainId' | 'type' | 'counterparty'>): string =>
  `${source.chainId}|${source.type}|${source.counterparty ?? ''}`;
