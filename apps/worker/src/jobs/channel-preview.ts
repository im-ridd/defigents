import type { ChannelPreviewProvider } from '@defigents/core';
import { previewChannelData, type PreviewChannelResult } from '@defigents/jobs';
import { isPostFailure } from './channel-reading.ts';

/** The posts shown of a channel, and the start of their text: enough to know what it writes about. */
export const PREVIEW_POSTS = 5;
const PREVIEW_TEXT = 280;

/**
 * A public channel as it is now (ADR 0066). One Telegram shows no page of is an answer; when Telegram
 * itself does not answer the error propagates, and the API says it could not check.
 */
export async function previewChannel(channels: ChannelPreviewProvider, data: unknown): Promise<PreviewChannelResult> {
  try {
    const { channel, title, posts } = await channels.preview(previewChannelData.parse(data).channel);
    return {
      status: 'readable',
      channel,
      title,
      posts: posts.slice(0, PREVIEW_POSTS).map(({ text, url, postedAt, imageUrl }) => ({
        text: text.slice(0, PREVIEW_TEXT),
        url,
        postedAt: postedAt.toISOString(),
        hasImage: imageUrl !== null,
      })),
    };
  } catch (error) {
    if (isPostFailure(error)) return { status: 'unreadable' };
    throw error;
  }
}
