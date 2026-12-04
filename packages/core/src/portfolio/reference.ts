import { assetId, chainId, evmChainId, nativeAssetId, type AssetId } from '../ids/caip.ts';

/**
 * Assets priced at every round whatever the wallets hold, so totals can also be shown in euros and
 * bitcoin: Circle's EURC on Ethereum stands for the euro (a regulated euro stablecoin), BTC for itself.
 */
export const EUR_REFERENCE: AssetId = assetId(evmChainId(1), 'erc20', '0x1abaea1f7c830bd89acc67ec4af516284b1bc33c');
export const BTC_REFERENCE: AssetId = nativeAssetId(chainId('bip122', '000000000019d6689c085ae165831e93'), 0);
export const REFERENCE_ASSETS: readonly AssetId[] = [EUR_REFERENCE, BTC_REFERENCE];
