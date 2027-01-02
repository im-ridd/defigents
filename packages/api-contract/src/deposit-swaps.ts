import { z } from 'zod';
import { baseUnits, confirmManagedWalletBody } from './agents.ts';
import { decimalString } from './portfolio.ts';
import { referralCode } from './swap-referrals.ts';

/**
 * Swaps with a deposit address (ADR 0056), for the platform's own account: the quotes, and the opening that
 * makes the address.
 */

const asset = z.string().min(3).max(200);
const address = z.string().trim().min(1).max(120);

export const depositSwapCoinView = z.object({
  /** CAIP-19: it says the network too. */
  asset: z.string(),
  /** CAIP-2 of its network, and its name. */
  chain: z.string(),
  network: z.string(),
  symbol: z.string(),
  decimals: z.number().int(),
  logoUrl: z.string().nullable(),
  /**
   * The services that take it from the user now, and those that deliver it: two coins can be swapped when one service
   * is in both. `own:<chain>` is an address of ours on that network. With none it is here only for the swaps already
   * made.
   */
  takenBy: z.array(z.string()),
  deliveredBy: z.array(z.string()),
  /** Whether a service vouches for it: anybody can make a token with the name of another. */
  verified: z.boolean(),
});
export type DepositSwapCoinView = z.infer<typeof depositSwapCoinView>;

export const depositSwapCoinsResponse = z.object({ coins: z.array(depositSwapCoinView) });
export type DepositSwapCoinsResponse = z.infer<typeof depositSwapCoinsResponse>;

/** A search among the tokens that are not in the list: by name or by contract, on one network or on all. */
export const swapTokenSearchBody = z.object({
  text: z.string().trim().min(2).max(64),
  chain: z.string().max(100).nullable(),
});
export type SwapTokenSearchBody = z.infer<typeof swapTokenSearchBody>;

export const swapTokenSearchResponse = z.object({
  tokens: z.array(depositSwapCoinView.extend({ fullName: z.string().nullable() })),
});
export type SwapTokenSearchResponse = z.infer<typeof swapTokenSearchResponse>;
export type FoundSwapTokenView = SwapTokenSearchResponse['tokens'][number];

/** Adds a token found that way to the coins of the page. */
export const keepSwapTokenBody = z.object({ asset });
export type KeepSwapTokenBody = z.infer<typeof keepSwapTokenBody>;

export const depositSwapQuoteBody = z
  .object({
    sell: asset,
    buy: asset,
    /** Base units of `sell`. */
    amount: z.string().regex(/^[1-9]\d{0,77}$/),
    /**
     * With the fee the operator chose inside, or without any: to compare. Left out, the quote has the fee that a swap
     * opened now pays.
     */
    withFee: z.boolean().optional(),
    /** Who would receive, once it is typed and valid: on Solana paying somebody new costs more. */
    recipient: address.optional(),
  })
  .refine((body) => body.sell !== body.buy, { message: 'Choose two different coins', path: ['buy'] });
export type DepositSwapQuoteBody = z.infer<typeof depositSwapQuoteBody>;

export const depositSwapRoute = z.object({
  provider: z.string(),
  /** The deposit would go to an address of ours, and we would sign the swap (ADR 0063). */
  signed: z.boolean(),
  /** Base units of `buy`: what should arrive, and the least it delivers before refunding instead. */
  expectedBuy: baseUnits,
  minBuy: baseUnits,
  /** From the deposit to the delivery, as the service estimates it. */
  seconds: z.number().nonnegative().nullable(),
  /** All that is lost against the market, in percent of what is sent; below zero when it gives more. */
  cost: decimalString.nullable(),
  /** What would stay with us, in percent of what is sent. */
  kept: decimalString,
  /** Whether a swap can be opened there, or only priced. */
  opens: z.boolean(),
  /** The service works the price out again when the deposit arrives: `minBuy` may still change until then. */
  pricedOnArrival: z.boolean(),
  /** What to send is told with the address, a little less than typed: its last figures name the swap. */
  exactAmount: z.boolean(),
  /** What opening the recipient's account of the coin took out of the amounts, in base units of `buy` (Solana). */
  accountCost: baseUnits.nullable(),
  /** Besides what arrives: what is not spent of the gas put aside, in base units of `sell`, to the refund address. */
  comesBack: baseUnits.nullable(),
});
export type DepositSwapRouteView = z.infer<typeof depositSwapRoute>;

