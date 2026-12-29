import { swapServiceName } from '../deposit-swaps/coins.ts';
import { SWAP_OUTAGES_TO_PAUSE, SWAP_PAUSE_MINUTES } from '../deposit-swaps/outages.ts';
import { depositSwapLines, type DepositSwapAlert } from './deposit-swap-alert.ts';
import { fundsLines, type WalletFundsAlert } from './funds-alert.ts';
import { escapeHtml } from './html.ts';
import { ideaLines, ideaPath, type TradeIdeaAlert } from './idea-alert.ts';
import { paperLines, type PaperAlert } from './paper-alerts.ts';
import { isVenueAccountAlert, venueAccountLines, type VenueAccountAlert } from './trading-alerts.ts';

/**
 * Alerts outside the app (ADR 0043): what happened, as a kind and a few facts. Producers raise them
 * in the same transaction as the fact; the worker renders them in English and sends them. Facts are
 * names and amounts, never addresses or keys: the messages pass through the chat service.
 */

/**
 * Groups the user can switch off: `swap` for the swaps with a deposit address; `paper` for what moves no funds (simulated bots, the Lab's trials);
 * `ideas` for the trades it suggests; `operator` reaches only the platform's own account.
 */
export const ALERT_CATEGORIES = ['agents', 'swap', 'paper', 'ideas', 'operator'] as const;
export type AlertCategory = (typeof ALERT_CATEGORIES)[number];

export type TransferOutcome = 'confirmed' | 'failed' | 'dropped';

/** A transfer of a managed wallet reached its end on-chain (Agents 2). */
export interface TransferFinishedAlert {
  readonly kind: 'agents.transfer.finished';
  readonly data: {
    readonly outcome: TransferOutcome;
    readonly wallet: string;
    /** Exact, in whole units (already formatted from base units). */
    readonly amount: string;
    readonly symbol: string;
    readonly network: string;
  };
}

/** Where a pause or a resume was asked from. */
export type PauseChannel = 'app' | 'telegram';

/** Agents, or one managed wallet, was paused or resumed (ADR 0041): every member hears of it. */
export interface PauseChangedAlert {
  readonly kind: 'agents.pause.changed';
  readonly data: {
    readonly paused: boolean;
    readonly workspace: string;
    /** The managed wallet; null for "Pause all". */
    readonly wallet: string | null;
    readonly channel: PauseChannel;
  };
}

/**
 * Orders or trades on a managed wallet's venue account that the app did not place (ADR 0042): its
 * keys are used by someone else, so the engine paused the wallet.
 */
export interface ForeignTradingAlert {
  readonly kind: 'agents.trading.foreign';
  readonly data: {
    readonly wallet: string;
    readonly venue: string;
    readonly orders: number;
    readonly trades: number;
  };
}

/**
 * An order went out, no answer came and the venue does not list it, where such a lookup is not known
 * to be complete yet (ADR 0051): the order may still be there, so the engine paused the wallet.
 */
export interface UnansweredOrderAlert {
  readonly kind: 'agents.trading.unanswered';
  readonly data: {
    readonly wallet: string;
    readonly venue: string;
    readonly market: string;
    readonly side: 'buy' | 'sell';
    readonly size: string;
  };
}

/**
 * A flatten of a managed wallet ended (Agents 3-7b): every order cancelled and every position closed,
 * or given up with the reason. A flatten with nothing to close is not told.
 */
export interface TradingFlattenAlert {
  readonly kind: 'agents.trading.flatten';
  readonly data: {
    readonly wallet: string;
    readonly venue: string;
    readonly outcome: 'done' | 'failed';
    /** Positions closed. */
    readonly closed: number;
    readonly reason: string | null;
  };
}

/**
 * A position of a managed wallet is near its liquidation price (Agents 3-7b): first a warning, then
 * a reduction by the liquidation guard.
 */
