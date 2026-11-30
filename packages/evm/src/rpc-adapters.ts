import {
  amount,
  assetId,
  parseAssetId,
  type ActivityReport,
  type ActivityRequest,
  type AssetId,
  type AssetInfo,
  type Balance,
  type BalanceProvider,
  type BalanceReport,
  type BalanceRequest,
  type ChainActivityProvider,
  type ChainFailure,
  type ChainId,
  type WalletAddress,
} from '@defigents/core';
import { failureReason, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import type { Hex } from 'viem';
import { findEvmChain, type EvmChain } from './chains.ts';
import { decodeErc20, erc20Calls, EvmRpc, type RpcUrlResolver } from './rpc.ts';

/** Tokens worth checking for a wallet on a chain (e.g. those seen in its last snapshot). */
export type TokenHints = (wallet: WalletAddress, chain: ChainId) => Promise<readonly AssetId[]>;

export interface EvmRpcOptions {
  /** Adapter id, e.g. `alchemy-rpc` or `drpc`: one adapter per RPC service. */
  readonly id: string;
  readonly http: HttpClient;
  readonly url: RpcUrlResolver;
  readonly tokenHints?: TokenHints | undefined;
  readonly clock?: Clock | undefined;
}

const TOKENS_PER_MULTICALL = 50;

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

const NOT_EVM = 'il wallet non è un indirizzo EVM';

/** Common plumbing of the RPC adapters: chain lookup, per-chain isolation of failures. */
abstract class EvmRpcAdapter {
  readonly id: string;
  protected readonly options: EvmRpcOptions;
  protected readonly clock: Clock;

  constructor(options: EvmRpcOptions) {
    this.id = options.id;
    this.options = options;
    this.clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    const evm = findEvmChain(chain);
    return evm !== undefined && this.options.url(evm) !== undefined;
  }

  protected rpcFor(chain: ChainId): { evm: EvmChain; rpc: EvmRpc } | undefined {
    const evm = findEvmChain(chain);
    const url = evm && this.options.url(evm);
    return evm && url ? { evm, rpc: new EvmRpc(this.options.http, url) } : undefined;
  }

  /** Runs `read` chain by chain; a failing chain never hides the others. */
  protected async perChain<T>(
    wallet: WalletAddress,
    chains: readonly ChainId[],
    read: (evm: EvmChain, rpc: EvmRpc) => Promise<T>,
  ): Promise<{ ok: { chain: ChainId; value: T }[]; failed: ChainFailure[] }> {
    const ok: { chain: ChainId; value: T }[] = [];
    const failed: ChainFailure[] = [];
    for (const chain of chains) {
      const target = this.rpcFor(chain);
      if (wallet.namespace !== 'eip155' || !target) {
        failed.push({ chainId: chain, reason: target ? NOT_EVM : `${this.id}: chain non supportata` });
        continue;
      }
      try {
        ok.push({ chain, value: await read(target.evm, target.rpc) });
      } catch (error) {
        failed.push({ chainId: chain, reason: failureReason(error) });
      }
    }
    return { ok, failed };
  }
}

interface ChainHoldings {
  balances: Balance[];
  assets: AssetInfo[];
}

/**
 * Balances read straight from the chain (the "truth", ADR 0005): native coin via eth_getBalance and
 * ERC-20 tokens via Multicall3. RPC cannot discover tokens, so it reads those given by `tokenHints`.
 */
export class EvmRpcBalances extends EvmRpcAdapter implements BalanceProvider {
  async getBalances(request: BalanceRequest): Promise<BalanceReport> {
    const { ok, failed } = await this.perChain(request.wallet, request.chains, (evm, rpc) =>
      this.#readChain(request.wallet, evm, rpc),
    );
    return {
      covered: ok.map((r) => r.chain),
      failed,
      balances: ok.flatMap((r) => r.value.balances),
      assets: ok.flatMap((r) => r.value.assets),
    };
  }

  async #readChain(wallet: WalletAddress, evm: EvmChain, rpc: EvmRpc): Promise<ChainHoldings> {
    const fetchedAt = new Date(this.clock.now());
    const provenance = { source: this.id, fetchedAt };
    const holdings: ChainHoldings = { balances: [], assets: [] };
    const native = await rpc.nativeBalance(wallet.address);
    if (native > 0n) {
      holdings.balances.push({
        chainId: evm.chainId,
        assetId: evm.nativeAsset,
        amount: amount(native, 18),
        provenance,
      });
    }
    const hints = (await this.options.tokenHints?.(wallet, evm.chainId)) ?? [];
    const tokens = hints
      .map((hint) => parseAssetId(hint))
      .filter((parts) => parts.chainId === evm.chainId && parts.assetNamespace === 'erc20')
      .map((parts) => parts.assetReference as Hex);
    for (const group of chunk([...new Set(tokens)], TOKENS_PER_MULTICALL)) {
      const calls = group.flatMap((token) => erc20Calls(token, wallet.address as Hex));
      const results = await rpc.aggregate3(evm.multicall3, calls);
      group.forEach((token, i) => {
        const reading = decodeErc20(results.slice(3 * i, 3 * i + 3));
        if (reading.balance === undefined || reading.decimals === undefined || reading.balance === 0n) return;
        const id = assetId(evm.chainId, 'erc20', token);
        holdings.balances.push({
          chainId: evm.chainId,
          assetId: id,
          amount: amount(reading.balance, reading.decimals),
          provenance,
        });
        holdings.assets.push({ assetId: id, decimals: reading.decimals, symbol: reading.symbol, provenance });
      });
    }
    return holdings;
  }
}

/** A wallet is active on a chain when it has sent a transaction or holds the native coin. */
export class EvmRpcActivity extends EvmRpcAdapter implements ChainActivityProvider {
  async getActivity(request: ActivityRequest): Promise<ActivityReport> {
    const { ok, failed } = await this.perChain(request.wallet, request.chains, async (_evm, rpc) => {
      if ((await rpc.transactionCount(request.wallet.address)) > 0n) return true;
      return (await rpc.nativeBalance(request.wallet.address)) > 0n;
    });
    return {
      checked: ok.map((r) => r.chain),
      active: ok.filter((r) => r.value).map((r) => r.chain),
      failed,
    };
  }
}
