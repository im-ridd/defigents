'use client';

import { useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type JSX, type ReactNode } from 'react';

/** Small set of UI primitives (shadcn/ui style, no extra dependencies). */

export function cn(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(' ');
}

const BUTTON_VARIANTS = {
  primary: 'bg-emerald-500 text-zinc-950 hover:bg-emerald-400 focus-visible:outline-emerald-300',
  secondary: 'bg-zinc-800 text-zinc-100 hover:bg-zinc-700 focus-visible:outline-zinc-500',
  danger: 'bg-transparent text-red-400 ring-1 ring-red-500/40 hover:bg-red-500/10 focus-visible:outline-red-400',
  ghost: 'bg-transparent text-zinc-300 hover:bg-zinc-800 focus-visible:outline-zinc-500',
} as const;

export type ButtonProps = Readonly<
  ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: keyof typeof BUTTON_VARIANTS;
    busy?: boolean;
  }
>;

export function Button({
  variant = 'primary',
  busy = false,
  className,
  children,
  disabled,
  ...rest
}: ButtonProps): JSX.Element {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled === true || busy}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition',
        'focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
        BUTTON_VARIANTS[variant],
        className,
      )}
    >
      {busy ? <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : null}
      {children}
    </button>
  );
}

export type CardProps = Readonly<{
  title?: string;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
}>;

export function Card({ title, description, actions, children, className }: CardProps): JSX.Element {
  return (
    <section className={cn('rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 sm:p-6', className)}>
      {title || actions ? (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            {title ? <h2 className="text-base font-semibold text-zinc-100">{title}</h2> : null}
            {description ? <p className="mt-1 text-sm text-zinc-400">{description}</p> : null}
          </div>
          {actions}
        </header>
      ) : null}
      {children}
    </section>
  );
}

export type PageProps = Readonly<{
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  /** "narrow" for forms and lists of settings, "wide" for tables. */
  width?: 'narrow' | 'wide';
  children: ReactNode;
}>;

/** Settings and management pages: the same header and centered column everywhere. */
export function Page({ title, description, actions, width = 'narrow', children }: PageProps): JSX.Element {
  return (
    <div className={cn('mx-auto space-y-6', width === 'narrow' ? 'max-w-3xl' : 'max-w-5xl')}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {description ? <p className="text-sm text-zinc-400">{description}</p> : null}
        </div>
        {actions}
      </header>
      {children}
    </div>
  );
}

export type FieldProps = Readonly<InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }>;

export function Field({ label, hint, ...input }: FieldProps): JSX.Element {
  return (
    <label className="block text-sm">
      <span className="font-medium text-zinc-200">{label}</span>
      <input
        {...input}
        className="mt-1.5 block w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-400 focus:outline-none"
      />
      {hint ? <span className="mt-1 block text-xs text-zinc-500">{hint}</span> : null}
    </label>
  );
}

const ALERT_TONES = {
  error: 'border-red-500/40 bg-red-500/10 text-red-200',
  warning: 'border-amber-500/40 bg-amber-500/10 text-amber-100',
  info: 'border-sky-500/40 bg-sky-500/10 text-sky-100',
  success: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-100',
} as const;

export type AlertProps = Readonly<{ tone?: keyof typeof ALERT_TONES; children: ReactNode }>;

export function Alert({ tone = 'info', children }: AlertProps): JSX.Element {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn('rounded-lg border px-4 py-3 text-sm', ALERT_TONES[tone])}
    >
      {children}
    </div>
  );
}

const BADGE_TONES = {
  neutral: 'bg-zinc-800 text-zinc-300',
  good: 'bg-emerald-500/15 text-emerald-300',
  warn: 'bg-amber-500/15 text-amber-300',
  bad: 'bg-red-500/15 text-red-300',
} as const;

export type BadgeProps = Readonly<{ children: ReactNode; tone?: keyof typeof BADGE_TONES }>;

export function Badge({ children, tone = 'neutral' }: BadgeProps): JSX.Element {
  return (
    <span className={cn('inline-flex rounded-full px-2 py-0.5 text-xs font-medium', BADGE_TONES[tone])}>
      {children}
    </span>
  );
}