export interface LiquidationAlert {
  readonly kind: 'agents.trading.liquidation';
  readonly data: {
    readonly wallet: string;
    readonly venue: string;
    /** `BTC`. */
    readonly market: string;
    readonly side: 'long' | 'short';
    /** How far the mark is from the liquidation price, in percent (`4.8`). */
    readonly distance: string;
    readonly liquidationPrice: string;
    /** The size the guard is closing now; null for the warning. */
    readonly reduced: string | null;
  };
}

/**
 * A stop's price was reached and its position is still open, on a venue whose stops may close nothing
 * (ADR 0057): the engine closes it at market, again and again until it is gone.
 */
export interface MissedStopAlert {
  readonly kind: 'agents.trading.stop-missed';
  readonly data: {
    readonly wallet: string;
    readonly venue: string;
    /** `BTC`. */
    readonly market: string;
    readonly side: 'long' | 'short';
    readonly size: string;
    /** The stop's price. */
    readonly trigger: string;
    /** An earlier close of the app did not work either. */
    readonly again: boolean;
  };
}

/**
 * The key the app trades with on a venue where keys expire (Arch, ADR 0060) could not be renewed: once
 * it is over, nothing can be closed or protected there from the app.
 */
export interface KeyRenewalAlert {
  readonly kind: 'agents.trading.key';
  readonly data: {
    readonly wallet: string;
    readonly venue: string;
    /** `Jan 26, 2027`. */
    readonly validUntil: string;
    readonly reason: string;
  };
}

/**
 * What happened to a live bot (Agents 4-7): started, stopped (with the kill switch or not), paused
 * (by the user, a flatten, a position it does not know), resumed, an error it cannot get past, a
 * loss limit reached, its mandate to renew (price band left, total used, expiry near).
 */
export type BotStage =
  | 'started'
  | 'stopped'
  | 'paused'
  | 'resumed'
  | 'error'
  | 'loss-limit'
  | 'mandate'
  | 'unknown-position'
  | 'skipped'
  | 'retired';

export interface BotAlert {
  readonly kind: 'agents.bot';
  readonly data: {
    readonly stage: BotStage;
    readonly wallet: string;
    /** `Trend following v1`. */
    readonly strategy: string;
    /** `BTC`. */
    readonly market: string;
    /** In words; null when the stage says it all. */
    readonly reason: string | null;
  };
}

/**
 * Where a swap stands: written (`placed`), its price reached (`triggered`), reached without a route at
 * the worst price (`missed`: it stays armed), or its end.
 */
export type SwapStage = 'placed' | 'triggered' | 'missed' | 'confirmed' | 'cancelled' | 'failed' | 'expired';

/** The synthetic order a swap is (Agents 3-9), in words: one priced token in units of the other. */
export interface SwapOrderFacts {
  readonly kind: 'limit-buy' | 'limit-sell' | 'stop-loss';
  readonly pricedSymbol: string;
  readonly otherSymbol: string;
  /** Exact decimals. */
  readonly trigger: string;
  /** The price seen when it was reached; null before. */
  readonly seen: string | null;
}

/**
 * A swap of a managed wallet (Agents 3-8): told when it is placed, so a swap nobody asked for is
 * noticed at once, and when it ends.
 */
export interface TradingSwapAlert {
  readonly kind: 'agents.trading.swap';
  readonly data: {
    readonly stage: SwapStage;
    readonly wallet: string;
    readonly network: string;
    /** Exact, in whole units. */
    readonly sold: string;
    readonly sellSymbol: string;
    /** The least it gives, in whole units. */
    readonly minimum: string;
    readonly buySymbol: string;
    /** Why it failed or expired; null otherwise. */
    readonly reason: string | null;
    /** A synthetic order; absent or null for a swap done at once. */
    readonly order?: SwapOrderFacts | null;
  };
}

/** Why the signer cannot sign (ADR 0041): every bot is stopped until the operator acts. */
export type SignerTrouble = 'locked' | 'uninitialized' | 'unreachable';

export interface SignerLockedAlert {
  readonly kind: 'operator.signer.locked';
  readonly data: { readonly state: SignerTrouble };
}

