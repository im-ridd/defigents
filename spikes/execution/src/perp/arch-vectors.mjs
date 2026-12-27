// Agents 9-5: our signatures against the examples Arch publishes in its SDK (pinned commit). Nothing is sent.
// Run from the repository root: node spikes/execution/src/perp/arch-vectors.mjs
import { digest, encode, hex, signed } from './arch-client.mjs';

const COMMIT = process.env.ARCH_SDK_COMMIT ?? '7838b0aea86239f558cf36df52e4f6e4cd89bc6c';
const vectors = await (await fetch(`https://raw.githubusercontent.com/Arch-Network/arch-perps-sdk/${COMMIT}/python/tests/fixtures/signatures.json`)).json();
const strip = ({ signer: _s, signature: _g, ...message }) => message;
for (const { name, tag, borsh, signed: theirs } of vectors.messages) {
  const usable = encode[tag] && !['rfq'].includes((theirs.order ?? theirs).kind?.type);
  if (!usable) { console.log(`${name} (${tag}): not needed by the app, skipped`); continue; }
  const message = strip(theirs);
  const sameBytes = hex(encode[tag](message)) === borsh;
  const ours = signed(vectors.exchange, tag, message, vectors.secret_key, new Uint8Array(32));
  console.log(`${name} (${tag}): bytes ${sameBytes ? 'equal' : 'DIFFERENT'}, signature ${ours.signature === theirs.signature ? 'equal' : 'DIFFERENT'}`);
}
// The wallet signs these as text: the text is compared here, the wallet signature itself on real transactions (arch-chain).
for (const { name, tag, body, challenge } of vectors.owner_messages) {
  if (!encode[tag]) { console.log(`${name} (${tag}): not needed by the app, skipped`); continue; }
  console.log(`${name} (${tag}): text to sign ${hex(digest(vectors.exchange, tag, body)) === challenge ? 'equal' : 'DIFFERENT'}`);
}
