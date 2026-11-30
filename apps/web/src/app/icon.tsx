import type { ImageResponse } from 'next/og';
import { brandIcon } from '@/lib/brand-icon.tsx';

export const size = { width: 32, height: 32 };
export const contentType = 'image/png';

export default function Icon(): ImageResponse {
  return brandIcon(32);
}