export const depositSwapMissing = z.object({
  provider: z.string(),
  reason: z.enum([
    'unsupported',
    'too-small',
    'too-large',
    'no-route',
    'fee-too-high',
    'blocked',
    'rejected',
    'unavailable',
    /** Left out for a few minutes, after failing several times in a row. */
    'paused',
    /** Turned off by the operator. */
    'off',
  ]),
  /** The least it takes of an amount too small, when it tells it: in dollars, or in base units of `sell`. */
  minimum: z.union([z.object({ usd: decimalString }), z.object({ units: baseUnits })]).optional(),
});
export type DepositSwapMissingView = z.infer<typeof depositSwapMissing>;

export const depositSwapQuoteResponse = z.object({
  /** The best for the user first. */
  routes: z.array(depositSwapRoute),
  missing: z.array(depositSwapMissing),
  /** Market dollars of one coin at the moment of the quotes. */
  sellPriceUsd: decimalString.nullable(),
  buyPriceUsd: decimalString.nullable(),
});
export type DepositSwapQuoteResponse = z.infer<typeof depositSwapQuoteResponse>;

/**
 * What we keep of a swap, in basis points: chosen by the operator, the same on every route. Nothing is charged until
 * there is an `account`, the operator's wallet on the EVM networks and at the services. Swaps on Solana pay
 * `solanaAccount`, and without one the gas wallet. THORChain pays `thorchainAccount`, and is left out without one.
 */
export const swapFeeResponse = z.object({
  keepBps: z.number().int(),
  maxBps: z.number().int(),
  account: z.string().nullable(),
  solanaAccount: z.string().nullable(),
  thorchainAccount: z.string().nullable(),
});
export type SwapFeeResponse = z.infer<typeof swapFeeResponse>;

/** Our fee that the services hold for `account` until its owner withdraws it there; none without an account. */
export const swapFeesHeldResponse = z.object({
  services: z.array(
    z.object({
      id: z.string(),
      /** Null when the service could not be read: never the same as nothing. */
      held: z.array(z.object({ symbol: z.string(), decimals: z.number().int(), units: baseUnits })).nullable(),
    }),
  ),
});
export type SwapFeesHeldResponse = z.infer<typeof swapFeesHeldResponse>;

/** Needs a recent passkey check. */
export const swapFeeBody = z.object({ keepBps: z.number().int().min(0).max(1000) });
export type SwapFeeBody = z.infer<typeof swapFeeBody>;

/** A wallet of an EVM network or of Solana: it takes the place of the one of its kind. Needs a recent passkey check. */
export const swapFeeAccountBody = z.object({ address });
export type SwapFeeAccountBody = z.infer<typeof swapFeeAccountBody>;

/** The services and routes the platform chooses from. */
export const swapProvidersResponse = z.object({
  providers: z.array(
    z.object({
      id: z.string(),
      /** The deposit would reach an address of ours, and we would sign the swap (ADR 0063). */
      signed: z.boolean(),
      enabled: z.boolean(),
    }),
  ),
});
export type SwapProvidersResponse = z.infer<typeof swapProvidersResponse>;

export const swapProviderParams = z.object({ provider: z.string().min(1).max(64) });
/** Turning one on needs a recent passkey check; turning one off does not. */
export const swapProviderBody = z.object({ enabled: z.boolean() });

const dollars = decimalString;

/** The swaps through deposit addresses of ours, for the operator (ADR 0063). */
export const ownSwapsResponse = z.object({
  /**
   * `none` and `unconfirmed`: their phrase is still to be made or to be confirmed. `locked`: the signer waits for its
   * passphrase. `unreachable`: it does not answer.
   */
  state: z.enum(['none', 'unconfirmed', 'ready', 'paused', 'locked', 'unreachable']),
  /** The wallet that pays the network for them: one address for the EVM networks, one for Solana. */
  gas: z.array(
    z.object({
      /** The coin that pays there. */
      asset: z.string(),
      chain: z.string(),
      network: z.string(),
      symbol: z.string(),
      decimals: z.number().int(),
      address: z.string(),
      /** Base units; null when it could not be read. */
      balance: baseUnits.nullable(),
    }),
  ),
  /** Dollars, over 24 hours; null when the signer does not answer. */
  limits: z
    .object({
      perSwap: dollars,
      perDay: dollars,
      gasPerDay: dollars,
      /** What the gas wallet may turn into gas of the tokens it holds. */
      fundPerDay: dollars,
      swappedToday: dollars,
      gasToday: dollars,
      fundedToday: dollars,
    })
    .nullable(),
  /** What the swaps gave us, coin by coin, in base units: to the gas wallet, the gas put forward and, at times, our fee. */
  kept: z.array(
    z.object({
      asset: z.string(),
      network: z.string(),
      symbol: z.string(),
      decimals: z.number().int(),
      swaps: z.number().int(),
      gas: baseUnits,
      fee: baseUnits,
      /** Our fee that went straight to the operator's wallet. */
      sent: baseUnits,
      /** What the gas wallet holds of it now; null when it could not be read. */
      held: baseUnits.nullable(),
    }),
  ),
});
export type OwnSwapsResponse = z.infer<typeof ownSwapsResponse>;

