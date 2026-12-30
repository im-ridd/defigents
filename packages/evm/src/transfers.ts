import {
  parseAssetId,
  TransferRefusedError,
  type CallDraft,
  type ChainCallProvider,
  type ChainId,
  type TransferDraft,
  type TransferProvider,
  type TransactionCostReader,
  type TransferStatus,
  type UnsignedCall,
  type UnsignedTransfer,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import {
  decodeFunctionResult,
  encodeFunctionData,
  erc20Abi,
  keccak256,
  parseAbi,
  serializeTransaction,
  type Hex,
} from 'viem';
import { findEvmChain, type EvmChain } from './chains.ts';
import { EvmRpc, type RpcUrlResolver } from './rpc.ts';

/** Gas limit = the estimate plus a fifth: state can change between the estimate and the block. */
const GAS_MARGIN_PERCENT = 120n;
/** The L1 data fee follows Ethereum's fees, which can move before the transaction lands. */
const L1_FEE_MARGIN = 2n;
/** The most gas a call may get: the signer's ceiling for a swap (Agents 3-8). */
const MAX_CALL_GAS = 6_000_000n;
/** A transaction the node no longer knows this long after it was sent will not land. */
const DROPPED_AFTER_MS = 60 * 60_000;

const L1_FEE_ABI = parseAbi(['function getL1Fee(bytes data) view returns (uint256)']);
const HEX_DATA = /^0x(?:[0-9a-f]{2})*$/iu;
const ADDRESS = /^0x[0-9a-f]{40}$/u;

export interface EvmTransfersOptions {
  /** Adapter id, e.g. `alchemy-rpc`: one adapter per RPC service. */
  readonly id: string;
  readonly http: HttpClient;
  readonly url: RpcUrlResolver;
  readonly clock?: Clock | undefined;
}

interface Call {
  to: Hex;
  value: bigint;
  data: Hex;
}

const refuse = (reason: 'unsupported' | 'insufficient-funds', message: string): never => {
  throw new TransferRefusedError(reason, message);
};

/** A node's "no" to this transaction (a revert, a bad nonce) as a refusal; outages stay as they are. */
function refusal(error: unknown, what: string): unknown {
  if (!(error instanceof ProviderError) || error.kind !== 'rejected') return error;
  const detail = error.message.replace(/^.*?RPC \w+: /u, '');
  return new TransferRefusedError('rejected', `The network ${what}: ${detail}`, { cause: error });
}

/** The token contract for an ERC-20 asset, `undefined` for the chain's coin. */
function tokenOf(draft: TransferDraft, chain: EvmChain): Hex | undefined {
  if (draft.asset === chain.nativeAsset) return undefined;
  const parts = parseAssetId(draft.asset);
  if (parts.chainId !== draft.chain || parts.assetNamespace !== 'erc20') {
    refuse('unsupported', 'Only the coin of the chain or an ERC-20 token can be sent');
  }
  return parts.assetReference.toLowerCase() as Hex;
}

function callOf(draft: TransferDraft, token: Hex | undefined, amount: bigint): Call {
  if (token === undefined) return { to: draft.to as Hex, value: amount, data: '0x' };
  const data = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [draft.to as Hex, amount] });
  return { to: token, value: 0n, data };
}

/** What the wallet holds of the asset sent, and of the coin that pays the fee. */
interface Holdings {
  coins: bigint;
  asset: bigint;
}

/** The amount to estimate with: for "max" of the coin it depends on the fee, so a token amount first. */
function probeAmount(draft: TransferDraft, token: Hex | undefined, held: Holdings): bigint {
  if (draft.amount !== 'max') return draft.amount;
  return token ? held.asset : 1n;
}

/**
 * Plain transfers of a coin or an ERC-20 token on an EVM chain (Agents 2), and calls to contracts
 * (a route's swap, a token's approval, Agents 3-8), over one RPC service: EIP-1559 fees from the
 * latest block, a gas limit from `eth_estimateGas` (which runs the transaction, so it is the
 * simulation), and the L1 data fee where a rollup charges one. Never signs.
 */
export class EvmTransfers implements TransferProvider, ChainCallProvider, TransactionCostReader {
  readonly id: string;
  readonly #http: HttpClient;
  readonly #url: RpcUrlResolver;
  readonly #clock: Clock;

