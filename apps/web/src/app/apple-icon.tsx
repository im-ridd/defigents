import type { ImageResponse } from 'next/og';
import { brandIcon } from '@/lib/brand-icon.tsx';

/** Icon used by iOS when the app is added to the home screen. */
export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

export default function AppleIcon(): ImageResponse {
  return brandIcon(180);
}