/** A job failed several times in a row. */
export interface JobFailingAlert {
  readonly kind: 'operator.job.failing';
  readonly data: { readonly job: string; readonly queue: string; readonly failures: number; readonly error: string };
}

/** A provider's budget for the day or the month is used up. */
export interface ProviderQuotaAlert {
  readonly kind: 'operator.provider.quota';
  readonly data: {
    readonly provider: string;
    readonly period: 'day' | 'month';
    readonly used: number;
    readonly limit: number;
  };
}

/** A provider of the Swap page failed several times in a row: it is left out for a while (ADR 0063). */
export interface SwapProviderPausedAlert {
  readonly kind: 'operator.swap.paused';
  /** `opening`: it still quotes, and makes no deposit address. */
  readonly data: { readonly provider: string; readonly opening: boolean };
}

/** The wallet that sends gas to the deposit addresses of ours is running out on a network (ADR 0063). */
export interface SwapGasAlert {
  readonly kind: 'operator.swap.gas';
  /** `empty`: a swap is already waiting for it. */
  readonly data: { readonly network: string; readonly empty: boolean };
}

/** The nightly database backup is late or was never made (ADR 0013, Agents 4-1). */
export interface BackupStaleAlert {
  readonly kind: 'operator.backup.stale';
  readonly data: {
    /** When the newest complete backup was taken; null when the server has none. */
    readonly lastAt: string | null;
    /** Whole hours since then; null with no backup. */
    readonly hours: number | null;
  };
}

export type Alert =
  | TransferFinishedAlert
  | WalletFundsAlert
  | PauseChangedAlert
  | ForeignTradingAlert
  | UnansweredOrderAlert
  | VenueAccountAlert
  | TradingFlattenAlert
  | LiquidationAlert
  | MissedStopAlert
  | KeyRenewalAlert
  | BotAlert
  | TradingSwapAlert
  | DepositSwapAlert
  | PaperAlert
  | TradeIdeaAlert
  | SignerLockedAlert
  | JobFailingAlert
  | ProviderQuotaAlert
  | SwapProviderPausedAlert
  | SwapGasAlert
  | BackupStaleAlert;
export type AlertKind = Alert['kind'];

export const ALERT_KINDS: readonly AlertKind[] = [
  'agents.transfer.finished',
  'agents.wallet.funds',
  'agents.pause.changed',
  'agents.trading.foreign',
  'agents.trading.unanswered',
  'agents.trading.order',
  'agents.trading.exits',
  'agents.trading.position',
  'agents.trading.ended',
  'agents.venue.move',
  'agents.trading.flatten',
  'agents.trading.liquidation',
  'agents.trading.stop-missed',
  'agents.trading.key',
  'agents.bot',
  'agents.trading.swap',
  'swap.progress',
  'paper.bot',
  'paper.trial',
  'ideas.new',
  'operator.signer.locked',
  'operator.job.failing',
  'operator.provider.quota',
  'operator.swap.paused',
  'operator.swap.gas',
  'operator.backup.stale',
];

/** The category of a kind: its first segment. */
export function alertCategory(kind: AlertKind): AlertCategory {
  return ALERT_CATEGORIES.find((category) => kind.startsWith(`${category}.`)) ?? 'agents';
}

export function isAlertCategory(value: string): value is AlertCategory {
  return (ALERT_CATEGORIES as readonly string[]).includes(value);
}

const TRANSFER_HEADLINES: Readonly<Record<TransferOutcome, string>> = {
  confirmed: '✅ Transfer confirmed',
  failed: '❌ Transfer failed on-chain (its network fee was spent)',
  dropped: '⚠️ Transfer dropped by the network (nothing was spent)',
};

const PERIODS = { day: 'daily', month: 'monthly' } as const;

