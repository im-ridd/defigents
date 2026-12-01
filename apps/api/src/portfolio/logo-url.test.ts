import { describe, expect, it } from 'vitest';
import { displayLogoUrl } from './logo-url.ts';

const V1 = 'bafkreigmg552j5o5qv5ra6hvg4by4qzjjichzsyaljhmyvwe5qkjphgxoi';
const V0 = 'Qmf4M1HDnp69aArNnLAn14Xy8N4b7nSdv6Xn9auYW7dRcq';
const OUT = 'https://ipfs.filebase.io/ipfs/';

describe('displayLogoUrl', () => {
  it('moves IPFS content to a gateway that answers', () => {
    expect(displayLogoUrl(`https://${V1}.ipfs.nftstorage.link`)).toBe(`${OUT}${V1}`);
    expect(displayLogoUrl(`https://${V1}.ipfs.nftstorage.link/`)).toBe(`${OUT}${V1}`);
    expect(displayLogoUrl(`https://ipfs.io/ipfs/${V0}`)).toBe(`${OUT}${V0}`);
    expect(displayLogoUrl(`https://cloudflare-ipfs.com/ipfs/${V0}/logo.png?x=1`)).toBe(`${OUT}${V0}/logo.png`);
    expect(displayLogoUrl(`ipfs://${V1}`)).toBe(`${OUT}${V1}`);
    expect(displayLogoUrl(`ipfs://ipfs/${V0}/a.svg`)).toBe(`${OUT}${V0}/a.svg`);
  });

  it('leaves every other address alone', () => {
    expect(displayLogoUrl(null)).toBeNull();
    expect(displayLogoUrl(`${OUT}${V1}`)).toBe(`${OUT}${V1}`);
    expect(displayLogoUrl('https://arweave.net/hQiPZOsRZXGXBJd_82PhVdlM_hACsT_q6wqwf5cSY7I')).toBe(
      'https://arweave.net/hQiPZOsRZXGXBJd_82PhVdlM_hACsT_q6wqwf5cSY7I',
    );
    expect(displayLogoUrl('https://example.com/ipfs/not-a-cid.png')).toBe('https://example.com/ipfs/not-a-cid.png');
  });
});
