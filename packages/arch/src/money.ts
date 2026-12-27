import {
  type ArchBridgeState,
  type ArchChallenge,
  type ArchDepositAddresses,
  type ArchGasOutcome,
  type ArchMaker,
  type ArchMoney,
  type ArchMoneyProvider,
  type ArchSendOutcome,
  type ArchTransaction,
  type ArchWithdrawalState,
  type VenueKeyBook,
} from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import type { ArchBridge } from './bridge.ts';
import type { ArchChain, ChainAccount } from './chain.ts';
import type { ArchExchange, ExchangeAccount } from './exchange.ts';
import { AUSD, ausdAccountOf, BRIDGE_PROGRAM, TOKEN_PROGRAM, withdrawalOf } from './network.ts';
import { keyBookOf } from './trading-keys.ts';
import { usd } from './units.ts';

/** Where a token account keeps its amount, after the token and its owner. */
const TOKEN_AMOUNT_AT = 64;
const WITHDRAWAL_TAG = 9;
const WITHDRAWAL_STATE_AT = 200;
const WITHDRAWAL_STATES: readonly ArchWithdrawalState[] = ['pending', 'paid', 'returned'];

/** Free of margin, and already settled: profit still pending cannot leave, a pending loss already has. */
export function withdrawableOf({ free_collateral: free, settled, pending }: ExchangeAccount): bigint {
  const sure = pending < 0n ? settled + pending : settled;
  const least = free < sure ? free : sure;
  return least > 0n ? least : 0n;
}

export interface ArchMoneyOptions {
  readonly id: string;
  readonly exchange: ArchExchange;
  readonly chain: ArchChain;
  readonly bridge: ArchBridge;
}

/** The money of a wallet on Arch (ADR 0060), from its exchange, its chain and its bridge. */
export class ArchMoneyService implements ArchMoneyProvider {
  readonly id: string;
  readonly #exchange: ArchExchange;
  readonly #chain: ArchChain;
  readonly #bridge: ArchBridge;

  constructor(options: ArchMoneyOptions) {
    this.id = options.id;
    this.#exchange = options.exchange;
    this.#chain = options.chain;
    this.#bridge = options.bridge;
  }

  async money(account: string): Promise<ArchMoney> {
    const [trading, wallet, ausd] = await Promise.all([
      this.#exchange.account(account),
      this.#chain.account(account),
      this.ausd(account),
    ]);
    return {
      withdrawable: trading === null ? 0n : withdrawableOf(trading),
      inWallet: ausd ?? 0n,
      gas: wallet?.lamports ?? 0n,
      holdsAusd: ausd !== null,
      sequence: trading?.withdraw_seq ?? 0n,
    };
  }

  /** The aUSD the wallet holds outside the exchange; null while it has no account for it. */
  async ausd(account: string): Promise<bigint | null> {
    const held = await this.#chain.account(ausdAccountOf(account));
    if (held?.owner !== TOKEN_PROGRAM) return null;
    if (held.data.length < TOKEN_AMOUNT_AT + 8 || held.data.toString('hex', 0, 32) !== AUSD) {
      throw new ProviderError(this.id, 'invalid-response', 'invalid aUSD account');
    }
    return held.data.readBigUInt64LE(TOKEN_AMOUNT_AT);
  }

  async maker(): Promise<ArchMaker> {
    const { capital, exposure } = await this.#exchange.maker();
    return { capital: usd(capital), exposure: usd(exposure) };
  }

  bridge(): Promise<ArchBridgeState> {
    return this.#bridge.state();
  }

  challenge(account: string): Promise<ArchChallenge> {
    return this.#bridge.challenge(account);
  }

  depositAddresses(signedIn: { token: string; signature: string }): Promise<ArchDepositAddresses> {
    return this.#bridge.depositAddresses(signedIn);
  }

  claimGas(account: string): Promise<ArchGasOutcome> {
    return this.#bridge.claimGas(account);
  }

  async signingFacts(): Promise<{ readonly blockhash: string; readonly operator: string }> {
    const operator = await this.#exchange.operator();
    // The last thing read: it is old in four seconds.
    return { operator, blockhash: await this.#chain.blockhash() };
  }

  async send(transaction: ArchTransaction, via: 'chain' | 'exchange'): Promise<ArchSendOutcome> {
    if (via === 'chain') return this.#chain.send(transaction);
    return this.#chain.outcome(await this.#exchange.withdraw(transaction));
  }

  async withdrawal(account: string, nonce: bigint): Promise<ArchWithdrawalState> {
    return this.#stateOf(await this.#chain.account(withdrawalOf(account, nonce)));
  }

  tradingKeys(account: string): Promise<VenueKeyBook> {
    return keyBookOf(this.#exchange, account);
  }

  #stateOf(request: ChainAccount | null): ArchWithdrawalState {
    if (request?.owner !== BRIDGE_PROGRAM) return 'missing';
    const state =
      request.data[0] === WITHDRAWAL_TAG ? WITHDRAWAL_STATES[request.data[WITHDRAWAL_STATE_AT] ?? -1] : undefined;
    if (state === undefined) throw new ProviderError(this.id, 'invalid-response', 'invalid withdrawal of the bridge');
    return state;
  }
}
