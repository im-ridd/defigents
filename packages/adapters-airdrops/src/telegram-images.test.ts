import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import { describeNewsImageContract, ManualClock } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { NEWS_IMAGE_MAX_BYTES, TelegramImages } from './telegram-images.ts';

const URL_OK = 'https://cdn4.telesco.pe/file/picture.jpg';
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

const answering =
  (body: Uint8Array<ArrayBuffer> | string): FetchFn =>
  () =>
    Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'image/jpeg' } }));

const create = (fetch: FetchFn) =>
  new TelegramImages({
    http: new HttpClient(new ProviderGate('telegram-images', DEFAULT_GATE_POLICY, { clock: new ManualClock() }), {
      fetch,
    }),
  });

describeNewsImageContract('Telegram pictures', { create, fetch: answering(JPEG), url: URL_OK });

describe('TelegramImages', () => {
  it('gives back the bytes as they are, with the type they really have', async () => {
    expect(await create(answering(JPEG)).image(URL_OK)).toEqual({ mime: 'image/jpeg', bytes: JPEG });
  });

  it('refuses what is not an image, whatever the server says, and what is too big', async () => {
    const refusal = { kind: 'invalid-response' };
    await expect(create(answering('<svg onload="x"/>')).image(URL_OK)).rejects.toMatchObject(refusal);
    const huge = new Uint8Array(NEWS_IMAGE_MAX_BYTES + 1);
    huge.set(JPEG);
    await expect(create(answering(huge)).image(URL_OK)).rejects.toMatchObject(refusal);
  });

  it.each([
    'https://example.com/a.jpg',
    'wss://cdn4.telesco.pe/a.jpg',
    'https://cdn4.telesco.pe.example.com/a.jpg',
    'https://cdn4.telesco.pe:8443/a.jpg',
    'not an address',
  ])('asks nobody but Telegram: %s', async (url) => {
    let asked = 0;
    const images = create((address, init) => {
      asked++;
      return answering(JPEG)(address, init);
    });
    await expect(images.image(url)).rejects.toMatchObject({ kind: 'rejected' });
    expect(asked).toBe(0);
  });
});