const SIGNER_TROUBLE: Readonly<Record<SignerTrouble, readonly string[]>> = {
  locked: ['<b>🔒 The signer is locked</b>', 'Managed wallets cannot sign until you unlock it on the admin page.'],
  uninitialized: ['<b>🔐 The signer has no platform passphrase yet</b>', 'Choose it on the admin page.'],
  unreachable: ['<b>🔌 The signer does not answer</b>', 'Managed wallets cannot sign: check the signer service.'],
};

function backupLines({ hours }: BackupStaleAlert['data']): readonly string[] {
  if (hours === null) {
    return ['<b>🗄️ No database backup on the server</b>', 'Set up the nightly backup (docs/deploy.md, section 3).'];
  }
  return [
    `<b>🗄️ The last database backup is ${hours} hours old</b>`,
    'The nightly backup did not run: check /var/log/defigents-backup.log on the VPS.',
  ];
}

function pauseLines({ paused, workspace, wallet, channel }: PauseChangedAlert['data']): readonly string[] {
  const what = wallet === null ? 'Agents' : `Wallet ${escapeHtml(wallet)}`;
  const headline = paused ? `<b>⏸ ${what} paused</b>` : `<b>▶️ ${what} resumed</b>`;
  const from = channel === 'telegram' ? ' from Telegram' : '';
  return [headline, `In ${escapeHtml(workspace)}${from}.`];
}

function flattenLines({ wallet, venue, outcome, closed, reason }: TradingFlattenAlert['data']): readonly string[] {
  const e = escapeHtml;
  const positions = closed === 1 ? '1 position' : `${closed} positions`;
  if (outcome === 'done') {
    return [`<b>🧯 Wallet ${e(wallet)} is flat</b>`, `On ${e(venue)}: orders cancelled, ${positions} closed.`];
  }
  return [
    `<b>⚠️ Flatten of wallet ${e(wallet)} did not finish</b>`,
    `On ${e(venue)}: ${e(reason ?? 'positions are still open')}. Check the wallet and close what is left.`,
  ];
}

function liquidationLines(data: LiquidationAlert['data']): readonly string[] {
  const e = escapeHtml;
  const { wallet, venue, market, side, distance, liquidationPrice, reduced } = data;
  const position = `${side === 'long' ? 'Long' : 'Short'} ${e(market)} of wallet ${e(wallet)}`;
  const where = `On ${e(venue)}: ${e(distance)}% from the liquidation price (${e(liquidationPrice)}).`;
  if (reduced === null) return [`<b>⚠️ ${position} is near liquidation</b>`, where];
  return [`<b>🛟 ${position}: the guard is closing ${e(reduced)} ${e(market)}</b>`, where];
}

function missedStopLines(data: MissedStopAlert['data']): readonly string[] {
  const e = escapeHtml;
  const { wallet, venue, market, side, size, trigger, again } = data;
  const position = `${side === 'long' ? 'Long' : 'Short'} ${e(market)} of wallet ${e(wallet)}`;
  if (again) {
    return [
      `<b>🚨 ${position} is still open past its stop</b>`,
      `On ${e(venue)}: the app is trying again to close ${e(size)} ${e(market)} at market. Look at it, if you can.`,
    ];
  }
  return [
    `<b>🛟 ${position}: the stop did not close it</b>`,
    `On ${e(venue)}: the price passed the stop at ${e(trigger)}. The app is closing ${e(size)} ${e(market)} at market.`,
  ];
}

const BOT_HEADLINES: Readonly<Record<BotStage, string>> = {
  started: '🤖 Bot started',
  stopped: '⏹ Bot stopped',
  paused: '⏸ Bot paused',
  resumed: '▶️ Bot resumed',
  error: '⚠️ Bot in trouble',
  'loss-limit': '🛑 Bot loss limit reached',
  mandate: '🔏 Bot mandate to renew',
  'unknown-position': '🚨 Bot paused: a position it did not open',
  skipped: '⏭ Bot entry not sent',
  retired: '🗄 Bot on a retired strategy',
};

