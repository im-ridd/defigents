import { LOGO_MAX_BYTES, type LogoMime } from '@defigents/api-contract';
import { InvalidLogoError } from '../errors.ts';

/** The first bytes of each image type a card accepts. */
const SIGNATURES: Readonly<Record<LogoMime, (bytes: Buffer) => boolean>> = {
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': (b) => b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
  'image/webp': (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP',
};

/**
 * The bytes of a logo (A8), checked: what they are must be what the type says (an SVG or a page
 * renamed `.png` is refused), and no bigger than the limit.
 */
export function logoBytes(mime: LogoMime, base64: string): Buffer {
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length === 0 || bytes.length > LOGO_MAX_BYTES) throw new InvalidLogoError();
  if (!SIGNATURES[mime](bytes)) throw new InvalidLogoError('The file is not the image type it says it is');
  return bytes;
}
