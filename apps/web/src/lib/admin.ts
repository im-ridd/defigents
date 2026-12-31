import type {
  OperatorBackupsResponse,
  OperatorScansResponse,
  OperatorSignerResponse,
  OperatorSystemResponse,
  OperatorWallet,
} from '@defigents/api-contract';
import { plural } from './format.ts';

/** What the operator page says and in which order: the trouble first. Pure. */

export type Job = OperatorSystemResponse['jobs'][number];
export type Provider = OperatorSystemResponse['providers'][number];

/** What each kind of job does, in words. */
const JOB_LABEL: Readonly<Record<string, string>> = {
  'plan-snapshots': 'Plan the balance readings',
  'snapshot-wallet': 'Balances of a wallet',
  'refresh-prices': 'Prices',
  'refresh-workspace': 'Refresh button',
  'check-exchange': 'Exchange key check',
  'plan-history': 'Plan the history steps',
  'sync-history': 'History step of a wallet',
  'backfill-prices': 'Past prices',
  'refresh-yields': 'Pool yields',
  'refresh-protocols': 'Protocols and hacks',
  'refresh-candles': 'Price candles',
  'refresh-live-candles': 'Live candles',
  'refresh-campaigns': 'Merkl campaigns',
  'refresh-pool-links': 'Pool deposit pages',
  'read-followed-positions': 'Followed traders: positions',
  'read-followed-fills': 'Followed traders: moves',
  'read-followed-curves': 'Followed traders: PnL curves',
  'refresh-trader-candidates': 'Trader leaderboard',
  'analyze-trader-candidates': 'Trader analysis',
  'read-top-positioning': 'Top traders positioning',
  'read-market-fast': 'Market: Hyperliquid',
  'read-market-hourly': 'Market: crowd, sentiment, macro',
  'record-market-signals': 'Market signals',
  'refresh-smart-money-lists': 'Nansen smart money lists',
  'discover-followed-chains': 'Followed wallets: EVM networks',
  'read-followed-evm-moves': 'Followed wallets: EVM moves',
  'read-followed-evm-balances': 'Followed wallets: EVM balances',
  'resolve-name': 'Name lookup',
  'accounts-exist': 'Account lookup',
  'find-trade-ideas': 'Trade ideas',
  'record-swap-quotes': 'Swap price comparison',
  'refresh-swap-coins': 'Swap coins',
  'read-airdrop-channel': 'Airdrops: channel posts',
  'refresh-airdrop-facts': 'Airdrops: project data',
  'refresh-airdrop-points': 'Airdrops: points',
  'refresh-airdrop-rewards': 'Airdrops: rewards on Merkl',
  'refresh-airdrop-venues': 'Airdrops: my trading',
  'refresh-funding-history': 'Funding history',
  'refresh-market-candles': 'Market candles',
  'run-backtest': 'Backtest',
};

export const jobLabel = (job: string): string => JOB_LABEL[job] ?? job;

const failed = (job: Job): boolean => job.lastOk === false;

/** The failed ones first, each group in the order given. */
export function sortedJobs(jobs: readonly Job[]): Job[] {
  return jobs.toSorted((a, b) => Number(failed(b)) - Number(failed(a)));
}

/** Services with something to say first (paused, failing, busiest); the ones not called yet apart. */
export function sortedProviders(providers: readonly Provider[]): { used: Provider[]; idle: Provider[] } {
  const trouble = (p: Provider): number => (p.breaker === 'closed' ? 0 : 2) + (p.failures > 0 ? 1 : 0);
  const used = providers
    .filter((p) => p.calls > 0 || p.breaker !== 'closed')
    .toSorted((a, b) => trouble(b) - trouble(a) || b.calls - a.calls);
  return { used, idle: providers.filter((p) => !used.includes(p)) };
}

export const failingChains = (wallets: readonly OperatorWallet[]): number =>
  wallets.flatMap((w) => w.chains).filter((c) => c.state === 'failing').length;

/** Something the operator has to look at. */
export interface Attention {
  readonly key: string;
  readonly what: string;
  readonly why: string;
  /** Things stand still because of it; otherwise it can wait. */
  readonly urgent: boolean;
}

export interface AdminData {
  readonly signer: OperatorSignerResponse | undefined;
  readonly system: OperatorSystemResponse | undefined;
  readonly backups: OperatorBackupsResponse | undefined;
  readonly scans: OperatorScansResponse | undefined;
}

const SIGNER: Readonly<Record<OperatorSignerResponse['state'], Omit<Attention, 'key'> | null>> = {
  unlocked: null,
  uninitialized: { what: 'The signer is not set up', why: 'Managed wallets cannot be used yet.', urgent: false },
  locked: { what: 'The signer is locked', why: 'Every managed wallet is paused until you unlock it.', urgent: true },
  unavailable: {
    what: 'The signer does not answer',
    why: 'No managed wallet can sign: check its container.',
    urgent: true,
  },
};

function signerTrouble(signer: OperatorSignerResponse | undefined): Attention[] {
  const trouble = signer === undefined ? null : SIGNER[signer.state];
  return trouble === null ? [] : [{ key: 'signer', ...trouble }];
}

function systemTrouble(system: OperatorSystemResponse | undefined): Attention[] {
  if (system === undefined) return [];
  const jobs = system.jobs.filter(failed);
  const paused = system.providers.filter((p) => p.breaker !== 'closed');
  return [
    ...(system.worker === null
      ? [{ key: 'worker', what: 'The worker does not report', why: 'Nothing is read or updated.', urgent: true }]
      : []),
    ...(jobs.length === 0
      ? []
      : [
          {
            key: 'jobs',
            what: `${plural(jobs.length, 'job')} failed at the last run`,
            why: jobs.map((j) => jobLabel(j.job)).join(', '),
            urgent: false,
          },
        ]),
    ...(paused.length === 0
      ? []
      : [
          {
            key: 'services',
            what: `${plural(paused.length, 'external service')} paused after too many failures`,
            why: paused.map((p) => p.service).join(', '),
            urgent: false,
          },
        ]),
  ];
}

function backupTrouble(backups: OperatorBackupsResponse | undefined): Attention[] {
  if (backups?.status === 'stale') {
    return [
      { key: 'backups', what: 'The database backup is late', why: 'The nightly job did not run.', urgent: false },
    ];
  }
  if (backups?.status === 'missing') {
    return [{ key: 'backups', what: 'No database backup yet', why: 'The nightly job is not set up.', urgent: false }];
  }
  return [];
}

function scanTrouble(scans: OperatorScansResponse | undefined): Attention[] {
  const failing = failingChains(scans?.wallets ?? []);
  if (failing === 0) return [];
  return [
    {
      key: 'scans',
      what: `${plural(failing, 'network')} not read at the last history step`,
      why: 'Open the workspaces under Scans to see which ones.',
      urgent: false,
    },
  ];
}

/** What needs the operator now, the urgent first; what was not read yet says nothing. */
export function attentionOf({ signer, system, backups, scans }: AdminData): Attention[] {
  return [
    ...signerTrouble(signer),
    ...systemTrouble(system),
    ...backupTrouble(backups),
    ...scanTrouble(scans),
  ].toSorted((a, b) => Number(b.urgent) - Number(a.urgent));
}
