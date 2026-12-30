'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import type { JSX } from 'react';
import { navSections, placeOf, type NavSection, type NavTab, type SectionId } from '@/lib/sections.ts';
import { useSession } from '@/lib/session.tsx';
import { useNavWallet } from '@/lib/wallet-scope.ts';
import { cn } from './ui.tsx';

/** Outline icons, 24×24, drawn with the text colour. */
const ICON_PATHS: Readonly<Record<SectionId, readonly string[]>> = {
  portfolio: ['M21 12A9 9 0 1 1 12 3v9z', 'M15 3.5A9 9 0 0 1 20.5 9H15z'],
  agents: ['M5 8h14v11H5z', 'M12 8V4', 'M10 4h4', 'M9.5 13v1', 'M14.5 13v1', 'M2 13v3', 'M22 13v3'],
  earn: ['M12 21v-9', 'M12 12C12 7 9 4 4 4c0 5 3 8 8 8z', 'M12 15c0-4 3-7 8-7 0 4-3 7-8 7z'],
  swap: ['M7 4v16', 'M7 20l-3-3', 'M7 20l3-3', 'M17 20V4', 'M17 4l-3 3', 'M17 4l3 3'],
  smartMoney: ['M3 17l6-6 4 4 8-8', 'M15 7h6v6'],
};

function SectionIcon({ icon }: Readonly<{ icon: SectionId }>): JSX.Element {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className="size-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {ICON_PATHS[icon].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/** The menu as it stands on this page. Needs a Suspense boundary above it. */
function useSections(): NavSection[] {
  const pathname = usePathname();
  const query = useSearchParams();
  const wallet = useNavWallet();
  const { me } = useSession();
  return navSections(placeOf(pathname, query, me.operator), wallet, me.operator);
}

/**
 * A tab of the page already open changes in place: a navigation would ask the server for the same page
 * again. It stays a step of the history, so going back returns to the tab before.
 */
function TabLink({ tab }: Readonly<{ tab: NavTab }>): JSX.Element {
  const pathname = usePathname();
  return (
    <Link
      prefetch={false}
      href={tab.href}
      aria-current={tab.active ? 'page' : undefined}
      onNavigate={(event) => {
        if (tab.href.split('?')[0] !== pathname) return;
        event.preventDefault();
        if (tab.href !== `${pathname}${window.location.search}`) window.history.pushState(null, '', tab.href);
        window.scrollTo(0, 0);
      }}
      className={cn(
        'flex min-h-9 items-center rounded-lg px-3 text-sm',
        tab.active ? 'font-medium text-accent' : 'text-mute hover:text-ink',
      )}
    >
      {tab.label}
    </Link>
  );
}

/** The sections on the left of a computer's screen, the open one with its tabs under it. */
export function SideNav(): JSX.Element {
  return (
    <nav aria-label="Sections">
      <ul className="space-y-0.5">
        {useSections().map((section) => (
          <li key={section.id}>
            <Link
              href={section.href}
              aria-current={section.active ? 'true' : undefined}
              className={cn(
                'flex min-h-11 items-center gap-3 rounded-lg px-3 text-base font-medium',
                section.active ? 'bg-raised text-ink' : 'text-sub hover:bg-page hover:text-ink',
              )}
            >
              <SectionIcon icon={section.id} />
              {section.label}
            </Link>
            {section.tabs.length === 0 ? null : (
              <ul aria-label={section.label} className="mt-1 mb-2 ml-8">
                {section.tabs.map((tab) => (
                  <li key={tab.href}>
                    <TabLink tab={tab} />
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The sections as a bar at the bottom of the screen, on phones and narrow windows (thumb reach). */
export function BottomNav(): JSX.Element {
  const sections = useSections();
  return (
    <nav
      aria-label="Sections"
      className="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-page/90 pb-[env(safe-area-inset-bottom)] backdrop-blur nav:hidden"
    >
      <ul className="grid auto-cols-fr grid-flow-col">
        {sections.map((item) => (
          <li key={item.id}>
            <Link
              href={item.href}
              aria-current={item.active ? 'page' : undefined}
              className={cn(
                'flex flex-col items-center gap-1 py-2 text-tiny font-medium tracking-tight',
                item.active ? 'text-accent' : 'text-sub active:text-ink',
              )}
            >
              <SectionIcon icon={item.id} />
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
