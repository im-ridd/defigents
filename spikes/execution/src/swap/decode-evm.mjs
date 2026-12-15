// Decodes the calldata the EVM aggregators built (scratch files from the curl probes) and checks what a
// signer must see: router, tokens, amount in, minimum out, recipient. Usage: node src/swap/decode-evm.mjs <dir>
import { readFileSync } from 'node:fs';
import { decodeFunctionData, parseAbi } from 'viem';

const dir = process.argv[2];
const read = (f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
const TAKER = '0x52908400098527886e0f7030069857d2e4169ee7';

const KYBER = parseAbi([
  'struct SwapDescriptionV2 { address srcToken; address dstToken; address[] srcReceivers; uint256[] srcAmounts; address[] feeReceivers; uint256[] feeAmounts; address dstReceiver; uint256 amount; uint256 minReturnAmount; uint256 flags; bytes permit; }',
  'struct SwapExecutionParams { address callTarget; address approveTarget; bytes targetData; SwapDescriptionV2 desc; bytes clientData; }',
  'function swap(SwapExecutionParams execution) payable returns (uint256, uint256)',
  'function swapSimpleMode(address caller, SwapDescriptionV2 desc, bytes executorData, bytes clientData) returns (uint256, uint256)',
]);
const VELORA = parseAbi([
  'struct GenericData { address srcToken; address destToken; uint256 fromAmount; uint256 toAmount; uint256 quotedAmount; bytes32 metadata; address beneficiary; }',
  'function swapExactAmountIn(address executor, GenericData swapData, uint256 partnerAndFee, bytes permit, bytes executorData) payable returns (uint256, uint256, uint256)',
]);
const LIFI = parseAbi([
  'struct SwapData { address callTo; address approveTo; address sendingAssetId; address receivingAssetId; uint256 fromAmount; bytes callData; bool requiresDeposit; }',
  'function swapTokensSingleV3ERC20ToERC20(bytes32 transactionId, string integrator, string referrer, address receiver, uint256 minAmountOut, SwapData swapData)',
  'function swapTokensSingleV3ERC20ToNative(bytes32 transactionId, string integrator, string referrer, address receiver, uint256 minAmountOut, SwapData swapData)',
  'function swapTokensSingleV3NativeToERC20(bytes32 transactionId, string integrator, string referrer, address receiver, uint256 minAmountOut, SwapData swapData) payable',
  'function swapTokensMultipleV3ERC20ToERC20(bytes32 transactionId, string integrator, string referrer, address receiver, uint256 minAmountOut, SwapData[] swapData)',
  'function swapTokensGeneric(bytes32 transactionId, string integrator, string referrer, address receiver, uint256 minAmountOut, SwapData[] swapData) payable',
]);

function report(name, to, data, abi, pick) {
  try {
    const { functionName, args } = decodeFunctionData({ abi, data });
    const f = pick(functionName, args);
    const recipientOk = f.recipient.toLowerCase() === TAKER;
    console.log(`${name}: ${to} ${functionName}\n  in ${f.amountIn} of ${f.tokenIn}\n  min out ${f.minOut} of ${f.tokenOut}\n  recipient ${f.recipient} (${recipientOk ? 'the taker' : 'NOT the taker'})${f.extra ? `\n  ${f.extra}` : ''}`);
  } catch (e) {
    console.log(`${name}: ${to} selector ${data.slice(0, 10)} not decoded: ${e.shortMessage ?? e.message}`);
  }
}

const kyber = read('kyber-build.json').data;
report('KyberSwap', kyber.routerAddress, kyber.data, KYBER, (fn, [a, b]) => {
  const d = fn === 'swap' ? a.desc : b;
  return { tokenIn: d.srcToken, tokenOut: d.dstToken, amountIn: d.amount, minOut: d.minReturnAmount, recipient: d.dstReceiver, extra: `fee receivers ${d.feeReceivers.length}, callTarget ${fn === 'swap' ? a.callTarget : a}` };
});

const velora = read('velora-build.json');
report('Velora', velora.to, velora.data, VELORA, (_fn, [executor, d, partnerAndFee]) => ({ tokenIn: d.srcToken, tokenOut: d.destToken, amountIn: d.fromAmount, minOut: d.toAmount, recipient: d.beneficiary, extra: `quoted ${d.quotedAmount}, executor ${executor}, partnerAndFee ${partnerAndFee}` }));

const lifi = read('lifi-quote.json').transactionRequest;
report('LI.FI', lifi.to, lifi.data, LIFI, (_fn, args) => {
  const swaps = Array.isArray(args[5]) ? args[5] : [args[5]];
  return { tokenIn: swaps[0].sendingAssetId, tokenOut: swaps.at(-1).receivingAssetId, amountIn: swaps[0].fromAmount, minOut: args[4], recipient: args[3], extra: `${swaps.length} inner call(s) to ${swaps.map((s) => s.callTo).join(', ')}, integrator "${args[1]}"` };
});
