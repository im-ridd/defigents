import { LOGO_MAX_BYTES } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { InvalidLogoError } from '../errors.ts';
import { logoBytes } from './airdrop-logo.ts';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

describe('logoBytes', () => {
  it('takes the image types a card accepts when the bytes are what the type says', () => {
    expect(logoBytes('image/png', PNG.toString('base64'))).toEqual(PNG);
    expect(logoBytes('image/jpeg', JPEG.toString('base64'))).toEqual(JPEG);
    expect(logoBytes('image/webp', WEBP.toString('base64'))).toEqual(WEBP);
  });

  it('refuses an SVG or another file sent as an image, and a mismatched type', () => {
    expect(() => logoBytes('image/png', SVG.toString('base64'))).toThrow(InvalidLogoError);
    expect(() => logoBytes('image/jpeg', PNG.toString('base64'))).toThrow(InvalidLogoError);
  });

  it('refuses an empty or too big image', () => {
    expect(() => logoBytes('image/png', '')).toThrow(InvalidLogoError);
    const big = Buffer.concat([PNG, Buffer.alloc(LOGO_MAX_BYTES)]);
    expect(() => logoBytes('image/png', big.toString('base64'))).toThrow(InvalidLogoError);
  });
});
