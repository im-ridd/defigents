import { parseUnits, type LedgerKind, type LedgerMovement } from '@defigents/core';
import { GRAPHENE_DECIMALS, VESTS_DECIMALS, type GrapheneChain } from './chains.ts';

/**
 * What each Steem/Hive operation does to the holdings of an account (ADR 0017, Fase 3 block 3a):
 * native coin and dollar token (liquid + savings + unclaimed rewards) and power in VESTS. Rewards
 * count when earned (a claim moves nothing); limit orders and conversions count when filled.
 */
const ASSET_TEXT = /^(\d+(?:\.\d+)?) ([A-Z]+)$/;

/** "1.000 STEEM" or "2.000000 VESTS" as a signed movement of the right asset; unknown symbols give nothing. */
export function amount(chain: GrapheneChain, text: unknown, sign: 1n | -1n): LedgerMovement[] {
  const match = typeof text === 'string' ? ASSET_TEXT.exec(text) : null;
  if (!match) return [];
  const [, value = '0', symbol] = match;
  if (symbol === 'VESTS') return [{ assetId: chain.power, delta: sign * parseUnits(value, VESTS_DECIMALS).raw }];
  // Hive keeps the history from before the fork, sometimes printed with the old symbols.
  const native = symbol === chain.nativeSymbol || symbol === 'STEEM';
  const dollar = symbol === chain.dollarSymbol || symbol === 'SBD';
  if (!native && !dollar) return [];
  const delta = sign * parseUnits(value, GRAPHENE_DECIMALS).raw;
  return delta === 0n ? [] : [{ assetId: native ? chain.native : chain.dollar, delta }];
}

/** Daily totals of rewards, one per type (the user's choice: a total a day, not every reward). */
export type RewardType = 'author' | 'curation' | 'benefactor' | 'producer' | 'interest' | 'delegation';

/**
 * Delegation services that pay their delegators with plain transfers (Fase 3, block 3d), told
 * apart by sender and memo: the same account also sends transfers that are not delegation income.
 */
export interface DelegationPayer {
  readonly account: string;
  readonly memo: RegExp;
}

export const DELEGATION_PAYERS: readonly DelegationPayer[] = [
  // Same account and memo on Steem and Hive; its other transfers have no memo.
  { account: 'cur8', memo: /^Daily Share from Cur8 Project/ },
];

export interface OpEffect {
  readonly movements: LedgerMovement[];
  readonly counterparty: string | null;
  /** The wallet signed the operation (it pays no fee on these chains, but it is its action). */
  readonly byOwner: boolean;
  /** Kind when the movements alone do not tell it (rewards, staking, market). */
  readonly kind?: LedgerKind | undefined;
  /** A reward added to the day's total of its type. */
  readonly reward?: RewardType | undefined;
  /**
   * Steem power up to the wallet: native coin (raw units) turned into VESTS at the block's ratio,
   * which the operation does not say (Hive adds a `transfer_to_vesting_completed` operation).
   */
  readonly vestsFor?: bigint | undefined;
  /** Some amount is an estimate (Steem power up outside the known ratio points). */
  readonly estimated?: boolean | undefined;
}

export const NONE: OpEffect = { movements: [], counterparty: null, byOwner: false };
const str = (value: unknown): string => (typeof value === 'string' ? value : '');

type Data = Record<string, unknown>;
type Rule = (chain: GrapheneChain, owner: string, data: Data) => OpEffect;

/** Value moved between two accounts: out for the sender, in for the receiver, nothing to oneself. */
function between(chain: GrapheneChain, owner: string, from: string, to: string, value: unknown): OpEffect {
  if (from === to) return NONE;
  if (from === owner) return { movements: amount(chain, value, -1n), counterparty: to, byOwner: true };
  if (to === owner) return { movements: amount(chain, value, 1n), counterparty: from, byOwner: false };
  return NONE;
}

const transfer: Rule = (c, o, d) => between(c, o, str(d.from), str(d.to), d.amount);

/** A transfer, or the payout of a delegation service: a reward added to the day's `delegation` total. */
const plainTransfer: Rule = (c, o, d) => {
  const effect = transfer(c, o, d);
  const from = str(d.from);
  const payout = DELEGATION_PAYERS.some((p) => p.account === from && p.memo.test(str(d.memo)));
  return payout && str(d.to) === o && from !== o ? { ...effect, kind: 'reward', reward: 'delegation' } : effect;
};

/** A reward credited to `account`: every payout field of the operation, in any of the three assets. */
function reward(type: RewardType, account: string, fields: readonly string[]): Rule {
  return (c, o, d) => {
    if (str(d[account]) !== o) return NONE;
    const movements = fields.flatMap((f) => amount(c, d[f], 1n));
    return { movements, counterparty: null, byOwner: false, kind: 'reward', reward: type };
  };
}

/** Payout fields of author and beneficiary rewards (Steem and Hive names, the other is absent). */
const PAYOUTS = ['sbd_payout', 'hbd_payout', 'steem_payout', 'hive_payout', 'vesting_payout'];

