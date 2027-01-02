import type { SwapFeeHolder } from '@defigents/core';
import { swapFeesHeldData, type SwapFeesHeldResult } from '@defigents/jobs';
import { errorText, log } from '../log.ts';

type Service = SwapFeesHeldResult['services'][number];

async function heldBy(holder: SwapFeeHolder, account: string): Promise<Service> {
  const { id } = holder;
  try {
    const held = await holder.held(account);
    return { id, held: held.map(({ symbol, decimals, units }) => ({ symbol, decimals, units: units.toString() })) };
  } catch (error) {
    log.warn('swap fees held not read', { service: id, error: errorText(error) });
    return { id, held: null };
  }
}

/** Our fee that each service holds until we withdraw it; one that does not answer does not hide the others. */
export async function swapFeesHeld(holders: readonly SwapFeeHolder[], data: unknown): Promise<SwapFeesHeldResult> {
  const { account } = swapFeesHeldData.parse(data);
  return { services: await Promise.all(holders.map((holder) => heldBy(holder, account))) };
}
