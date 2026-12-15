// Jupiter Swap API V2 /build: raw instructions, and what a signer can check in them without trusting
// the API: program, amounts and slippage (fixed fields at the start of the data), and that the output
// goes to the taker's own token account. Usage: node src/swap/jupiter.mjs [inputMint] [outputMint] [amount]
import { createHash } from 'node:crypto';
import { ed25519 } from '@noble/curves/ed25519';
import { base58 } from '@scure/base';

const SOL = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const [input = SOL, output = USDC, amount = '100000000'] = process.argv.slice(2);
// Any public wallet works as taker for building; this is Raydium's AMM authority, a well-known address.
const TAKER = process.env.TAKER ?? '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1';
const JUPITER = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';

const disc = (name) => createHash('sha256').update(`global:${name}`).digest().subarray(0, 8).toString('hex');
const KNOWN = new Map(['route', 'shared_accounts_route', 'route_v2', 'shared_accounts_route_v2', 'exact_out_route_v2', 'shared_accounts_exact_out_route_v2'].map((n) => [disc(n), n]));

function onCurve(bytes) {
  try {
    ed25519.ExtendedPoint.fromHex(bytes);
    return true;
  } catch {
    return false;
  }
}

function findPda(seeds, programId) {
  for (let bump = 255; bump >= 0; bump--) {
    const h = createHash('sha256');
    for (const s of seeds) h.update(s);
    h.update(Uint8Array.of(bump)).update(base58.decode(programId)).update('ProgramDerivedAddress');
    const key = h.digest();
    if (!onCurve(key)) return base58.encode(key);
  }
  throw new Error('no PDA');
}

const ata = (owner, mint, tokenProgram) => findPda([base58.decode(owner), base58.decode(tokenProgram), base58.decode(mint)], ATA);

const url = `https://api.jup.ag/swap/v2/build?inputMint=${input}&outputMint=${output}&amount=${amount}&taker=${TAKER}&slippageBps=50`;
const started = performance.now();
const res = await fetch(url);
const build = await res.json();
console.log(`/build ${res.status} in ${Math.round(performance.now() - started)} ms`);
if (!res.ok) {
  console.log(build);
  process.exit(1);
}
console.log(`quote: in ${build.inAmount} out ${build.outAmount} min ${build.otherAmountThreshold} slippage ${build.slippageBps} bps, ${build.routePlan.length} legs (${build.routePlan.map((l) => l.swapInfo.label).join(', ')})`);

const swap = build.swapInstruction;
const data = Buffer.from(swap.data, 'base64');
const kind = KNOWN.get(data.subarray(0, 8).toString('hex')) ?? 'unknown';
console.log(`swap instruction: program ${swap.programId === JUPITER ? 'Jupiter v6' : swap.programId}, ${kind}, ${swap.accounts.length} accounts, ${data.length} bytes`);
if (kind.endsWith('_v2')) {
  // v2 args: [disc 8][id u8 for shared][in_amount u64][quoted_out u64][slippage u16][platform_fee u16][positive_slippage u16][route_plan vec]
  let o = 8 + (kind.startsWith('shared') ? 1 : 0);
  const inAmount = data.readBigUInt64LE(o);
  const quoted = data.readBigUInt64LE(o + 8);
  const slippage = data.readUInt16LE(o + 16);
  const platformFee = data.readUInt16LE(o + 18);
  const minOut = quoted - (quoted * BigInt(slippage)) / 10_000n;
  console.log(`decoded: in ${inAmount} quotedOut ${quoted} slippage ${slippage} bps platformFee ${platformFee} bps → min out ≈ ${minOut} (API says ${build.otherAmountThreshold})`);
  const matches = String(inAmount) === build.inAmount && String(quoted) === build.outAmount && slippage === build.slippageBps;
  console.log(`decoded amounts match the quote: ${matches}`);
}

const outProgram = swap.accounts.some((a) => a.pubkey === TOKEN_2022) ? 'maybe 2022' : TOKEN;
const myOut = ata(TAKER, output, TOKEN);
const myIn = ata(TAKER, input, TOKEN);
const where = (key) => swap.accounts.findIndex((a) => a.pubkey === key);
console.log(`taker ${TAKER}: source ATA ${myIn} at index ${where(myIn)}, destination ATA ${myOut} at index ${where(myOut)} (token program ${outProgram})`);
console.log(`signers in the swap instruction: ${swap.accounts.filter((a) => a.isSigner).map((a) => a.pubkey).join(', ')}`);
console.log(`other instructions: setup ${build.setupInstructions.map((i) => i.programId.slice(0, 8)).join(' ')} | cleanup ${build.cleanupInstruction?.programId.slice(0, 8) ?? '-'} | other ${build.otherInstructions?.length ?? 0} | tip ${build.tipInstruction ? 'yes' : 'no'} | lookup tables ${Object.keys(build.addressesByLookupTableAddress ?? {}).length}`);
