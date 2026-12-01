/**
 * Token logos stored on IPFS often point at gateways that closed (nftstorage.link,
 * cloudflare-ipfs.com) or refuse most requests (ipfs.io, dweb.link answer HTTP 429). The same
 * content is served through one gateway that answers (checked 2026-12-01); everything else is
 * returned unchanged.
 */
const GATEWAY = 'https://ipfs.filebase.io/ipfs/';

/** CIDv0 (base58, `Qm…`) or CIDv1 in base32 (`b…`). */
const CID = String.raw`(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{50,})`;
const PATH_GATEWAY = new RegExp(String.raw`^https?://[^/]+/ipfs/${CID}(/[^?#]*)?`);
const SUBDOMAIN_GATEWAY = new RegExp(String.raw`^https?://${CID}\.ipfs\.[^/]+(/[^?#]*)?`);
const IPFS_SCHEME = new RegExp(String.raw`^ipfs://(?:ipfs/)?${CID}(/[^?#]*)?`);

export function displayLogoUrl(url: string | null): string | null {
  if (url === null || url.startsWith(GATEWAY)) return url;
  const match = PATH_GATEWAY.exec(url) ?? SUBDOMAIN_GATEWAY.exec(url) ?? IPFS_SCHEME.exec(url);
  if (!match) return url;
  const [, cid = '', path = ''] = match;
  return `${GATEWAY}${cid}${path === '/' ? '' : path}`;
}
