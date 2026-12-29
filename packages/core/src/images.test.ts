import { describe, expect, it } from 'vitest';
import { imageMimeOf } from './images.ts';

const ascii = (text: string): number[] => Array.from(text, (c) => c.charCodeAt(0));

describe('imageMimeOf', () => {
  it('tells an image from its first bytes', () => {
    expect(imageMimeOf(Uint8Array.from([0x89, ...ascii('PNG'), 0x0d, 0x0a, 0x1a, 0x0a, 1]))).toBe('image/png');
    expect(imageMimeOf(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(imageMimeOf(Uint8Array.from(ascii('RIFF1234WEBPVP8 ')))).toBe('image/webp');
  });

  it('refuses anything else', () => {
    expect(imageMimeOf(Uint8Array.from(ascii('<svg xmlns="http://www.w3.org/2000/svg">')))).toBeNull();
    expect(imageMimeOf(Uint8Array.from(ascii('RIFF1234WAVE')))).toBeNull();
    expect(imageMimeOf(new Uint8Array())).toBeNull();
  });
});
