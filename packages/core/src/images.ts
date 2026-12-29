/** The image types the app keeps and shows. Never SVG, which can carry scripts. */
export const IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type ImageMime = (typeof IMAGE_MIMES)[number];

export interface StoredImage {
  readonly mime: ImageMime;
  readonly bytes: Uint8Array;
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
/** `RIFF`, four bytes of length, `WEBP`. */
const RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP = [0x57, 0x45, 0x42, 0x50];

const hasAt = (bytes: Uint8Array, signature: readonly number[], from = 0): boolean =>
  signature.every((byte, i) => bytes[from + i] === byte);

/** What the bytes are, from how they start: never from what a server or a file name says. */
export function imageMimeOf(bytes: Uint8Array): ImageMime | null {
  if (hasAt(bytes, PNG)) return 'image/png';
  if (hasAt(bytes, JPEG)) return 'image/jpeg';
  return hasAt(bytes, RIFF) && hasAt(bytes, WEBP, 8) ? 'image/webp' : null;
}
