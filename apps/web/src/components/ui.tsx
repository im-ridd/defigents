'use client';

import { useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type JSX, type ReactNode } from 'react';
import { InPageLink } from '@/components/in-page-link.tsx';

/** Small set of UI primitives (shadcn/ui style, no extra dependencies). */

export function cn(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(' ');
}

const BUTTON_VARIANTS = {
  primary: 'bg-ink text-page hover:bg-white',
  secondary: 'bg-strong text-ink hover:bg-edge',
  /** An order that buys or sells: the only buttons with a colour of their own. */
  long: 'bg-gain text-page hover:bg-gain/85',
  short: 'bg-loss text-page hover:bg-loss/85',
  danger: 'bg-transparent text-loss ring-1 ring-loss/40 hover:bg-loss/10',
  ghost: 'bg-transparent text-sub hover:bg-strong',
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
        'disabled:cursor-not-allowed disabled:opacity-50',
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
    <section className={cn('rounded-2xl border border-line bg-panel p-4 sm:p-6', className)}>
      {title || actions ? (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            {title ? <h2 className="text-base font-semibold text-ink">{title}</h2> : null}
            {description ? <p className="mt-1 text-sm text-sub">{description}</p> : null}
          </div>
          {actions}
        </header>
      ) : null}
      {children}
    </section>
  );
}

const PAGE_WIDTHS = { narrow: 'max-w-3xl', wide: 'max-w-5xl', full: 'max-w-5xl nav:max-w-none' } as const;

type Back = Readonly<{ href: string; label: string }>;

/** The way back, above the title of a page inside another one. */
export function BackLink({ href, label }: Back): JSX.Element {
  return (
    <InPageLink href={href} className="inline-flex text-sm text-sub hover:text-ink">
      ← {label}
    </InPageLink>
  );
}

export type PageProps = Readonly<{
  /** The page it belongs to, linked above the title. */
  back?: Back;
  title: string;
  /** A line of data about what the page shows; never what the page is for: the title says it. */
  description?: ReactNode;
  /** The rules worth knowing, behind an `InfoButton` beside the title. */
  info?: ReactNode;
  actions?: ReactNode;
  /** "narrow" for forms and lists of settings, "wide" for tables, "full" for grids that fill the screen. */
  width?: keyof typeof PAGE_WIDTHS;
  children: ReactNode;
}>;

/** A page with its title: one column, beside the menu on computers and centered without it. */
export function Page({ back, title, description, info, actions, width = 'narrow', children }: PageProps): JSX.Element {
  return (
    <div className={cn('mx-auto space-y-6 nav:mx-0', PAGE_WIDTHS[width])}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          {back === undefined ? null : <BackLink {...back} />}
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            {info}
          </div>
          {description ? <p className="text-sm text-sub">{description}</p> : null}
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
      <span className="font-medium text-ink">{label}</span>
      <input
        {...input}
        className="mt-1.5 block w-full rounded-lg border border-edge bg-page px-3 py-2 text-ink placeholder:text-mute focus:border-accent focus:outline-none"
      />
      {hint ? <span className="mt-1 block text-xs text-mute">{hint}</span> : null}
    </label>
  );
}

const ALERT_TONES = {
  error: 'border-loss/40 bg-loss/10 text-ink',
  warning: 'border-warn/40 bg-warn/10 text-ink',
  info: 'border-accent/40 bg-accent/10 text-ink',
  success: 'border-gain/40 bg-gain/10 text-ink',
} as const;

export type AlertProps = Readonly<{ tone?: keyof typeof ALERT_TONES; children: ReactNode }>;

export function Alert({ tone = 'info', children }: AlertProps): JSX.Element {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      data-framed
      className={cn('rounded-lg border px-4 py-3 text-sm', ALERT_TONES[tone])}
    >
      {children}
    </div>
  );
}

const BADGE_TONES = {
  neutral: 'bg-strong text-sub',
  /** Ours to point out: neither a gain nor a warning. */
  info: 'bg-accent/15 text-accent',
  good: 'bg-gain/15 text-gain',
  warn: 'bg-warn/15 text-warn',
  bad: 'bg-loss/15 text-loss',
} as const;

export type BadgeProps = Readonly<{ children: ReactNode; tone?: keyof typeof BADGE_TONES }>;

export function Badge({ children, tone = 'neutral' }: BadgeProps): JSX.Element {
  return (
    <span className={cn('inline-flex rounded-full px-2 py-0.5 text-xs font-medium', BADGE_TONES[tone])}>
      {children}
    </span>
  );
}