/** The phrase of those addresses, shown this once; a new one each time until it is confirmed. Needs a passkey check. */
export const ownSwapPhraseResponse = z.object({
  phrase: z.string(),
  /** Which words to type again, counting from 1. */
  confirmPositions: z.array(z.number().int()),
});
export type OwnSwapPhraseResponse = z.infer<typeof ownSwapPhraseResponse>;

export const confirmOwnSwapPhraseBody = confirmManagedWalletBody;
export type ConfirmOwnSwapPhraseBody = z.infer<typeof confirmOwnSwapPhraseBody>;

/** Pausing takes risk away, so it asks for no passkey; going on again does. */
export const ownSwapPauseBody = z.object({ paused: z.boolean() });
export type OwnSwapPauseBody = z.infer<typeof ownSwapPauseBody>;

/** Whether an address can receive a coin: checked by the API, and never sent any further. */
export const depositSwapAddressBody = z.object({ asset, address });
export type DepositSwapAddressBody = z.infer<typeof depositSwapAddressBody>;

export const depositSwapAddressResponse = z.object({ valid: z.boolean() });
export type DepositSwapAddressResponse = z.infer<typeof depositSwapAddressResponse>;

/** Opens the swap whose quote the user confirmed; needs a recent passkey check. */
export const openDepositSwapBody = z
  .object({
    provider: z.string().min(1).max(64),
    sell: asset,
    buy: asset,
    /** Base units of `sell`. */
    amount: z.string().regex(/^[1-9]\d{0,77}$/),
    /** What the user saw they would receive: a worse offer is refused. */
    expectedBuy: baseUnits,
    recipient: address,
    refundTo: address,
    /** Of the link they came through; it counts only if the operator approved it. */
    referral: referralCode.optional(),
  })
  .refine((body) => body.sell !== body.buy, { message: 'Choose two different coins', path: ['buy'] });
export type OpenDepositSwapBody = z.infer<typeof openDepositSwapBody>;

/**
 * Turns a token that the gas wallet holds into the coin that pays the gas there: a swap of ours like any other, whose
 * deposit comes from that wallet and whose coins go back to it. Started by the operator, with a recent passkey check.
 */
export const refillGasBody = z.object({
  provider: z.string().min(1).max(64),
  sell: asset,
  /** Base units of `sell`. */
  amount: z.string().regex(/^[1-9]\d{0,77}$/),
  /** What the operator saw would come back: a worse offer is refused. */
  expectedBuy: baseUnits,
});
export type RefillGasBody = z.infer<typeof refillGasBody>;

export const depositSwapStage = z.enum([
  'waiting',
  'incomplete',
  'received',
  'swapping',
  'refunding',
  'delivered',
  'refunded',
  'failed',
  'expired',
]);
export type DepositSwapStageName = z.infer<typeof depositSwapStage>;

export const depositSwapTrouble = z.enum([
  'price-moved',
  'wrong-amount',
  'wrong-coin',
  'too-late',
  'blocked',
  'refund-stuck',
  'other',
]);
export type DepositSwapTroubleName = z.infer<typeof depositSwapTrouble>;

/** Where a swap stands, as its service tells it. */
export const depositSwapStatus = z.object({
  stage: depositSwapStage,
  /** Nothing more can happen. */
  over: z.boolean(),
  /** The deposit was seen long ago, and there is no end yet. */
  late: z.boolean(),
  /** The service has not answered for a while: what is here may be old. */
  silent: z.boolean(),
  trouble: depositSwapTrouble.nullable(),
  /** Base units: of `sell`, received and given back; of `buy`, delivered. Null while not known. */
  received: baseUnits.nullable(),
  refunded: baseUnits.nullable(),
  delivered: baseUnits.nullable(),
  depositTx: z.string().nullable(),
  payoutTx: z.string().nullable(),
  refundTx: z.string().nullable(),
  changedAt: z.iso.datetime(),
  /** When the service last answered; null when it has not yet. */
  readAt: z.iso.datetime().nullable(),
});
export type DepositSwapStatusView = z.infer<typeof depositSwapStatus>;

