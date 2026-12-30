import type {
  AirdropAlertKind,
  AirdropAlertsResponse,
  AirdropCategory,
  AirdropCost,
  AirdropPriority,
  AirdropRequirement,
  AirdropStatus,
  AirdropPointSource,
  AirdropTrackingBody,
  AirdropVenue,
  LinkKind,
  PlanCampaign,
  PostKind,
  AirdropSummary,
  TaskKind,
  TaskRepeat,
  TrackingState,
} from '@defigents/api-contract';

/** Airdrops (Fase 2, ADR 0037): labels and the small rules of the pages. */

export const STATUS_LABELS: Readonly<Record<AirdropStatus, string>> = {
  claim: 'Claim open',
  snapshot: 'Snapshot soon',
  farming: 'Farming',
  ended: 'Ended',
};

/** What a post of the channel is about, as the model read it (A2). */
export const POST_KIND_LABELS: Readonly<Record<PostKind, string>> = {
  new_airdrop: 'New airdrop',
  airdrop_update: 'Update',
  claim_or_tge: 'Claim or TGE',
  market_or_trading: 'Market',
  other: 'Other',
};

/** The list of the airdrops: a tab of Earn. A card's page and the curator's ones stay under `/airdrops`. */
export const AIRDROPS_HREF = '/earn?tab=airdrops';

/** A card opened. */
export const projectHref = (id: string): string => `/airdrops/project?id=${id}`;

/** A proposal of the inbox, opened for review. */
export const reviewHref = (id: string): string => `/airdrops/review?id=${id}`;

/** The campaigns a points plan can make volume for (Agents 6-2). */
export const CAMPAIGN_LABELS: Readonly<Record<PlanCampaign, string>> = {
  pacifica: 'Pacifica',
  arch: 'Arch',
  imperial: 'Imperial',
};

/** The order of the list: what needs doing now first. */
export const STATUS_ORDER: readonly AirdropStatus[] = ['claim', 'snapshot', 'farming', 'ended'];

export const STATUS_TONE: Readonly<Record<AirdropStatus, 'info' | 'warn' | 'neutral'>> = {
  claim: 'info',
  snapshot: 'warn',
  farming: 'neutral',
  ended: 'neutral',
};

export const CATEGORY_LABELS: Readonly<Record<AirdropCategory, string>> = {
  perp_dex: 'Perp DEX',
  dex_or_defi: 'DeFi',
  testnet: 'Testnet',
  quests: 'Quests',
  points_program: 'Points',
  node: 'Node',
  nft: 'NFT',
  wallet_or_app: 'App',
  other: 'Other',
};

export const COST_LABELS: Readonly<Record<AirdropCost, string>> = {
  free: 'Free',
  low: 'Low cost',
  medium: 'Medium cost',
  high: 'High cost',
};

export const VENUE_LABELS: Readonly<Record<AirdropVenue, string>> = {
  pacifica: 'Pacifica',
};

/** The points programs read by address (A10). */
export const POINT_SOURCE_LABELS: Readonly<Record<AirdropPointSource, string>> = {
  imperial: 'Imperial',
};

export const TRACKING_LABELS: Readonly<Record<TrackingState, string>> = {
  watching: 'Watching',
  farming: 'Farming',
  done: 'Done',
  skipped: 'Skipped',
};

export const REPEAT_LABELS: Readonly<Record<TaskRepeat, string>> = {
  once: 'Once',
  daily: 'Daily',
  weekly: 'Weekly',
};

/** A card tracked from the list: farmed, with nothing chosen yet. */
export const NEW_TRACKING: AirdropTrackingBody = {
  state: 'farming',
  walletIds: [],
  tasksDone: [],
  spentUsd: null,
  points: null,
  notes: null,
};

/** Our judgement of a card (A8). */
export const PRIORITY_LABELS: Readonly<Record<AirdropPriority, string>> = {
  high: 'Top pick',
  medium: 'Worth it',
  watch: 'Watch',
};

export const PRIORITY_TONE: Readonly<Record<AirdropPriority, 'info' | 'neutral'>> = {
  high: 'info',
  medium: 'info',
  watch: 'neutral',
};

export const REQUIREMENT_LABELS: Readonly<Record<AirdropRequirement, string>> = {
  wallet: 'Wallet',
  email: 'Email',
  x: 'X account',
  discord: 'Discord',
  telegram: 'Telegram',
  kyc: 'KYC',
  phone: 'Phone number',
  invite_code: 'Invite code',
};

/** How a task is done: many airdrops are farmed off chain (A8). */
export const TASK_KIND_LABELS: Readonly<Record<TaskKind, string>> = {
  onchain: 'On chain',
  account: 'On the site',
  social: 'Social',
  quest: 'Quest',
  testnet: 'Testnet',
  node: 'Node',
  deposit: 'Deposit',
  trading: 'Trading',
  referral: 'Referral',
  other: 'Other',
};

export const LINK_KIND_LABELS: Readonly<Record<LinkKind, string>> = {
  website: 'Website',
  app: 'App',
  docs: 'Docs',
  x: 'X',
  discord: 'Discord',
  telegram: 'Telegram',
  source: 'Source',
  other: 'Other',
};

/** Where a card's logo is served (A8); the version changes with the logo, so it is cached for good. */
export const logoUrl = (projectId: string, version: string): string =>
  `/api/airdrops/${projectId}/logo?v=${encodeURIComponent(version)}`;

const DAY_MS = 86_400_000;

/** Whole days from today (UTC) to a day `2026-12-20`; negative when past. */
export function daysUntil(date: string, now: Date): number {
  const today = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
  return Math.round((Date.parse(`${date}T00:00:00Z`) - today) / DAY_MS);
}