/** A row of mutually exclusive buttons (period, section, chart kind); an icon takes the place of its name. */
export function Toggle<T extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: Readonly<{
  label: string;
  options: readonly { value: T; label: string; icon?: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}>): JSX.Element {
  return (
    <div role="group" aria-label={label} className={cn('flex gap-1 rounded-lg bg-raised p-1', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          {...(o.icon === undefined ? {} : { 'aria-label': o.label, title: o.label })}
          onClick={() => {
            onChange(o.value);
          }}
          className={cn(
            'shrink-0 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap',
            value === o.value ? 'bg-strong text-ink' : 'text-sub hover:text-ink',
          )}
        >
          {o.icon ?? o.label}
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
  bare = false,
  compact = false,
  onClick,
}: Readonly<{
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  /** A colour class for the dot before the label (`bg-part-1`). */
  accent?: string | undefined;
  /** On the page itself, without a box around it. */
  bare?: boolean;
  /** Without a box and smaller: beside others in a column that does not take the whole page. */
  compact?: boolean;
  /** Makes the whole tile a button. */
  onClick?: (() => void) | undefined;
}>): JSX.Element {
  const open = bare || compact;
  const body = (
    <>
      <p
        className={cn(
          'flex items-center gap-2 text-sub',
          open ? 'text-sm' : 'text-xs font-medium tracking-wide uppercase',
        )}
      >
        {accent ? <span aria-hidden className={cn('size-2 rounded-full', accent)} /> : null}
        {label}
      </p>
      <p
        className={cn(
          'tracking-tight text-ink tabular-nums',
          open ? 'mt-1 font-medium' : 'mt-2 text-xl font-semibold sm:text-2xl',
          open && (compact ? 'text-xl' : 'text-2xl sm:text-3xl'),
        )}
      >
        {value}
      </p>
      {hint ? <div className="mt-1 text-xs text-sub">{hint}</div> : null}
    </>
  );
  const frame = cn('min-w-0 text-left', open ? '' : 'rounded-2xl border border-line bg-panel p-3 sm:p-4');
  if (!onClick) return <div className={frame}>{body}</div>;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(frame, 'transition', open ? 'rounded-lg hover:opacity-80' : 'hover:border-edge hover:bg-raised')}
    >
      {body}
    </button>
  );
}

/** How many there are, next to a title; nothing while it is not known. */
function Count({ value }: Readonly<{ value: number | undefined }>): JSX.Element | null {
  if (value === undefined) return null;
  return <span className="rounded-full bg-strong px-2 py-0.5 text-xs font-medium tabular-nums text-sub">{value}</span>;
}

/** A part of a page with its title and no box around it: space and thin lines keep the parts apart. */
export function Section({
  children,
  className,
  ...title
}: Readonly<{
  title: string;
  count?: number | undefined;
  hint?: ReactNode;
  actions?: ReactNode;
  wideActions?: boolean;
  children: ReactNode;
  className?: string;
}>): JSX.Element {
  return (
    <section className={cn('min-w-0', className)}>
      <SectionTitle {...title} />
      {children}
    </section>
  );
}

/** On a computer a thin line between the parts of a column, but over what has a frame of its own (`data-framed`); on a phone the space is enough. */
const PARTS =
  'space-y-10 nav:space-y-0 nav:*:not-last:pb-8 nav:[&>*:not(:first-child):not([data-framed])]:border-t nav:[&>*:not(:first-child):not([data-framed])]:border-line nav:[&>*:not(:first-child):not([data-framed])]:pt-7';

/** The side column's ground: from its top to the right edge and the bottom of the page, where the shell cuts it. */
const BAND =
  'lg:relative lg:isolate lg:pt-6 lg:pl-8 lg:before:absolute lg:before:top-0 lg:before:-right-[100vw] lg:before:-bottom-[100vh] lg:before:left-0 lg:before:-z-10 lg:before:rounded-tl-2xl lg:before:border-t lg:before:border-l lg:before:border-line lg:before:bg-side';

/**
 * What a page is about on the left, on the page itself; what completes it on the right, on a darker
 * band as the menu's. One column where there is no room, or nothing to put at the side.
 */
export function Columns({
  children,
  side,
  last,
}: Readonly<{
  children: ReactNode;
  /** null: nothing completes the page now. */
  side: ReactNode;
  /** Goes on under the main column; in one column, after the side. */
  last?: ReactNode;
}>): JSX.Element {
  return (
    <div
      className={cn(
        'grid grid-cols-1 gap-x-8 gap-y-10 xl:gap-x-10',
        side !== null &&
          'lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_22rem] 2xl:grid-cols-[minmax(0,1fr)_26rem]',
        last !== undefined && 'lg:grid-rows-[auto_1fr] lg:gap-y-8',
      )}
    >
      <div className={cn('min-w-0', PARTS)}>{children}</div>
      {/* Beside both: its height must not leave a hole between the main column and what goes on under it. */}
      {side === null ? null : (
        <div
          className={cn('min-w-0', PARTS, BAND, last !== undefined && 'lg:col-start-2 lg:row-span-2 lg:row-start-1')}
        >
          {side}
        </div>
      )}
      {last === undefined ? null : (
        <div
          className={cn(
            'min-w-0 lg:not-has-[>[data-framed]:first-child]:border-t lg:border-line lg:not-has-[>[data-framed]:first-child]:pt-7',
            PARTS,
          )}
        >
          {last}
        </div>
      )}
    </div>
  );
}