export const depositSwapView = z.object({
  id: z.uuid(),
  provider: z.string(),
  /** The deposit goes to an address of ours, and we sign the swap (ADR 0063). */
  signed: z.boolean(),
  sell: z.string(),
  buy: z.string(),
  /** Base units: what to send, what should arrive and the least that does. */
  sellAmount: baseUnits,
  expectedBuy: baseUnits,
  minBuy: baseUnits,
  seconds: z.number().int().nonnegative().nullable(),
  recipient: z.string(),
  refundTo: z.string(),
  /** The deposit comes from the wallet that pays our gas: there is nothing for the user to send. */
  fromGasWallet: z.boolean(),
  pricedOnArrival: z.boolean(),
  /** The last figures of `sellAmount` tell whose deposit it is: any other amount, also a larger one, is not swapped. */
  exactAmount: z.boolean(),
  /**
   * Null once `depositBefore` has passed, as a late deposit may not be swapped (ADR 0056, section 5), and once a
   * deposit was seen: the address is good for one. Never told of a deposit that comes from the gas wallet.
   */
  depositAddress: z.string().nullable(),
  depositBefore: z.iso.datetime(),
  /** The swap's name at the service, for its support. */
  reference: z.string(),
  createdAt: z.iso.datetime(),
  status: depositSwapStatus,
});
export type DepositSwapView = z.infer<typeof depositSwapView>;

/** The last ones opened in the workspace, newest first. */
export const depositSwapsResponse = z.object({ swaps: z.array(depositSwapView) });
export type DepositSwapsResponse = z.infer<typeof depositSwapsResponse>;

/** Dollars: what the networks took, and how the gas wallet came out of it (`walletUsd`, below zero for a loss). */
const ownSwapSpentView = z.object({
  networkUsd: decimalString,
  /** Gas sent to the addresses that their transactions did not use. */
  unusedUsd: decimalString,
  backUsd: decimalString,
  walletUsd: decimalString,
  /** Our fee, which is in none of the others. */
  feeUsd: decimalString,
  /** False while something is on its way, or has a cost still to be read. */
  complete: z.boolean(),
});

const spentCoin = z.object({ symbol: z.string(), network: z.string(), decimals: z.number().int() }).nullable();
const isoTime = z.iso.datetime({ offset: true });

/** For the operator: every transaction of the last swaps through our addresses, its cost, and what held them up. */
export const ownSwapCostsResponse = z.object({
  totals: ownSwapSpentView,
  /** The newest first. */
  swaps: z.array(
    z.object({
      id: z.string(),
      createdAt: isoTime,
      seenAt: isoTime.nullable(),
      stage: depositSwapStage,
      chain: z.string(),
      /** Null for a coin we no longer know. */
      sell: spentCoin,
      buy: spentCoin,
      sellAmount: baseUnits,
      fromGasWallet: z.boolean(),
      /** Our fee goes to the operator's wallet, not with the gas to the gas wallet. */
      feeApart: z.boolean(),
      spent: ownSwapSpentView,
      transactions: z.array(
        z.object({
          purpose: z.enum(['fund', 'account', 'gas', 'approve', 'swap', 'deliver', 'fee', 'repay', 'refund', 'sweep']),
          provider: z.string().nullable(),
          status: z.enum(['pending', 'confirmed', 'failed', 'dropped']),
          hash: z.string(),
          sentAt: isoTime,
          endedAt: isoTime.nullable(),
          /** Null until it is read from the chain; one that never reached it cost nothing. */
          paidUsd: decimalString.nullable(),
        }),
      ),
      hitches: z.array(
        z.object({
          step: z.string(),
          reason: z.string(),
          message: z.string(),
          times: z.number().int(),
          firstAt: isoTime,
          lastAt: isoTime,
        }),
      ),
    }),
  ),
});
export type OwnSwapCostsResponse = z.infer<typeof ownSwapCostsResponse>;
export type OwnSwapCostView = OwnSwapCostsResponse['swaps'][number];
