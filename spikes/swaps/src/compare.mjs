import { appendFileSync } from 'node:fs';
import { DEPOSIT_SWAP_COINS as C } from '@defigents/core';
import { HttpClient, ProviderGate, DEFAULT_GATE_POLICY, systemClock } from '@defigents/providers';
import * as A from '@defigents/adapters-deposit-swaps';
import { KrakenPrices, isKrakenRateLimit } from '@defigents/adapters-prices';
import { encodeFunctionData, decodeFunctionResult, parseAbi } from '../../packages/adapters-swaps/node_modules/viem/_esm/index.js';
const OUT = process.env.OUT, ROUNDS = Number(process.env.ROUNDS ?? 1), LIFI = process.env.LIFI === '1', PAUSE = Number(process.env.PAUSE ?? 0) * 1000;
const http = (s, ms, o = {}) => new HttpClient(new ProviderGate(s, { ...DEFAULT_GATE_POLICY, minIntervalMs: ms }, { clock: systemClock }), o);
const deposit = [
  new A.NearIntentsQuotes({ http: http('near-intents', 300, { answeredStatuses: A.NEAR_INTENTS_ANSWERED_STATUSES }), apiKey: process.env.INTENTS_API_KEY || undefined, feeRecipient: A.QUOTE_FEE_ACCOUNTS.nearIntents }),
  new A.RelayQuotes({ http: http('relay', 1300, { answeredStatuses: A.RELAY_ANSWERED_STATUSES }), apiKey: process.env.RELAY_API_KEY || undefined, feeRecipient: A.QUOTE_FEE_ACCOUNTS.relay }),
  new A.ChainflipQuotes({ http: http('chainflip', 300, { answeredStatuses: A.CHAINFLIP_ANSWERED_STATUSES }) }),
  new A.ExolixQuotes({ http: http('exolix', 500, { answeredStatuses: A.EXOLIX_ANSWERED_STATUSES }), clock: systemClock }),
  new A.FixedFloatQuotes({ http: http('fixedfloat', 500, { timeoutMs: 30_000 }), clock: systemClock }),
];
const kraken = new KrakenPrices({ http: http('kraken', 1000, { detectRateLimit: isKrakenRateLimit }) });
const EVM = '0x52908400098527886E0F7030069857D2E4169EE7', SOL = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1', BTC = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', TRON = 'TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G', LTC = 'LVg2kJoFNg45Nbpy53h7Fe1wKyeXVRhMH9';
const Z = '0x0000000000000000000000000000000000000000', EE = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE';
const WETH = { 1: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', 42161: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1' };
const RPC = { 1: 'https://ethereum-rpc.publicnode.com', 42161: 'https://arb1.arbitrum.io/rpc' };
// net: the network's name here; a: the token address (null for the network's own coin)
const N = {
  btc: { net: 'btc', a: null, lifi: [20000000000001, 'bitcoin'], sym: 3652501241, to: BTC },
  ltc: { net: 'ltc', a: null, sym: 200002, to: LTC },
  eth: { net: 1, a: null, lifi: [1, Z], sym: 1, to: EVM },
  ethArbitrum: { net: 42161, a: null, lifi: [42161, Z], sym: 42161, to: EVM },
  usdcEthereum: { net: 1, a: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', sym: 1, to: EVM },
  usdcArbitrum: { net: 42161, a: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', sym: 42161, to: EVM },
  sol: { net: 'sol', a: null, lifi: [1151111081099710, '11111111111111111111111111111111'], sym: 5426, to: SOL },
  usdcSolana: { net: 'sol', a: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', sym: 5426, to: SOL },
  usdtTron: { net: 'tron', a: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', sym: 728126428, to: TRON },
};
const lifiOf = (n) => n.lifi ?? [n.net === 'sol' ? 1151111081099710 : n.net === 'tron' ? 728126428 : n.net, n.a];
const PAIRS = [
  ['ethArbitrum', 'usdcArbitrum'], ['usdcArbitrum', 'ethArbitrum'], ['eth', 'usdcEthereum'], ['usdcEthereum', 'eth'], ['sol', 'usdcSolana'], ['usdcSolana', 'sol'],
  ['eth', 'ethArbitrum'], ['usdcArbitrum', 'usdcEthereum'], ['usdcArbitrum', 'usdcSolana'], ['usdcArbitrum', 'sol'], ['sol', 'usdcArbitrum'], ['eth', 'sol'], ['usdcSolana', 'eth'], ['ethArbitrum', 'usdcEthereum'],
  ['btc', 'eth'], ['btc', 'usdtTron'], ['btc', 'usdcArbitrum'], ['eth', 'btc'], ['sol', 'btc'], ['usdtTron', 'btc'], ['usdtTron', 'usdcArbitrum'], ['usdcArbitrum', 'usdtTron'], ['ltc', 'btc'], ['usdcEthereum', 'ltc'],
];
const SIZES = (process.env.SIZES ?? '120,1000,5000').split(',').map(Number);
const j = async (url, init = {}, ms = 25000) => {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
  const t = await r.text(); let b; try { b = JSON.parse(t); } catch { throw new Error(`HTTP ${r.status} not JSON`); }
  if (!r.ok) throw new Error(`HTTP ${r.status} ${t.slice(0, 160)}`);
  return b;
};
const post = (url, body, ms) => j(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, ms);
const evm = (n) => typeof n.net === 'number';
const same = (s, b) => s.net === b.net;
const V3 = parseAbi(['struct P { address tokenIn; address tokenOut; uint256 amountIn; uint24 fee; uint160 sqrtPriceLimitX96; }', 'function quoteExactInputSingle(P params) returns (uint256 amountOut, uint160, uint32, uint256 gasEstimate)']);
const V4 = parseAbi(['struct K { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }', 'struct Q { K poolKey; bool zeroForOne; uint128 exactAmount; bytes hookData; }', 'function quoteExactInputSingle(Q params) returns (uint256 amountOut, uint256 gasEstimate)']);
const V4Q = { 1: '0x52f0e24d1c21c8a0cb1e5a5dd6198556bd9e1203', 42161: '0x3972c00f7ed4885e145823eb7c655375d275a1c5' };
const call = async (net, to, abi, args) => {
  const r = await post(RPC[net], { jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data: encodeFunctionData({ abi, functionName: 'quoteExactInputSingle', args }) }, 'latest'] });
  if (r.error) throw new Error(r.error.message); return decodeFunctionResult({ abi, functionName: 'quoteExactInputSingle', data: r.result });
};
const bestOf = async (asks) => { const ok = (await Promise.allSettled(asks)).filter((r) => r.status === 'fulfilled').map((r) => r.value).sort((a, b) => (BigInt(a.out) > BigInt(b.out) ? -1 : 1)); if (!ok.length) throw new Error('no pool'); return ok[0]; };
// Each answers { out, gas? (units), extraUsd? } : before the cost of our own transaction, which is counted apart.
const ours = {
  kyberswap: { can: (s, b) => evm(s) && same(s, b), ask: async (s, b, x) => { const r = (await j(`https://aggregator-api.kyberswap.com/${s.net === 1 ? 'ethereum' : 'arbitrum'}/api/v1/routes?tokenIn=${s.a ?? EE}&tokenOut=${b.a ?? EE}&amountIn=${x}`)).data.routeSummary; return { out: r.amountOut, gas: Number(r.gas), via: [...new Set(r.route.flat().map((p) => p.exchange))].join(',') }; } },
  velora: { can: (s, b) => evm(s) && same(s, b), ask: async (s, b, x, sc, bc) => { const r = (await j(`https://api.paraswap.io/prices?srcToken=${s.a ?? EE}&destToken=${b.a ?? EE}&amount=${x}&srcDecimals=${sc.decimals}&destDecimals=${bc.decimals}&side=SELL&network=${s.net}&version=6.2`)).priceRoute; return { out: r.destAmount, gas: Number(r.gasCost), via: [...new Set(r.bestRoute.flatMap((p) => p.swaps.flatMap((q) => q.swapExchanges.map((e) => e.exchange))))].join(',') }; } },
  openocean: { can: (s, b) => evm(s) && same(s, b), ask: async (s, b, x) => { const r = await j(`https://open-api.openocean.finance/v4/${s.net}/quote?inTokenAddress=${s.a ?? EE}&outTokenAddress=${b.a ?? EE}&amountDecimals=${x}&gasPriceDecimals=100000000&slippage=0.5`); if (!r.data?.outAmount) throw new Error(JSON.stringify(r).slice(0, 120)); return { out: r.data.outAmount, gas: Number(r.data.estimatedGas) }; } },
  cow: { can: (s, b) => evm(s) && same(s, b), ask: async (s, b, x) => { const q = await post(`https://api.cow.fi/${s.net === 1 ? 'mainnet' : 'arbitrum_one'}/api/v1/quote`, { sellToken: s.a ?? WETH[s.net], buyToken: b.a ?? EE, from: EVM, receiver: EVM, kind: 'sell', sellAmountBeforeFee: String(x) }); return { out: String((BigInt(q.quote.buyAmount) * (10000n - BigInt(Math.round(Number(q.protocolFeeBps ?? 0) )))) / 10000n), gas: s.a ? 0 : 45000 }; } },
  bebop: { can: (s, b) => evm(s) && same(s, b) , ask: async (s, b, x) => { const r = await j(`https://api.bebop.xyz/pmm/${s.net === 1 ? 'ethereum' : 'arbitrum'}/v3/quote?sell_tokens=${s.a ?? WETH[s.net]}&buy_tokens=${b.a ?? WETH[b.net]}&sell_amounts=${x}&taker_address=${EVM}&gasless=false&skip_validation=true`); const t = Object.values(r.buyTokens ?? {})[0]; if (!t) throw new Error(JSON.stringify(r).slice(0, 120)); return { out: t.amount, gas: 180000 }; } },
  uniswapV3: { can: (s, b) => evm(s) && same(s, b), ask: (s, b, x) => bestOf([100, 500, 3000].map(async (fee) => { const r = await call(s.net, '0x61fFE014bA17989E743c5F6cB21bF9697530B21e', V3, [{ tokenIn: s.a ?? WETH[s.net], tokenOut: b.a ?? WETH[b.net], amountIn: BigInt(x), fee, sqrtPriceLimitX96: 0n }]); return { out: String(r[0]), gas: Number(r[3]) + 60000, via: String(fee) }; })) },
  uniswapV4: { can: (s, b) => evm(s) && same(s, b), ask: (s, b, x) => bestOf([[100, 1], [500, 10], [3000, 60]].map(async ([fee, tickSpacing]) => { const zeroForOne = s.a === null; const r = await call(s.net, V4Q[s.net], V4, [{ poolKey: { currency0: Z, currency1: s.a ?? b.a, fee, tickSpacing, hooks: Z }, zeroForOne, exactAmount: BigInt(x), hookData: '0x' }]); return { out: String(r[0]), gas: Number(r[1]) + 60000, via: String(fee) }; })) },
  jupiterV1: { can: (s, b) => s.net === 'sol' && same(s, b), ask: async (s, b, x) => { const m = (n) => n.a ?? 'So11111111111111111111111111111111111111112'; const r = await j(`https://lite-api.jup.ag/swap/v1/quote?inputMint=${m(s)}&outputMint=${m(b)}&amount=${x}&slippageBps=50`); return { out: r.outAmount, via: r.routePlan.map((p) => p.swapInfo.label).join(',') }; } },
  jupiterV2: { can: (s, b) => s.net === 'sol' && same(s, b), ask: async (s, b, x) => { const m = (n) => n.a ?? 'So11111111111111111111111111111111111111112'; const r = await j(`https://api.jup.ag/swap/v2/order?inputMint=${m(s)}&outputMint=${m(b)}&amount=${x}`); return { out: r.outAmount, via: r.router }; } },
  raydium: { can: (s, b) => s.net === 'sol' && same(s, b), ask: async (s, b, x) => { const m = (n) => n.a ?? 'So11111111111111111111111111111111111111112'; const r = await j(`https://transaction-v1.raydium.io/compute/swap-base-in?inputMint=${m(s)}&outputMint=${m(b)}&amount=${x}&slippageBps=50&txVersion=V0`); return { out: r.data.outputAmount }; } },
  dflow: { can: (s, b) => s.net === 'sol' && same(s, b), ask: async (s, b, x) => { const m = (n) => n.a ?? 'So11111111111111111111111111111111111111112'; const r = await j(`https://dev-quote-api.dflow.net/quote?inputMint=${m(s)}&outputMint=${m(b)}&amount=${x}&slippageBps=50`); return { out: r.outAmount }; } },
  lifi: { can: (s, b) => LIFI && s.net !== 'ltc' && b.net !== 'ltc' && s.net !== 'tron', ask: async (s, b, x) => { const [f, t] = [lifiOf(s), lifiOf(b)]; const r = await j(`https://li.quest/v1/quote?fromChain=${f[0]}&toChain=${t[0]}&fromToken=${f[1]}&toToken=${t[1]}&fromAmount=${x}&fromAddress=${s.to}&toAddress=${b.to}`, {}, 40000); const e = r.estimate; return { out: e.toAmount, gasUsd: (e.gasCosts ?? []).reduce((n, g) => n + Number(g.amountUSD), 0), extraUsd: (e.feeCosts ?? []).filter((c) => !c.included).reduce((n, c) => n + Number(c.amountUSD), 0), via: r.tool, seconds: e.executionDuration }; } },
  debridge: { can: (s, b) => !same(s, b) && [s, b].every((n) => evm(n) || n.net === 'sol'), ask: async (s, b, x, _sc, _bc, px) => { const id = (n) => (n.net === 'sol' ? 7565164 : n.net), t = (n) => n.a ?? (n.net === 'sol' ? '11111111111111111111111111111111' : Z); const r = await j(`https://dln.debridge.finance/v1.0/dln/order/create-tx?srcChainId=${id(s)}&srcChainTokenIn=${t(s)}&srcChainTokenInAmount=${x}&dstChainId=${id(b)}&dstChainTokenOut=${t(b)}&dstChainTokenOutAmount=auto&prependOperatingExpenses=false`); return { out: r.estimation.dstChainTokenOut.recommendedAmount, gas: 350000, extraUsd: (Number(r.fixFee) / (s.net === 'sol' ? 1e9 : 1e18)) * (s.net === 'sol' ? px.sol : px.eth), seconds: r.order.approximateFulfillmentDelay }; } },
  across: { can: (s, b) => !same(s, b) && evm(s) && evm(b), ask: async (s, b, x) => { const r = await j(`https://app.across.to/api/swap/approval?tradeType=exactInput&amount=${x}&inputToken=${s.a ?? Z}&originChainId=${s.net}&outputToken=${b.a ?? Z}&destinationChainId=${b.net}&depositor=${EVM}&recipient=${EVM}&skipOriginTxEstimation=true`); return { out: r.expectedOutputAmount, gas: 250000, seconds: r.expectedFillTime }; } },
  mayan: { can: (s, b) => !same(s, b) && [s, b].every((n) => evm(n) || n.net === 'sol'), ask: async (s, b, x) => { const ch = (n) => (n.net === 'sol' ? 'solana' : n.net === 1 ? 'ethereum' : 'arbitrum'); const r = await j(`https://price-api.mayan.finance/v3/quote?swift=true&mctp=true&fastMctp=true&wormhole=true&onlyDirect=false&amountIn64=${x}&fromToken=${s.a ?? Z}&fromChain=${ch(s)}&toToken=${b.a ?? Z}&toChain=${ch(b)}&slippageBps=50&referrerBps=0&solanaProgram=FC4eXxkyrMPTjiYUpp4EAnkmwMbQyZ6NDCh1kfLn6vsf&forwarderAddress=0x337685fdaB40D39bd02028545a4FfA7D287cC3E2&sdkVersion=13_0_0`); const q = r.quotes.toSorted((p, o) => o.expectedAmountOut - p.expectedAmountOut)[0]; if (!q) throw new Error('no route'); return { outWhole: q.expectedAmountOut, gas: 300000, via: q.type, seconds: q.etaSeconds }; } },
  symbiosis: { can: (s, b) => !same(s, b), ask: async (s, b, x, sc, bc) => { const r = await post('https://api.symbiosis.finance/crosschain/v1/swap', { tokenAmountIn: { address: s.a ?? '', chainId: s.sym, decimals: sc.decimals, symbol: sc.symbol, amount: String(x) }, tokenOut: { address: b.a ?? '', chainId: b.sym, decimals: bc.decimals, symbol: bc.symbol }, from: s.to, to: b.to, slippage: 100, ...(s.net === 'btc' ? { refundAddress: BTC } : {}) }, 40000); return { out: r.tokenAmountOut.amount, gas: 350000, via: [...new Set((r.fees ?? []).map((f) => f.provider))].join(','), seconds: r.estimatedTime }; } },
};
const price = async () => { const list = [C.btc, C.eth, C.sol, C.ltc, C.usdtTron, C.usdcArbitrum]; const { prices } = await kraken.getPrices({ assets: list.map((c) => c.asset) }); const of = (c) => Number(prices.find((p) => p.assetId === c.asset).usd); return { btc: of(C.btc), eth: of(C.eth), sol: of(C.sol), ltc: of(C.ltc), usdtTron: of(C.usdtTron), usdc: of(C.usdcArbitrum) }; };
const pxOf = (px, k) => px[k] ?? (k.startsWith('usdc') ? px.usdc : px.eth);
const gasPrice = async (net) => Number(BigInt((await post(RPC[net], { jsonrpc: '2.0', id: 1, method: 'eth_gasPrice', params: [] })).result)) / 1e18;
for (let round = 0; round < ROUNDS; round += 1) {
  if (round) await new Promise((r) => setTimeout(r, PAUSE));
  const gp = { 1: await gasPrice(1), 42161: await gasPrice(42161) };
  const t0 = Date.now();
  for (const [sk, bk] of PAIRS) for (const usd of SIZES) {
    const [s, b, sc, bc] = [N[sk], N[bk], C[sk], C[bk]];
    let px; try { px = await price(); } catch (e) { console.log('no price', e.message); continue; }
    const [ps, pb] = [pxOf(px, sk), pxOf(px, bk)];
    const units = BigInt(Math.round((usd / ps) * 1e8)) * 10n ** BigInt(Math.max(0, sc.decimals - 8)) / 10n ** BigInt(Math.max(0, 8 - sc.decimals));
    const sent = (Number(units) / 10 ** sc.decimals) * ps;
    const at = new Date().toISOString();
    const row = (id, kind, o) => appendFileSync(OUT, JSON.stringify({ at, round, sell: sk, buy: bk, usd, id, kind, ...o }) + '\n');
    const value = (out) => (Number(out) / 10 ** bc.decimals) * pb;
    await Promise.all([
      ...deposit.map(async (q) => { if (!q.supports(sc.asset, bc.asset)) return row(q.id, 'address', { missing: 'unsupported' }); try { const r = await q.quote({ sell: sc.asset, buy: bc.asset, amount: units, recipient: A.QUOTE_ADDRESSES.get(bc.asset), refundTo: A.QUOTE_ADDRESSES.get(sc.asset), appFeeBps: 0 }); row(q.id, 'address', { cost: 100 * (1 - value(r.expectedBuy) / sent), min: r.minBuy === null ? null : 100 * (1 - value(r.minBuy) / sent), seconds: r.seconds }); } catch (e) { row(q.id, 'address', { missing: String(e.reason ?? e.message).slice(0, 140) }); } }),
      ...Object.entries(ours).filter(([, p]) => p.can(s, b)).map(async ([id, p]) => { const t = Date.now(); try { const r = await p.ask(s, b, units, sc, bc, px); const v = r.outWhole === undefined ? value(r.out) : Number(r.outWhole) * pb; const gasUsd = r.gasUsd ?? (evm(s) ? (r.gas ?? 0) * gp[s.net] * px.eth : 0); row(id, 'signed', { cost: 100 * (1 - (v - (r.extraUsd ?? 0)) / sent), gasUsd, via: r.via, seconds: r.seconds ?? null, ms: Date.now() - t }); } catch (e) { row(id, 'signed', { missing: e.message.slice(0, 160) }); } }),
    ]);
  }
  console.log('round', round, Math.round((Date.now() - t0) / 1000), 's', JSON.stringify(gp));
}
