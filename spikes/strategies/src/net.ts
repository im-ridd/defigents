import { inflateRawSync } from 'node:zlib';

/** Small HTTP helpers for public data: retries, a pool of parallel requests, a paced queue, one-file zips. */
const HEADERS = { 'user-agent': 'Mozilla/5.0' };

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The body, or null when the resource does not exist (404); throws when the source keeps failing. */
export async function bytes(url: string, body?: unknown): Promise<Buffer | null> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(30_000),
      headers: body ? { ...HEADERS, 'content-type': 'application/json' } : HEADERS,
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    }).catch(() => undefined);
    if (res?.ok) {
      const data = await res.arrayBuffer().catch(() => undefined);
      if (data) return Buffer.from(data);
    }
    if (res?.status === 404) return null;
    if (res && res.status >= 400 && res.status < 500 && res.status !== 429 && res.status !== 418) {
      throw new Error(`${res.status} ${url}: ${(await res.text()).slice(0, 200)}`);
    }
    if (attempt === 5) throw new Error(`gave up on ${url} (${res?.status})`);
    await sleep((res?.status === 429 || res?.status === 418 ? 20_000 : 1500) * (attempt + 1));
  }
}

export async function json(url: string, body?: unknown): Promise<any> {
  const data = await bytes(url, body);
  return data === null ? null : JSON.parse(data.toString('utf8'));
}

/** Runs `work` on every item, `size` at a time. */
export async function pool<T, R>(items: readonly T[], size: number, work: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await work(items[i]!, i);
      }
    }),
  );
  return out;
}

/** The content of a zip with one file, read through its central directory. */
export function unzipOne(zip: Buffer): string {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const dir = zip.readUInt32LE(end + 16);
  const method = zip.readUInt16LE(dir + 10);
  const size = zip.readUInt32LE(dir + 20);
  const local = zip.readUInt32LE(dir + 42);
  const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
  const data = zip.subarray(from, from + size);
  return (method === 8 ? inflateRawSync(data) : data).toString('utf8');
}

const BUCKET = 'https://s3-ap-northeast-1.amazonaws.com/data.binance.vision';

/** The folders or the files under a prefix of Binance's public archive. */
export async function archive(prefix: string, kind: 'folders' | 'files'): Promise<string[]> {
  const out: string[] = [];
  for (let marker = ''; ; ) {
    const url = `${BUCKET}?delimiter=/&prefix=${prefix}${marker ? `&marker=${encodeURIComponent(marker)}` : ''}`;
    const xml = (await bytes(url))!.toString('utf8');
    const tag = kind === 'folders' ? /<CommonPrefixes><Prefix>([^<]+)</g : /<Key>([^<]+)</g;
    out.push(...[...xml.matchAll(tag)].map((m) => m[1]!));
    if (!xml.includes('<IsTruncated>true')) return out;
    marker = /<NextMarker>([^<]+)/.exec(xml)?.[1] ?? out[out.length - 1]!;
  }
}

/** The rows of a zipped CSV of the archive, without its header. */
export async function archiveRows(key: string): Promise<string[][]> {
  const zip = await bytes(`https://data.binance.vision/${key}`);
  if (zip === null) return [];
  return unzipOne(zip)
    .split('\n')
    .filter((line) => /^\d/.test(line))
    .map((line) => line.trim().split(','));
}
