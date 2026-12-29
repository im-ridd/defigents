import { imageMimeOf, type NewsImageProvider, type StoredImage } from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';

/** The channels' pictures measured on 2026-12-29 were 128 KB at most. */
export const NEWS_IMAGE_MAX_BYTES = 524_288;

/** Telegram's servers for pictures, e.g. `cdn4.telesco.pe`. */
const IMAGE_HOST = /^cdn\d+\.telesco\.pe$/;

/** Only Telegram's own picture servers are ever asked: the address comes from a page anyone can write on. */
function isTelegramImage(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol, host } = new URL(url);
  return protocol === 'https:' && IMAGE_HOST.test(host);
}

/** The pictures of public Telegram posts (ADR 0066), told by their bytes and not by what the server says. */
export class TelegramImages implements NewsImageProvider {
  readonly id = 'telegram-images';
  readonly #http: HttpClient;

  constructor(options: { readonly http: HttpClient }) {
    this.#http = options.http;
  }

  async image(url: string): Promise<StoredImage> {
    const service = this.#http.service;
    if (!isTelegramImage(url)) throw new ProviderError(service, 'rejected', 'not a picture on Telegram');
    const bytes = await this.#http.bytes({ url }, NEWS_IMAGE_MAX_BYTES);
    const mime = imageMimeOf(bytes);
    if (mime === null) throw new ProviderError(service, 'invalid-response', 'not an image');
    return { mime, bytes };
  }
}
