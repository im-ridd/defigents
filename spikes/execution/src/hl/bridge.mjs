// Which USDC each Bridge2 accepts (mainnet Arbitrum, testnet Arbitrum Sepolia).
import { createPublicClient, http, parseAbi } from 'viem';
import { arbitrum, arbitrumSepolia } from 'viem/chains';
const abi = parseAbi(['function usdcToken() view returns (address)', 'function symbol() view returns (string)', 'function decimals() view returns (uint8)']);
for (const [chain, bridge] of [[arbitrum, '0x2df1c51e09aecf9cacb7bc98cb1742757f163df7'], [arbitrumSepolia, '0x08cfc1B6b2dCF36A1480b99353A354AA8AC56f89']]) {
  const client = createPublicClient({ chain, transport: http() });
  try {
    const usdc = await client.readContract({ address: bridge, abi, functionName: 'usdcToken' });
    const [symbol, decimals] = await Promise.all([client.readContract({ address: usdc, abi, functionName: 'symbol' }), client.readContract({ address: usdc, abi, functionName: 'decimals' })]);
    console.log(`${chain.name}: bridge ${bridge} takes ${symbol} (${decimals} decimals) at ${usdc}`);
  } catch (e) {
    console.log(`${chain.name}: ${e.shortMessage ?? e.message}`);
  }
}
