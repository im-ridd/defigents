import { amount, formatUnits, type SwapStage } from '@defigents/core';
import { eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { raiseAlert } from './alerts.ts';
import type { Transaction } from './client.ts';
import { assets, chains, managedWallets, swapOrders } from './schema/index.ts';

/**
 * The alert of a swap (Agents 3-8b, ADR 0043), raised by the API when it is placed and by the engine
 * when it ends, inside the same transaction as the change it tells: the facts come from the swap
 * itself (amounts in whole units, symbols, the chain's name).
 */

const sellAssets = alias(assets, 'sell_assets');
const buyAssets = alias(assets, 'buy_assets');
/** Each stage of a swap is told once. */
const COOLDOWN_SECONDS = 86_400;

function whole(units: string, decimals: number | null): string {
  return decimals === null ? units : formatUnits(amount(BigInt(units), decimals));
}

/** Call it inside `withTenant`: it reads the swap through the workspace's policy. */
export async function raiseSwapAlert(
  tx: Transaction,
  swapId: string,
  stage: SwapStage,
  reason: string | null = null,
): Promise<void> {
  const [row] = await tx
    .select({
      sold: swapOrders.sellAmount,
      minimum: swapOrders.minBuy,
      wallet: managedWallets.name,
      network: chains.name,
      sellSymbol: sellAssets.symbol,
      sellDecimals: sellAssets.decimals,
      buySymbol: buyAssets.symbol,
      buyDecimals: buyAssets.decimals,
    })
    .from(swapOrders)
    .innerJoin(managedWallets, eq(managedWallets.id, swapOrders.walletId))
    .leftJoin(chains, eq(chains.id, swapOrders.chain))
    .leftJoin(sellAssets, eq(sellAssets.id, swapOrders.sellAsset))
    .leftJoin(buyAssets, eq(buyAssets.id, swapOrders.buyAsset))
    .where(eq(swapOrders.id, swapId));
  if (row === undefined) return;
  await raiseAlert(
    tx,
    {
      kind: 'agents.trading.swap',
      data: {
        stage,
        wallet: row.wallet,
        network: row.network ?? 'its network',
        sold: whole(row.sold, row.sellDecimals),
        sellSymbol: row.sellSymbol ?? 'tokens',
        minimum: whole(row.minimum, row.buyDecimals),
        buySymbol: row.buySymbol ?? 'tokens',
        reason,
      },
    },
    { dedupKey: `swap:${swapId}:${stage}`, cooldownSeconds: COOLDOWN_SECONDS },
  );
}