  constructor(options: EvmTransfersOptions) {
    this.id = options.id;
    this.#http = options.http;
    this.#url = options.url;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    const spec = findEvmChain(chain);
    return spec?.transfers === true && this.#url(spec) !== undefined;
  }

  #target(chain: ChainId): { rpc: EvmRpc; spec: EvmChain } {
    const spec = findEvmChain(chain);
    const url = spec?.transfers ? this.#url(spec) : undefined;
    if (!spec || url === undefined) return refuse('unsupported', 'Transfers are not available on this chain');
    return { rpc: new EvmRpc(this.#http, url), spec };
  }

  async prepare(draft: TransferDraft): Promise<UnsignedTransfer> {
    const { rpc, spec } = this.#target(draft.chain);
    const token = tokenOf(draft, spec);
    const [nonce, base, tip, held] = await Promise.all([
      rpc.pendingNonce(draft.from),
      rpc.baseFee(),
      rpc.priorityFee(),
      this.#holdings(rpc, draft.from, token),
    ]);
    if (held.asset === 0n || (draft.amount !== 'max' && draft.amount > held.asset)) {
      refuse('insufficient-funds', 'The wallet does not hold that much of this asset');
    }
    const maxFeePerGas = base * 2n + tip;
    const probe = probeAmount(draft, token, held);
    const used = await this.#estimate(rpc, draft.from, callOf(draft, token, probe));
    const gas = (used * GAS_MARGIN_PERCENT + 99n) / 100n;
    const unsigned = (amount: bigint): Hex =>
      serializeTransaction({
        type: 'eip1559',
        chainId: spec.evmId,
        nonce: Number(nonce),
        maxPriorityFeePerGas: tip,
        maxFeePerGas,
        gas,
        ...callOf(draft, token, amount),
      });
    const l1Fee = await this.#l1Fee(rpc, spec, unsigned(probe));
    const maxFee = gas * maxFeePerGas + l1Fee * L1_FEE_MARGIN;
    const amount = this.#amount(draft, token, held, maxFee);
    if (draft.amount === 'max' && !token) await this.#estimate(rpc, draft.from, callOf(draft, token, amount));
    return {
      chain: draft.chain,
      asset: draft.asset,
      amount,
      fee: used * (base + tip) + l1Fee,
      maxFee,
      transaction: unsigned(amount),
    };
  }

  /** The amount sent, once it is known the wallet can pay it and the worst-case fee. */
  #amount(draft: TransferDraft, token: Hex | undefined, held: Holdings, maxFee: bigint): bigint {
    if (token === undefined) {
      const amount = draft.amount === 'max' ? held.coins - maxFee : draft.amount;
      if (amount <= 0n || amount + maxFee > held.coins) {
        refuse('insufficient-funds', 'Not enough of the coin for this amount and the network fee');
      }
      return amount;
    }
    const amount = draft.amount === 'max' ? held.asset : draft.amount;
    if (maxFee > held.coins) refuse('insufficient-funds', 'Not enough of the coin to pay the network fee');
    return amount;
  }

