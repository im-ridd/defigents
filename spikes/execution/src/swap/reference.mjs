// Reference price for synthetic orders: Hyperliquid's mainnet mid against the price a swap would get now.
const mids = await (await fetch('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'allMids' }) })).json();
const jup = await (await fetch('https://api.jup.ag/swap/v2/build?inputMint=So11111111111111111111111111111111111111112&outputMint=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&amount=1000000000&taker=5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1&slippageBps=50')).json();
const kyber = await (await fetch('https://aggregator-api.kyberswap.com/arbitrum/api/v1/routes?tokenIn=0x82aF49447D8a07e3bd95BD0d56f35241523fBab1&tokenOut=0xaf88d065e77c8cC2239327C5EDb3A432268e5831&amountIn=1000000000000000000', { headers: { 'x-client-id': 'defigents-spike' } })).json();
const solSwap = Number(jup.outAmount) / 1e6; // 1 SOL in USDC
const ethSwap = Number(kyber.data.routeSummary.amountOut) / 1e6; // 1 WETH in USDC
const bps = (a, b) => (((a - b) / b) * 10_000).toFixed(1);
console.log(`SOL: Hyperliquid mid ${mids.SOL} · Jupiter 1 SOL → ${solSwap} USDC · difference ${bps(solSwap, Number(mids.SOL))} bps`);
console.log(`ETH: Hyperliquid mid ${mids.ETH} · Kyber 1 WETH → ${ethSwap} USDC (Arbitrum) · difference ${bps(ethSwap, Number(mids.ETH))} bps`);
