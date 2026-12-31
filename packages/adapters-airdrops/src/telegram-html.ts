import type { FeedPost } from '@defigents/core';

/**
 * The public preview of a Telegram channel (`t.me/s/<channel>`), read as HTML: no login, about 20
 * posts a page. Plain string scanning, no HTML library: the page's structure is small and stable.
 */

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

const ENTITY = /&(#?[0-9a-z]+);/gi;
const HREF = /href="([^"]*)"/;
const POST_ID = /data-post="[^"/]+\/(\d+)"/;
const DATETIME = /<time datetime="([^"]+)"/;
const REPLY = /class="tgme_widget_message_reply[^"]*" href="https:\/\/t\.me\/[^/"]+\/(\d+)"/;

/** The images of a post, by how much they say about it: its photo, a video's still, the linked page's image. */
const IMAGES = [
  /tgme_widget_message_photo_wrap[^>]*background-image:url\('([^']+)'\)/,
  /tgme_widget_message_video_thumb[^>]*background-image:url\('([^']+)'\)/,
  /link_preview(?:_right)?_image[^>]*background-image:url\('([^']+)'\)/,
] as const;

const TITLE = /<meta property="og:title" content="([^"]*)"/;
const POST_CHANNEL = /data-post="([^"/]+)\/\d+"/;

const POST_START = '<div class="tgme_widget_message_wrap';
const TEXT_START = 'class="tgme_widget_message_text js-message_text';
const DIV_END = '</div>';

export function decodeEntities(text: string): string {
  return text.replaceAll(ENTITY, (whole, name: string) => {
    if (name.startsWith('#x') || name.startsWith('#X')) return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
    if (name.startsWith('#')) return String.fromCodePoint(Number(name.slice(1)));
    return NAMED_ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** A link as plain text: its address alone when the text is the address, else "text (address)". */
function writtenLink(text: string, href: string): string {
  return text.startsWith('http') ? href : `${text} (${href})`;
}

/** The tags of some HTML in order, each with where it starts and ends; an unclosed `<` is text. */
function* tags(html: string): Generator<{ start: number; end: number; tag: string }> {
  let from = 0;
  for (;;) {
    const start = html.indexOf('<', from);
    const close = start < 0 ? -1 : html.indexOf('>', start);
    if (close < 0) return;
    yield { start, end: close + 1, tag: html.slice(start, close + 1) };
    from = close + 1;
  }
}

/** The text of a post's HTML: line breaks kept, links written out, every other tag dropped. */
export function plainText(html: string): string {
  let out = '';
  let link: { href: string; text: string } | undefined;
  let last = 0;
  const emit = (text: string): void => {
    if (link) link.text += text;
    else out += text;
  };
  for (const { start, end, tag: raw } of tags(html)) {
    emit(decodeEntities(html.slice(last, start)));
    last = end;
    const tag = raw.toLowerCase();
    if (tag.startsWith('<br')) emit('\n');
    else if (tag.startsWith('<a ')) link = { href: decodeEntities(HREF.exec(raw)?.[1] ?? ''), text: '' };
    else if (tag === '</a>' && link) {
      const done = link;
      link = undefined;
      out += done.href === '' ? done.text : writtenLink(done.text, done.href);
    }
  }
  emit(decodeEntities(html.slice(last)));
  if (link) out += link.text;
  return out.trim();
}

/** The post's own text: a reply also quotes the post it answers, in another block. */
function postText(block: string): string {
  const start = block.indexOf(TEXT_START);
  if (start < 0) return '';
  const open = block.indexOf('>', start);
  const end = block.indexOf(DIV_END, open);
  return open < 0 || end < 0 ? '' : plainText(block.slice(open + 1, end));
}

/** The address of the post's image, https only; null for a post of text alone. */
function postImage(block: string): string | null {
  for (const image of IMAGES) {
    const url = decodeEntities(image.exec(block)?.[1] ?? '');
    if (url.startsWith('https://') && URL.canParse(url)) return url;
  }
  return null;
}

/** Whether the page is a channel preview at all (a login wall or an error page is not). */
export function isChannelPage(html: string): boolean {
  return html.includes('tgme_channel_info') || html.includes(POST_START);
}

/** The channel's own name for itself and the spelling of its address; the latter only on a page with posts. */
export function channelNames(html: string): { title: string | undefined; channel: string | undefined } {
  const title = decodeEntities(TITLE.exec(html)?.[1] ?? '').trim();
  return { title: title === '' ? undefined : title, channel: POST_CHANNEL.exec(html)?.[1] };
}

/** The posts of a preview page, oldest first as the page lists them. */
export function parsePosts(html: string, channel: string): FeedPost[] {
  return html
    .split(POST_START)
    .slice(1)
    .flatMap((block) => {
      const id = POST_ID.exec(block)?.[1];
      const time = DATETIME.exec(block)?.[1];
      if (id === undefined || time === undefined || Number.isNaN(Date.parse(time))) return [];
      const reply = REPLY.exec(block)?.[1];
      return [
        {
          id: Number(id),
          postedAt: new Date(time),
          text: postText(block),
          url: `https://t.me/${channel}/${id}`,
          replyTo: reply === undefined ? null : Number(reply),
          imageUrl: postImage(block),
        },
      ];
    });
}
