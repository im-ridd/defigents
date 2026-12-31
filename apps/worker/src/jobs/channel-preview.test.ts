import type { ChannelPreviewProvider, FeedPost } from '@defigents/core';
import { previewChannelResult } from '@defigents/jobs';
import { ProviderError } from '@defigents/providers';
import { describe, expect, it } from 'vitest';
import { PREVIEW_POSTS, previewChannel } from './channel-preview.ts';

const post = (id: number): FeedPost => ({
  id,
  postedAt: new Date(Date.UTC(2026, 11, 31, id)),
  text: 'x'.repeat(1000),
  url: `https://t.me/Channel/${String(id)}`,
  replyTo: null,
  imageUrl: id % 2 === 0 ? 'https://cdn.example/a.jpg' : null,
});

const channels = (preview: ChannelPreviewProvider['preview']): ChannelPreviewProvider => ({ id: 'fake', preview });
const failing = (kind: 'invalid-response' | 'rejected' | 'transient') =>
  channels(() => Promise.reject(new ProviderError('telegram', kind, 'no')));

describe('previewChannel', () => {
  it('shows the latest posts with the start of their text', async () => {
    const posts = [9, 8, 7, 6, 5, 4, 3].map(post);
    const seen = await previewChannel(
      channels(() => Promise.resolve({ channel: 'Channel', title: 'A channel', posts })),
      { channel: 'channel' },
    );
    expect(previewChannelResult.parse(seen)).toEqual(seen);
    if (seen.status !== 'readable') throw new Error('readable expected');
    expect(seen).toMatchObject({ channel: 'Channel', title: 'A channel' });
    expect(seen.posts).toHaveLength(PREVIEW_POSTS);
    expect(seen.posts[0]).toMatchObject({ url: 'https://t.me/Channel/9', hasImage: false });
    expect(seen.posts[0]?.text).toHaveLength(280);
  });

  it('tells a channel that cannot be read from Telegram not answering', async () => {
    expect(await previewChannel(failing('invalid-response'), { channel: 'private' })).toEqual({ status: 'unreadable' });
    expect(await previewChannel(failing('rejected'), { channel: 'private' })).toEqual({ status: 'unreadable' });
    await expect(previewChannel(failing('transient'), { channel: 'private' })).rejects.toThrow();
    await expect(previewChannel(failing('transient'), { channel: '../evil' })).rejects.toThrow();
  });
});
