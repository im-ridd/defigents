'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ComponentProps, JSX } from 'react';

/**
 * A link to another part of the page already open changes in place: a navigation would ask the server for
 * the same page again. It stays a step of the history, so going back returns to the part before. To another
 * page it is a link like any other.
 */
export function InPageLink({
  href,
  ...rest
}: Omit<ComponentProps<typeof Link>, 'href' | 'onNavigate'> & Readonly<{ href: string }>): JSX.Element {
  const pathname = usePathname();
  return (
    <Link
      {...rest}
      href={href}
      onNavigate={(event) => {
        if (href.split('?')[0] !== pathname) return;
        event.preventDefault();
        if (href !== `${pathname}${window.location.search}`) window.history.pushState(null, '', href);
        window.scrollTo(0, 0);
      }}
    />
  );
}
