import { toEventSelector, type Hex } from 'viem';
import { AAVE_V3_POOLS } from '../protocols/aave.ts';
import type { DecodeContext, ProtocolDecoder } from './ports.ts';

function topicAddress(topic: Hex | undefined): string {
  return topic ? `0x${topic.slice(26)}`.toLowerCase() : '';
}

const AAVE_EVENTS = new Map<string, string>([
  [toEventSelector('Supply(address,address,address,uint256,uint16)'), 'supply'],
  [toEventSelector('Withdraw(address,address,address,uint256)'), 'withdraw'],
  [toEventSelector('Borrow(address,address,address,uint256,uint8,uint256,uint16)'), 'borrow'],
  [toEventSelector('Repay(address,address,address,uint256,bool)'), 'repay'],
  [toEventSelector('ReserveUsedAsCollateralEnabled(address,address)'), 'collateral-on'],
  [toEventSelector('ReserveUsedAsCollateralDisabled(address,address)'), 'collateral-off'],
  [toEventSelector('LiquidationCall(address,address,address,uint256,uint256,address,bool)'), 'liquidation'],
]);

const aaveV3: ProtocolDecoder = {
  id: 'aave-v3',
  classify(ctx: DecodeContext): string[] {
    const pool = AAVE_V3_POOLS[ctx.chain]?.toLowerCase();
    if (!pool) return [];
    return ctx.receipt.logs
      .filter((l) => l.address === pool)
      .flatMap((l) => {
        const action = l.topics[0] ? AAVE_EVENTS.get(l.topics[0]) : undefined;
        return action ? [`aave-v3:${action}`] : [];
      });
  },
};

const COW_SETTLEMENT = '0x9008d19f58aabd9ed0d60971565aa8510560ab41';
const COW_TRADE = toEventSelector('Trade(address,address,address,uint256,uint256,uint256,bytes)');

const cowSwap: ProtocolDecoder = {
  id: 'cow',
  classify(ctx: DecodeContext): string[] {
    const traded = ctx.receipt.logs.some(
      (l) => l.address === COW_SETTLEMENT && l.topics[0] === COW_TRADE && topicAddress(l.topics[1]) === ctx.owner,
    );
    return traded ? ['cow:trade'] : [];
  },
};

/**
 * Hyperliquid deposits from Arbitrum: either a USDC transfer to the legacy Bridge2, or the newer
 * Circle CCTP route through `CctpExtension` (USDC burned on Arbitrum, minted on Hyperliquid, fast-transfer fee).
 */
const HYPERLIQUID_BRIDGE2 = '0x2df1c51e09aecf9cacb7bc98cb1742757f163df7';
const HYPERLIQUID_CCTP_EXTENSION = '0xa95d9c1f655341597c94393fddc30cf3c08e4fce';

const hyperliquidBridge: ProtocolDecoder = {
  id: 'hyperliquid-bridge',
  classify(ctx: DecodeContext): string[] {
    if (ctx.chain !== 'arbitrum') return [];
    const out = (address: string) => ctx.movements.some((m) => m.direction === 'out' && m.counterparty === address);
    const labels: string[] = [];
    if (out(HYPERLIQUID_BRIDGE2)) labels.push('hyperliquid:deposit (Bridge2)');
    if (out(HYPERLIQUID_CCTP_EXTENSION)) labels.push('hyperliquid:deposit (CCTP)');
    if (ctx.movements.some((m) => m.direction === 'in' && m.counterparty === HYPERLIQUID_BRIDGE2)) labels.push('hyperliquid:withdrawal');
    return labels;
  },
};

const APPROVAL = toEventSelector('Approval(address,address,uint256)');
const MAX_UINT_HEX = `0x${'f'.repeat(64)}`;

const erc20Approval: ProtocolDecoder = {
  id: 'erc20',
  classify(ctx: DecodeContext): string[] {
    // Transfers that consume an allowance also emit Approval in some tokens: only count explicit approve() calls.
    if (ctx.tx.from !== ctx.owner || ctx.movements.length > 0) return [];
    return ctx.receipt.logs
      .filter((l) => l.topics[0] === APPROVAL && l.topics.length === 3 && topicAddress(l.topics[1]) === ctx.owner)
      .map((l) => (l.data === MAX_UINT_HEX ? 'erc20:approve-illimitato' : 'erc20:approve'));
  },
};

/** Fallback when no protocol decoder recognised the transaction. */
export function genericLabel(ctx: DecodeContext): string {
  const hasIn = ctx.movements.some((m) => m.direction === 'in');
  const hasOut = ctx.movements.some((m) => m.direction === 'out');
  if (ctx.tx.from !== ctx.owner) return hasIn ? 'receive (tx di terzi)' : 'evento di terzi';
  if (!ctx.receipt.success) return 'fallita';
  if (hasIn && hasOut) return 'scambio';
  if (hasOut) return 'send';
  if (hasIn) return 'receive';
  return 'chiamata a contratto';
}

export const PROTOCOL_DECODERS: readonly ProtocolDecoder[] = [aaveV3, cowSwap, hyperliquidBridge, erc20Approval];
