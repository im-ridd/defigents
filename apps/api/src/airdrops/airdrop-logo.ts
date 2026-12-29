import { LOGO_MAX_BYTES, type LogoMime } from '@defigents/api-contract';
import { imageMimeOf } from '@defigents/core';
import { InvalidLogoError } from '../errors.ts';

/**
 * The bytes of a logo (A8), checked: what they are must be what the type says (an SVG or a page
 * renamed `.png` is refused), and no bigger than the limit.
 */
export function logoBytes(mime: LogoMime, base64: string): Buffer {
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length === 0 || bytes.length > LOGO_MAX_BYTES) throw new InvalidLogoError();
  if (imageMimeOf(bytes) !== mime) throw new InvalidLogoError('The file is not the image type it says it is');
  return bytes;
}