function botLines({ stage, wallet, strategy, market, reason }: BotAlert['data']): readonly string[] {
  const e = escapeHtml;
  const what = `${e(strategy)} on ${e(market)}, wallet ${e(wallet)}.`;
  return [`<b>${BOT_HEADLINES[stage]}</b>`, reason === null ? what : `${what} ${e(reason)}`];
}

const SWAP_HEADLINES: Readonly<Record<SwapStage, string>> = {
  placed: '🔁 New swap',
  triggered: '🎯 Swap order reached',
  missed: '⏸ Swap order reached, not swapped',
  confirmed: '✅ Swap confirmed',
  cancelled: '🚫 Swap cancelled',
  failed: '❌ Swap failed',
  expired: '⌛ Swap not done in time',
};

const ORDER_NAMES: Readonly<Record<SwapOrderFacts['kind'], string>> = {
  'limit-buy': 'limit buy',
  'limit-sell': 'limit sell',
  'stop-loss': 'stop loss',
};

function headlineOf(stage: SwapStage, order: SwapOrderFacts | null | undefined): string {
  if (!order) return SWAP_HEADLINES[stage];
  const name = ORDER_NAMES[order.kind];
  if (stage === 'placed') return `🎯 New ${name}`;
  if (stage === 'triggered') return `🎯 ${capitalize(name)} reached`;
  if (stage === 'missed') return `⏸ ${capitalize(name)} reached, not swapped`;
  if (stage === 'cancelled') return `🚫 ${capitalize(name)} cancelled`;
  return SWAP_HEADLINES[stage];
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "1 ETH ≤ 3000 USDC" (the condition), or "1 ETH = 2999.5 USDC" (the price seen). */
function priceText(order: SwapOrderFacts, seen: boolean): string {
  const e = escapeHtml;
  const sign = order.kind === 'limit-sell' ? '≥' : '≤';
  const [op, price] = seen && order.seen !== null ? ['=', order.seen] : [sign, order.trigger];
  return `1 ${e(order.pricedSymbol)} ${op} ${e(price)} ${e(order.otherSymbol)}`;
}

function swapLines(data: TradingSwapAlert['data']): readonly string[] {
  const e = escapeHtml;
  const { stage, wallet, network, sold, sellSymbol, minimum, buySymbol, reason, order } = data;
  const what = `${e(sold)} ${e(sellSymbol)} for at least ${e(minimum)} ${e(buySymbol)}`;
  const where = `wallet ${e(wallet)} on ${e(network)}`;
  const headline = `<b>${headlineOf(stage, order)}</b>`;
  const when = order ? ` when ${priceText(order, false)}` : '';
  if (stage === 'placed') return [headline, `${what}${when}, ${where}. If you did not place it, pause Agents.`];
  if (stage === 'triggered' && order) return [headline, `${priceText(order, true)}: swapping ${what}, ${where}.`];
  if (stage === 'missed') {
    return [headline, `${what}, ${where}: no route gives your worst price now. It stays armed and tries again.`];
  }
  if (stage === 'confirmed') return [headline, `${what}, ${where}.`];
  if (stage === 'cancelled') return [headline, `${what}${when}, ${where}. If it was not you, pause Agents.`];
  return [headline, `${what}, ${where}: ${e(reason ?? 'no reason given')}.`];
}

/** The message's lines; every fact that comes from data is escaped here. */
function lines(alert: Alert): readonly string[] {
  if (isVenueAccountAlert(alert)) return venueAccountLines(alert);
  const e = escapeHtml;
  switch (alert.kind) {
    case 'agents.transfer.finished': {
      const { outcome, wallet, amount, symbol, network } = alert.data;
      return [`<b>${TRANSFER_HEADLINES[outcome]}</b>`, `${e(amount)} ${e(symbol)} from ${e(wallet)} on ${e(network)}`];
    }
    case 'agents.wallet.funds':
      return fundsLines(alert.data);
    case 'agents.pause.changed':
      return pauseLines(alert.data);
    case 'agents.trading.foreign': {
      const { wallet, venue, orders, trades } = alert.data;
      return [
        `<b>🚨 Wallet ${e(wallet)} was paused: someone else trades with it</b>`,
        `On ${e(venue)}: ${orders} orders and ${trades} trades the app did not place. Check where its keys are.`,
      ];
    }
    case 'agents.trading.unanswered': {
      const { wallet, venue, market, side, size } = alert.data;
      return [
        `<b>🚨 Wallet ${e(wallet)} was paused: an order had no answer</b>`,
        `${e(venue)} never answered to: ${side} ${e(size)} ${e(market)}, and does not list it. ` +
          `Look at the wallet's orders and positions on ${e(venue)} before you resume it.`,
      ];
    }
    case 'agents.trading.flatten':
      return flattenLines(alert.data);
    case 'agents.trading.liquidation':
      return liquidationLines(alert.data);
    case 'agents.trading.stop-missed':
      return missedStopLines(alert.data);
    case 'agents.trading.key': {
      const { wallet, venue, validUntil, reason } = alert.data;
      return [
        `<b>⚠️ Wallet ${e(wallet)}: its trading key on ${e(venue)} was not renewed</b>`,
        `${e(reason)}. It is good until ${e(validUntil)}: after that the app can neither close nor protect ` +
          `positions there. The app tries again; if this comes back, enable trading again from the wallet.`,
      ];
    }
    case 'agents.bot':
      return botLines(alert.data);
    case 'agents.trading.swap':
      return swapLines(alert.data);
    case 'swap.progress':
      return depositSwapLines(alert.data);
    case 'paper.bot':
    case 'paper.trial':
      return paperLines(alert);
    case 'ideas.new':
      return ideaLines(alert.data);
    case 'operator.signer.locked':
      return SIGNER_TROUBLE[alert.data.state];
    case 'operator.job.failing': {
      const { job, queue, failures, error } = alert.data;
      return [`<b>⚠️ Job ${e(job)} failed ${failures} times in a row</b>`, `Queue ${e(queue)}: ${e(error)}`];
    }
    case 'operator.provider.quota': {
      const { provider, period, used, limit } = alert.data;
      return [`<b>⛽ ${e(provider)} used its ${PERIODS[period]} budget</b>`, `${used} of ${limit} calls.`];
    }
    case 'operator.swap.paused': {
      const { provider, opening } = alert.data;
      return [
        `<b>⏸️ ${e(swapServiceName(provider))} left out of the swaps</b>`,
        `It ${opening ? 'could not open a swap' : 'did not answer'} ${SWAP_OUTAGES_TO_PAUSE} times in a row. It is tried again after ${SWAP_PAUSE_MINUTES} minutes, and meanwhile the others are used.`,
      ];
    }
    case 'operator.swap.gas': {
      const { network, empty } = alert.data;
      return [
        `<b>⛽ The gas wallet of the swaps is ${empty ? 'empty' : 'running out'} on ${e(network)}</b>`,
        empty
          ? 'A swap of a token is waiting for it: send some gas to the address on the Swap page.'
          : 'Swaps of tokens stop when it ends: send some gas to the address on the Swap page.',
      ];
    }
    case 'operator.backup.stale':
      return backupLines(alert.data);
  }
}

/** Where an alert leads in the app, relative to its origin. */
function path(alert: Alert): string {
  if (alert.kind === 'ideas.new') return ideaPath(alert.data.id);
  if (alert.kind.startsWith('paper.')) return '/agents?tab=lab';
  if (alert.kind.startsWith('swap.') || alert.kind.startsWith('operator.swap.')) return '/swap';
  return alert.kind.startsWith('agents.') ? '/agents' : '/admin';
}

/**
 * The message of an alert, in Telegram's HTML mode. Facts are escaped; `appUrl` (the app's origin)
 * adds a link to the page that shows the fact.
 */
export function renderAlert(alert: Alert, appUrl?: string): string {
  const link = appUrl === undefined ? [] : [`<a href="${escapeHtml(appUrl + path(alert))}">Open DeFiGents</a>`];
  return [...lines(alert), ...link].join('\n');
}