  async #holdings(rpc: EvmRpc, owner: string, token: Hex | undefined): Promise<Holdings> {
    const coins = await rpc.nativeBalance(owner);
    if (token === undefined) return { coins, asset: coins };
    const data = encodeFunctionData({ abi: erc20Abi, functionName: 'balanceOf', args: [owner as Hex] });
    const answer = await rpc.call(token, data);
    try {
      return { coins, asset: decodeFunctionResult({ abi: erc20Abi, functionName: 'balanceOf', data: answer }) };
    } catch {
      return refuse('unsupported', 'This token does not answer like an ERC-20');
    }
  }

  async #estimate(rpc: EvmRpc, from: string, call: Call, what = 'transfer'): Promise<bigint> {
    try {
      return await rpc.estimateGas({ from, ...call });
    } catch (error) {
      throw refusal(error, `says this ${what} would fail`);
    }
  }

  async prepareCall(draft: CallDraft): Promise<UnsignedCall> {
    const { call: asked } = draft;
    if (asked.family !== 'eip155') return refuse('unsupported', 'Only EVM calls are made here');
    if (!ADDRESS.test(asked.to) || !HEX_DATA.test(asked.data) || asked.value < 0n) {
      throw new TypeError('the call must name a lowercase address, hex data and a value');
    }
    const { rpc, spec } = this.#target(draft.chain);
    const call: Call = { to: asked.to as Hex, value: asked.value, data: asked.data as Hex };
    const [nonce, base, tip, coins] = await Promise.all([
      rpc.pendingNonce(draft.from),
      rpc.baseFee(),
      rpc.priorityFee(),
      rpc.nativeBalance(draft.from),
    ]);
    const used = await this.#estimate(rpc, draft.from, call, 'call');
    if (used > MAX_CALL_GAS) {
      throw new TransferRefusedError('rejected', 'The call needs more gas than a managed wallet may use');
    }
    const margin = (used * GAS_MARGIN_PERCENT + 99n) / 100n;
    const gas = margin > MAX_CALL_GAS ? MAX_CALL_GAS : margin;
    const maxFeePerGas = base * 2n + tip;
    const transaction = serializeTransaction({
      type: 'eip1559',
      chainId: spec.evmId,
      nonce: Number(nonce),
      maxPriorityFeePerGas: tip,
      maxFeePerGas,
      gas,
      ...call,
    });
    const l1Fee = await this.#l1Fee(rpc, spec, transaction);
    const maxFee = gas * maxFeePerGas + l1Fee * L1_FEE_MARGIN;
    if (coins < asked.value + maxFee) refuse('insufficient-funds', 'Not enough of the coin to pay the network fee');
    return { chain: draft.chain, fee: used * (base + tip) + l1Fee, maxFee, transaction };
  }

  async allowance(chain: ChainId, token: string, owner: string, spender: string): Promise<bigint> {
    const { rpc } = this.#target(chain);
    if (![token, owner, spender].every((a) => ADDRESS.test(a))) throw new TypeError('addresses must be lowercase');
    const data = encodeFunctionData({ abi: erc20Abi, functionName: 'allowance', args: [owner as Hex, spender as Hex] });
    const answer = await rpc.call(token, data);
    try {
      return decodeFunctionResult({ abi: erc20Abi, functionName: 'allowance', data: answer });
    } catch {
      return refuse('unsupported', 'This token does not answer like an ERC-20');
    }
  }

  async #l1Fee(rpc: EvmRpc, spec: EvmChain, unsigned: Hex): Promise<bigint> {
    if (!spec.l1FeeOracle) return 0n;
    const data = encodeFunctionData({ abi: L1_FEE_ABI, functionName: 'getL1Fee', args: [unsigned] });
    const answer = await rpc.call(spec.l1FeeOracle, data);
    try {
      return decodeFunctionResult({ abi: L1_FEE_ABI, functionName: 'getL1Fee', data: answer });
    } catch (error) {
      throw new ProviderError(this.#http.service, 'invalid-response', 'unreadable L1 fee', { cause: error });
    }
  }

  async broadcast(chain: ChainId, signed: string): Promise<string> {
    const { rpc } = this.#target(chain);
    if (!/^0x(?:[0-9a-f]{2})+$/iu.test(signed)) throw new TypeError('signed EVM transaction must be hex');
    const hash = keccak256(signed as Hex).toLowerCase();
    try {
      await rpc.sendRawTransaction(signed as Hex);
      return hash;
    } catch (error) {
      // A retried send answers "already known": the first one went through.
      if (error instanceof ProviderError && error.kind === 'rejected' && (await rpc.knowsTransaction(hash))) {
        return hash;
      }
      throw refusal(error, 'refused the transaction');
    }
  }

  async status(chain: ChainId, hash: string, sentAt: Date): Promise<TransferStatus> {
    const { rpc } = this.#target(chain);
    const receipt = await rpc.receiptStatus(hash);
    if (receipt === 'success') return 'confirmed';
    if (receipt === 'reverted') return 'failed';
    const late = this.#clock.now() - sentAt.getTime() > DROPPED_AFTER_MS;
    return late && !(await rpc.knowsTransaction(hash)) ? 'dropped' : 'pending';
  }

  async paidFor(chain: ChainId, hash: string): Promise<bigint | undefined> {
    return this.#target(chain).rpc.receiptCost(hash);
  }
}
