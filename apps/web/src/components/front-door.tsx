import type { JSX, ReactNode } from 'react';

/** The pages met before being inside (signing in, the first access, a device being added): one thing to do, in the middle. */
export function FrontDoor({
  title,
  description,
  children,
}: Readonly<{ title: string; description?: ReactNode; children: ReactNode }>): JSX.Element {
  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <p className="mb-6 text-center text-2xl font-semibold tracking-tight">
          DeFi<span className="text-accent">Gents</span>
        </p>
        <div className="rounded-2xl bg-linear-to-b from-raised to-page p-5 sm:p-8">
          <header className="mb-6">
            <h1 className="text-lg font-semibold tracking-tight text-ink">{title}</h1>
            {description ? <p className="mt-1 text-sm text-sub">{description}</p> : null}
          </header>
          {children}
        </div>
      </div>
    </main>
  );
}