/** "today", "tomorrow", "in 5 days", "3 days ago". */
export function relativeDay(date: string, now: Date): string {
  const days = daysUntil(date, now);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  return days > 0 ? `in ${String(days)} days` : `${String(-days)} days ago`;
}

const dayFormat = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

/** A day as written in a deadline ("Dec 20, 2026"), whatever the time zone. */
export function formatDeadlineDay(date: string): string {
  return dayFormat.format(new Date(`${date}T00:00:00Z`));
}

/** The cards in the order of the list, grouped by status; empty groups left out. */
export function groupByStatus(projects: readonly AirdropSummary[]): [AirdropStatus, AirdropSummary[]][] {
  const groups = Map.groupBy(projects, (p) => p.status);
  return STATUS_ORDER.flatMap((status) => {
    const group = groups.get(status);
    return group ? [[status, group] as [AirdropStatus, AirdropSummary[]]] : [];
  });
}

export interface Sections {
  /** The cards the workspace tracks and did not skip. */
  readonly mine: AirdropSummary[];
  /** The cards still open that it does not track, grouped by status. */
  readonly opportunities: [AirdropStatus, AirdropSummary[]][];
  /** Ended or skipped: kept for the record. */
  readonly past: AirdropSummary[];
}

/** The page's sections (A7), each in the order of the list. */
export function sectionsOf(projects: readonly AirdropSummary[]): Sections {
  const mine = projects.filter((p) => p.tracking !== null && p.tracking !== 'skipped');
  const past = projects.filter((p) => p.tracking === 'skipped' || (p.tracking === null && p.status === 'ended'));
  const open = projects.filter((p) => p.tracking === null && p.status !== 'ended');
  return { mine, opportunities: groupByStatus(open), past };
}

/** A list typed in one field ("Solana, Arbitrum"): trimmed, without empties or repeats. */
export function splitList(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[,\n]/)
        .map((item) => item.trim())
        .filter((item) => item !== ''),
    ),
  ];
}

const SUFFIX_ZEROS: Readonly<Record<string, number>> = { '': 0, k: 3, m: 6, b: 9 };
const USD_TEXT = /^(\d+)(?:\.(\d+))?([kmb]?)$/;

function withoutTrailingZeros(digits: string): string {
  let end = digits.length;
  while (end > 0 && digits[end - 1] === '0') end--;
  return digits.slice(0, end);
}

/** A dollar amount typed with separators or a suffix ("12.5M", "$3,000,000") as an exact decimal; null if unreadable. */
export function parseUsd(text: string): string | null {
  const match = USD_TEXT.exec(text.replaceAll(/[\s,$]/g, '').toLowerCase());
  if (!match) return null;
  const [, whole = '', fraction = '', suffix = ''] = match;
  const zeros = SUFFIX_ZEROS[suffix] ?? 0;
  const integer = (whole + fraction.padEnd(zeros, '0').slice(0, zeros)).replace(/^0+(?=\d)/, '');
  const rest = withoutTrailingZeros(fraction.slice(zeros));
  return rest === '' ? integer : `${integer}.${rest}`;
}

/** The funds of the rounds that say how much, added up for display; null when none does. */
export function raisedTotal(raises: readonly { readonly amountUsd: string | null }[]): string | null {
  const amounts = raises.flatMap((r) => (r.amountUsd === null ? [] : [Number(r.amountUsd)]));
  return amounts.length === 0 ? null : String(amounts.reduce((sum, amount) => sum + amount, 0));
}

const MONTH_MS = 30.44 * 86_400_000;

const plural = (n: number, unit: string): string => `${String(n)} ${unit}${n === 1 ? '' : 's'}`;

/** How long a project is around: "under a week", "3 weeks", "5 months", "2 years 3 months". */
export function ageLabel(since: string, now: Date): string {
  const elapsed = now.getTime() - Date.parse(since);
  const months = Math.floor(elapsed / MONTH_MS);
  if (months < 1) {
    const weeks = Math.floor(elapsed / (7 * 86_400_000));
    return weeks < 1 ? 'under a week' : plural(weeks, 'week');
  }
  if (months < 12) return plural(months, 'month');
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return rest === 0 ? plural(years, 'year') : `${plural(years, 'year')} ${plural(rest, 'month')}`;
}

/** A project farmed and not used for this many days gets a reminder (A4). */
export const IDLE_DAYS = 7;

/** Whole days since a moment. */
export function daysSince(iso: string, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / 86_400_000));
}

/**
 * Days since the workspace's wallets last used a project it farms, when that is IDLE_DAYS or more:
 * the reminder "not used for N days". Null otherwise, or when its activity is not known.
 */
export function idleDays(tracking: TrackingState | null, lastActivityAt: string | null, now: Date): number | null {
  if (tracking !== 'farming' || lastActivityAt === null) return null;
  const days = daysSince(lastActivityAt, now);
  return days >= IDLE_DAYS ? days : null;
}

/** What an alert is about (A6), as its badge says it. */
export const ALERT_LABELS: Readonly<Record<AirdropAlertKind, string>> = {
  claim: 'Claim open',
  snapshot: 'Snapshot soon',
  deadline: 'Deadline',
};

/** Merkl's page of an address, where its rewards are claimed with the wallet. */
export const merklClaimUrl = (address: string): string => `https://app.merkl.xyz/users/${address}`;

/** Rewards below this, all together, are not worth an alert. */
const REWARDS_WORTH_USD = 1;

/** Whether the home shows the alerts: an alert open, or rewards worth claiming. */
export function alertsWorthShowing(data: AirdropAlertsResponse): boolean {
  return data.alerts.length > 0 || Number(data.rewardsValueUsd) >= REWARDS_WORTH_USD;
}
