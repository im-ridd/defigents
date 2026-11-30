'use client';

import { useState, type JSX } from 'react';

/**
 * Token logo from the providers, or the symbol's initials when there is none or it fails to load
 * (dead IPFS gateways, 404 icons). Spam logos are never loaded: their hosts are part of the scam.
 */
export function TokenLogo({
  url,
  symbol,
  load = true,
}: Readonly<{ url: string | null; symbol: string | null; load?: boolean }>): JSX.Element {
  const [failed, setFailed] = useState(false);
  if (url && load && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- arbitrary remote hosts, not worth next/image config
      <img
        src={url}
        alt=""
        width={32}
        height={32}
        loading="lazy"
        referrerPolicy="no-referrer"
        className="size-8 shrink-0 rounded-full bg-zinc-800 object-cover"
        onError={() => {
          setFailed(true);
        }}
      />
    );
  }
  const initials = (symbol ?? '?').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2) || '?';
  return (
    <span
      aria-hidden
      className="flex size-8 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-[11px] font-semibold uppercase text-zinc-300"
    >
      {initials}
    </span>
  );
}