/** Power up: the native coin leaves the sender; the VESTS reach the receiver. */
const transferToVesting: Rule = (c, o, d) => {
  const from = str(d.from);
  const to = str(d.to) === '' ? from : str(d.to);
  const out = from === o ? amount(c, d.amount, -1n) : [];
  // Hive says how many VESTS in its own operation (below); Steem does not.
  const native = amount(c, d.amount, 1n)[0]?.delta;
  const vestsFor = to === o && c.family === 'steem' ? native : undefined;
  if (out.length === 0 && vestsFor === undefined) return NONE;
  return { movements: out, counterparty: from === to ? null : to, byOwner: from === o, kind: 'stake', vestsFor };
};

const transferToVestingCompleted: Rule = (c, o, d) =>
  str(d.to_account) === o
    ? { movements: amount(c, d.vesting_shares_received, 1n), counterparty: null, byOwner: false, kind: 'stake' }
    : NONE;

/** Power down: VESTS leave the account, the native coin (or VESTS, with auto vest) reaches the route's account. */
const fillVestingWithdraw: Rule = (c, o, d) => {
  const movements = [
    ...(str(d.from_account) === o ? amount(c, d.withdrawn, -1n) : []),
    ...(str(d.to_account) === o ? amount(c, d.deposited, 1n) : []),
  ];
  return movements.length === 0 ? NONE : { movements, counterparty: null, byOwner: false, kind: 'stake' };
};

/** Internal market: each side pays what it sold and gets what it bought, when the order fills. */
const fillOrder: Rule = (c, o, d) => {
  const movements = [
    ...(str(d.current_owner) === o ? [...amount(c, d.current_pays, -1n), ...amount(c, d.open_pays, 1n)] : []),
    ...(str(d.open_owner) === o ? [...amount(c, d.open_pays, -1n), ...amount(c, d.current_pays, 1n)] : []),
  ];
  return movements.length === 0 ? NONE : { movements, counterparty: null, byOwner: false, kind: 'trade' };
};

/** An effect on `account` only, of the given kind. */
function own(account: string, kind: LedgerKind, parts: readonly [string, 1n | -1n][], byOwner = false): Rule {
  return (c, o, d) => {
    if (str(d[account]) !== o) return NONE;
    const movements = parts.flatMap(([f, sign]) => amount(c, d[f], sign));
    return movements.length === 0 ? NONE : { movements, counterparty: null, byOwner, kind };
  };
}

const RULES: Readonly<Record<string, Rule>> = {
  transfer: plainTransfer,
  transfer_to_savings: transfer,
  fill_transfer_from_savings: transfer,
  fill_recurrent_transfer: transfer,
  author_reward: reward('author', 'author', PAYOUTS),
  comment_benefactor_reward: reward('benefactor', 'benefactor', PAYOUTS),
  curation_reward: reward('curation', 'curator', ['reward']),
  producer_reward: reward('producer', 'producer', ['vesting_shares']),
  interest: reward('interest', 'owner', ['interest']),
  transfer_to_vesting: transferToVesting,
  transfer_to_vesting_completed: transferToVestingCompleted,
  fill_vesting_withdraw: fillVestingWithdraw,
  fill_order: fillOrder,
  // SBD/HBD to the native coin, counted when filled.
  fill_convert_request: own('owner', 'trade', [
    ['amount_in', -1n],
    ['amount_out', 1n],
  ]),
  // Hive: native coin as collateral now, HBD at once, the excess collateral back later.
  collateralized_convert: own('owner', 'trade', [['amount', -1n]], true),
  collateralized_convert_immediate_conversion: own('owner', 'trade', [['hbd_out', 1n]]),
  fill_collateralized_convert_request: own('owner', 'trade', [['excess_collateral', 1n]]),
  // Account creation fees, and the starting VESTS of an account created with a fee (Hive says how many).
  account_create: own('creator', 'other', [['fee', -1n]], true),
  account_create_with_delegation: own('creator', 'other', [['fee', -1n]], true),
  claim_account: own('creator', 'other', [['fee', -1n]], true),
  account_created: own('new_account_name', 'other', [['initial_vesting_shares', 1n]]),
  // Hive's decentralized fund paying a proposal.
  proposal_pay: own('receiver', 'other', [['payment', 1n]]),
};

export function operationEffect(chain: GrapheneChain, owner: string, type: string, data: Data): OpEffect {
  const rule = RULES[type];
  return rule ? rule(chain, owner, data) : NONE;
}

/**
 * Hive operation ids (order of `protocol/operations.hpp`, checked on api.hive.blog 2026-12-01) of
 * the operations above, for the node-side filter.
 */
export const HIVE_OPERATION_IDS: readonly number[] = [
  2, // transfer
  3, // transfer_to_vesting
  9, // account_create
  22, // claim_account
  32, // transfer_to_savings
  41, // account_create_with_delegation
  48, // collateralized_convert
  50, // fill_convert_request
  51, // author_reward
  52, // curation_reward
  55, // interest
  56, // fill_vesting_withdraw
  57, // fill_order
  59, // fill_transfer_from_savings
  63, // comment_benefactor_reward
  64, // producer_reward
  66, // proposal_pay
  77, // transfer_to_vesting_completed
  80, // account_created
  81, // fill_collateralized_convert_request
  83, // fill_recurrent_transfer
  88, // collateralized_convert_immediate_conversion
];
