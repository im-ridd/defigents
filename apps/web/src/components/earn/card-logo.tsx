'use client';

import { useState, type JSX } from 'react';

/**
 * The coin's logo as a faint background in the middle of an Earn card (the user's choice of
 * 2026-12-03, centred on 2026-12-04). Decoration only: hidden from screen readers, gone if the image fails to load. The
 * card needs `relative isolate overflow-hidden`.
 */
export function CardLogo({ url }: Readonly<{ url: string | null }>): JSX.Element | null {
  const [failed, setFailed] = useState(false);
  if (url === null || failed) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- arbitrary remote hosts, as for the token logos
    <img
      src={url}
      alt=""
      aria-hidden
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => {
        setFailed(true);
      }}
      className="pointer-events-none absolute top-1/2 left-1/2 -z-10 size-32 -translate-x-1/2 -translate-y-1/2 rounded-full object-cover opacity-[0.12]"
    />
  );
}