/** A row of mutually exclusive buttons (period, section, chart kind). */
export function Toggle<T extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: Readonly<{
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}>): JSX.Element {
  return (
    <div role="group" aria-label={label} className={cn('flex gap-1 rounded-lg bg-zinc-950/60 p-1', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => {
            onChange(o.value);
          }}
          className={cn(
            'shrink-0 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap',
            value === o.value ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-100',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** One figure with its label and a line under it (totals at the top of a page). */
export function Stat({
  label,
  value,
  hint,
  accent,
  onClick,
}: Readonly<{
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  /** A colour class for the dot before the label (`bg-violet-400`). */
  accent?: string | undefined;
  /** Makes the whole tile a button. */
  onClick?: (() => void) | undefined;
}>): JSX.Element {
  const body = (
    <>
      <p className="flex items-center gap-2 text-xs font-medium tracking-wide text-zinc-400 uppercase">
        {accent ? <span aria-hidden className={cn('size-2 rounded-full', accent)} /> : null}
        {label}
      </p>
      <p className="mt-2 text-xl font-semibold tracking-tight text-zinc-50 tabular-nums sm:text-2xl">{value}</p>
      {hint ? <div className="mt-1 text-xs text-zinc-400">{hint}</div> : null}
    </>
  );
  const frame = 'min-w-0 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-3 text-left sm:p-4';
  if (!onClick) return <div className={frame}>{body}</div>;
  return (
    <button type="button" onClick={onClick} className={cn(frame, 'transition hover:border-zinc-700 hover:bg-zinc-900')}>
      {body}
    </button>
  );
}

/** How many there are, next to a title; nothing while it is not known. */
function Count({ value }: Readonly<{ value: number | undefined }>): JSX.Element | null {
  if (value === undefined) return null;
  return (
    <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-xs font-medium tabular-nums text-zinc-400">{value}</span>
  );
}

/** Title of a section inside a page, with a count and actions on the right. */
export function SectionTitle({
  title,
  count,
  hint,
  actions,
}: Readonly<{ title: string; count?: number | undefined; hint?: ReactNode; actions?: ReactNode }>): JSX.Element {
  return (
    <header className="mb-3 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="flex items-center gap-2 text-base font-semibold text-zinc-100">
          {title}
          <Count value={count} />
        </h2>
        {hint ? <p className="mt-0.5 text-sm text-zinc-400">{hint}</p> : null}
      </div>
      {actions}
    </header>
  );
}

/** A card folded to its title: the details most visits do not need, mounted (and read) once it is opened. */
export function Fold({
  title,
  count,
  hint,
  children,
}: Readonly<{ title: string; count?: number | undefined; hint?: ReactNode; children: ReactNode }>): JSX.Element {
  const [opened, setOpened] = useState(false);
  return (
    <details
      className="group rounded-2xl border border-zinc-800 bg-zinc-900/60"
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true);
      }}
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 sm:px-6 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="flex items-center gap-2 text-base font-semibold text-zinc-100">
            {title}
            <Count value={count} />
          </span>
          {hint ? <span className="mt-0.5 block text-sm text-zinc-400">{hint}</span> : null}
        </span>
        <span aria-hidden className="shrink-0 text-zinc-500 transition group-open:rotate-90">
          ›
        </span>
      </summary>
      {opened ? <div className="space-y-4 px-4 pb-4 sm:px-6 sm:pb-6">{children}</div> : null}
    </details>
  );
}

/** "Show all 12" / "Show fewer" under a list cut to its first items. */
export function ShowMore({
  hidden,
  open,
  onToggle,
  what = '',
}: Readonly<{ hidden: number; open: boolean; onToggle: () => void; what?: string }>): JSX.Element | null {
  if (hidden <= 0 && !open) return null;
  return (
    <button
      type="button"
      onClick={onToggle}
      className="mt-3 rounded-lg px-2 py-1 text-xs font-medium text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
    >
      {open ? 'Show fewer' : ['Show', String(hidden), 'more', what].filter(Boolean).join(' ')}
    </button>
  );
}
