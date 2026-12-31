import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import { describeChannelPreviewContract, describeCuratedFeedContract, ManualClock } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { FIXTURE_CHANNEL } from './fixture-inputs.ts';
import { TelegramChannelFeed, TelegramChannelPreviews } from './telegram-feed.ts';
import { channelNames, decodeEntities, parsePosts, plainText } from './telegram-html.ts';

const fixture = (name: string): string => readFileSync(resolve(import.meta.dirname, '../fixtures', name), 'utf8');
const BEFORE = Number(fixture('telegram-before.txt').trim());
const PAGES = new Map([
  [`https://t.me/s/${FIXTURE_CHANNEL}`, fixture('telegram-page.html')],
  [`https://t.me/s/${FIXTURE_CHANNEL}?before=${String(BEFORE)}`, fixture('telegram-page-before.html')],
]);

const replayPages: FetchFn = (url) => {
  const page = PAGES.get(url);
  return page === undefined
    ? Promise.reject(new Error(`page not recorded: ${url}`))
    : Promise.resolve(new Response(page, { status: 200, headers: { 'content-type': 'text/html' } }));
};

const client = (fetch: FetchFn) =>
  new HttpClient(new ProviderGate('telegram', DEFAULT_GATE_POLICY, { clock: new ManualClock() }), { fetch });
const create = (fetch: FetchFn) => new TelegramChannelFeed({ channel: FIXTURE_CHANNEL, http: client(fetch) });

describeCuratedFeedContract('Telegram channel preview', { create, fetch: replayPages, before: BEFORE });

describeChannelPreviewContract('Telegram channel preview', {
  create: (fetch) => new TelegramChannelPreviews({ http: client(fetch) }),
  fetch: replayPages,
  channel: FIXTURE_CHANNEL,
});

describe('TelegramChannelFeed', () => {
  it('names the channel as its source and reads the recorded posts', async () => {
    const feed = create(replayPages);
    expect(feed.source).toBe(`telegram:${FIXTURE_CHANNEL}`);
    const posts = await feed.page();
    expect(posts).toHaveLength(6);
    expect(posts[0]?.url).toBe(`https://t.me/${FIXTURE_CHANNEL}/${String(posts[0]?.id)}`);
  });

  it('refuses a channel name that is not one', () => {
    expect(() => create(replayPages).source).not.toThrow();
    expect(
      () =>
        new TelegramChannelFeed({
          channel: '../evil',
          http: new HttpClient(new ProviderGate('telegram', DEFAULT_GATE_POLICY)),
        }),
    ).toThrow();
  });
});

describe('Telegram preview HTML', () => {
  it('reads the name of the channel and how it spells its address', () => {
    const page = '<meta property="og:title" content="News &amp; more"><div data-post="WatcherGuru/7">';
    expect(channelNames(page)).toEqual({ title: 'News & more', channel: 'WatcherGuru' });
    expect(channelNames('<p></p>')).toEqual({ title: undefined, channel: undefined });
  });

  const post = (body: string, reply = '') => `<div class="tgme_widget_message_wrap js-widget_message_wrap">
    <div class="tgme_widget_message" data-post="chan/42">${reply}
    <div class="tgme_widget_message_text js-message_text" dir="auto">${body}</div>
    <time datetime="2026-12-01T10:00:00+00:00" class="time">10:00</time></div></div>`;

  it('keeps line breaks, writes links out and decodes entities', () => {
    expect(
      plainText(
        'Ciao<br/>vai su <a href="https://x.io/a?b=1&amp;c=2">questo</a> o <a href="https://y.io">https://y.io</a> &#036;5 &amp; <b>più</b>',
      ),
    ).toBe('Ciao\nvai su questo (https://x.io/a?b=1&c=2) o https://y.io $5 & più');
    expect(decodeEntities('&#x1F680; &nbsp;&unknown;')).toBe('🚀  &unknown;');
  });

  it('reads the post own text, not the quote of the post it answers, and which post it answers', () => {
    const quote = `<a class="tgme_widget_message_reply" href="https://t.me/chan/40"><div class="tgme_widget_message_text js-message_reply_text">old text</div></a>`;
    const [read] = parsePosts(post('new <i>text</i>', quote), 'chan');
    expect(read).toEqual({
      id: 42,
      postedAt: new Date('2026-12-01T10:00:00Z'),
      text: 'new text',
      url: 'https://t.me/chan/42',
      replyTo: 40,
      imageUrl: null,
    });
  });

  it('reads the image: the photo first, then the one of the linked page, https only', () => {
    const photo = `<a class="tgme_widget_message_photo_wrap 1" href="https://t.me/chan/42" style="width:800px;background-image:url('https://cdn.example/a.jpg?x=1&amp;y=2')"></a>`;
    const linked = `<i class="link_preview_image" style="background-image:url('https://cdn.example/b.jpg')"></i>`;
    const plain = `<i class="link_preview_right_image" style="background-image:url('http://cdn.example/c.jpg')"></i>`;
    const image = (html: string) => parsePosts(post('text', html), 'chan')[0]?.imageUrl;
    expect(image(linked + photo)).toBe('https://cdn.example/a.jpg?x=1&y=2');
    expect(image(linked)).toBe('https://cdn.example/b.jpg');
    expect(image(plain)).toBeNull();
  });

  it('skips blocks without a number or a date', () => {
    expect(parsePosts('<div class="tgme_widget_message_wrap">nothing</div>', 'chan')).toEqual([]);
  });
});
