import { brandIcon } from '@/lib/brand-icon.tsx';

/** Square PNG icons referenced by the web app manifest (Android/desktop install). */
const SIZES = new Set([192, 512]);

export function generateStaticParams(): { size: string }[] {
  return [...SIZES].map((size) => ({ size: String(size) }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ size: string }> }): Promise<Response> {
  const size = Number((await params).size);
  if (!SIZES.has(size)) return new Response('Not found', { status: 404 });
  return brandIcon(size);
}