/** What a page is mainly about, on a computer: a soft ground that fades, without a border. One a page, or it points at nothing. */
export function WorkArea({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  return (
    <div className="@container min-w-0 nav:-mx-3 nav:rounded-2xl nav:bg-linear-to-b nav:from-raised nav:to-page nav:to-[30rem] nav:p-5">
      {children}
    </div>
  );
}

export interface Fact {
  readonly label: string;
  readonly value: ReactNode;
  readonly hint?: string;
  /** The colour of a gain or a loss. */
  readonly className?: string;
}

/** Names and figures one under the other, a thin line between them. */
export function Facts({ rows }: Readonly<{ rows: readonly Fact[] }>): JSX.Element {
  return (
    <dl className="divide-y divide-line text-sm">
      {rows.map((row, index) => (
        // Two can have the same name: the two coins supplied to a pool.
        <div key={`${row.label}|${String(index)}`} className="flex items-baseline justify-between gap-4 py-2.5">
          <dt className="shrink-0 text-sub">
            {row.label}
            {row.hint ? <span className="block max-w-48 text-xs text-mute">{row.hint}</span> : null}
          </dt>
          <dd className={cn('min-w-0 text-right tabular-nums', row.className ?? 'text-ink')}>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** What a list says when it has nothing to show. */
export function Empty({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  return <p className="text-sm text-mute">{children}</p>;
}

/** Title of a section inside a page, with a count and actions on the right. */
export function SectionTitle({
  title,
  count,
  hint,
  actions,
  wideActions = false,
}: Readonly<{
  title: string;
  count?: number | undefined;
  hint?: ReactNode;
  actions?: ReactNode;
  /** The actions do not fit beside the title on a phone: there they come last, after the hint. */
  wideActions?: boolean;
}>): JSX.Element {
  return (
    <header className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5">
      <h2 className="flex min-h-9 items-center gap-2 text-lg font-semibold tracking-tight text-ink">
        {title}
        <Count value={count} />
      </h2>
      {wideActions ? <div className="max-sm:order-last max-sm:mt-2 max-sm:w-full">{actions}</div> : actions}
      {hint ? <p className="basis-full text-sm text-sub">{hint}</p> : null}
    </header>
  );
}

/** Folded parts one under the other, a thin line between them: each one a `Fold` without its box. */
export function Folds({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  return (
    <div data-framed className="divide-y divide-line border-y border-line empty:hidden">
      {children}
    </div>
  );
}

/** A card folded to its title: the details most visits do not need, mounted (and read) once it is opened. */
export function Fold({
  title,
  count,
  hint,
  bare = false,
  children,
}: Readonly<{
  title: string;
  count?: number | undefined;
  hint?: ReactNode;
  /** One of the `Folds`, without a box around it. */
  bare?: boolean;
  children: ReactNode;
}>): JSX.Element {
  const [opened, setOpened] = useState(false);
  return (
    <details
      className={cn('group', !bare && 'rounded-2xl border border-line bg-panel')}
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true);
      }}
    >
      <summary
        className={cn(
          'flex cursor-pointer list-none items-center justify-between gap-3 py-4 [&::-webkit-details-marker]:hidden',
          !bare && 'px-4 sm:px-6',
        )}
      >
        <span className="min-w-0">
          <span className="flex items-center gap-2 text-base font-semibold text-ink">
            {title}
            <Count value={count} />
          </span>
          {hint ? <span className="mt-0.5 block text-sm text-sub">{hint}</span> : null}
        </span>
        <span aria-hidden className="shrink-0 text-mute transition group-open:rotate-90">
          ›
        </span>
      </summary>
      {opened ? <div className={cn('space-y-4 pb-4 sm:pb-6', !bare && 'px-4 sm:px-6')}>{children}</div> : null}
    </details>
  );
}

/** A button that reads as a link, under a list: what else there is to show. */
export function TextButton({
  onClick,
  quiet = false,
  className,
  children,
}: Readonly<{ onClick: () => void; quiet?: boolean; className?: string; children: ReactNode }>): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'block rounded text-left text-sm',
        quiet ? 'text-mute hover:text-ink' : 'font-medium text-accent hover:text-ink',
        className,
      )}
    >
      {children}
    </button>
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
      className="mt-3 -ml-2 rounded-lg px-2 py-1 text-xs font-medium text-sub hover:bg-strong hover:text-ink"
    >
      {open ? 'Show fewer' : ['Show', String(hidden), 'more', what].filter(Boolean).join(' ')}
    </button>
  );
}
