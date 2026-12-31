'use client';

import { useEffect, useId, useRef, useState, type JSX, type ReactNode } from 'react';
import { choicesLike, SEARCH_FROM, type PickText } from '@/lib/pick.ts';
import { Sheet } from './sheet.tsx';
import { cn } from './ui.tsx';

/** One choice of a list. */
export interface Choice<T extends string = string> extends PickText {
  readonly value: T;
  /** Its logo, or whatever stands for it. */
  readonly mark?: ReactNode;
  /** At the right end: a price, what is held. */
  readonly aside?: string | undefined;
  /** Under it, smaller. */
  readonly asideNote?: string | undefined;
  /** What the button of a filter says of it, where the whole name repeats that of the filter. */
  readonly short?: string | undefined;
  /** Shown, but it cannot be picked now. */
  readonly disabled?: boolean | undefined;
}

/** From how many choices the list takes two columns on a computer. */
const WIDE_FROM = 13;

/** The mark, the name and the figure of a choice, the same in the list and on the button that opens it. */
function ChoiceLine({ choice }: Readonly<{ choice: Choice }>): JSX.Element {
  const { mark, label, note, aside, asideNote } = choice;
  return (
    <>
      {mark}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-ink">{label}</span>
        {note === undefined ? null : <span className="block truncate text-xs text-sub">{note}</span>}
      </span>
      {aside === undefined ? null : (
        <span className="shrink-0 text-right text-sm text-ink tabular-nums">
          {aside}
          {asideNote === undefined ? null : <span className="block text-xs text-sub">{asideNote}</span>}
        </span>
      )}
    </>
  );
}

function ChoiceRow({
  choice,
  chosen,
  onPick,
}: Readonly<{ choice: Choice; chosen: boolean; onPick: () => void }>): JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={chosen}
      disabled={choice.disabled}
      onClick={onPick}
      className={cn(
        'flex h-full min-h-11 w-full items-center gap-4 rounded-xl px-3 py-2.5 text-left transition disabled:cursor-not-allowed disabled:opacity-40',
        chosen ? 'bg-accent/10' : 'enabled:hover:bg-raised',
      )}
    >
      <ChoiceLine choice={choice} />
      {chosen ? (
        <span aria-hidden className="text-accent">
          ✓
        </span>
      ) : null}
    </button>
  );
}

function SearchField({
  label,
  value,
  onChange,
  onEnter,
}: Readonly<{
  label: string;
  value: string;
  onChange: (value: string) => void;
  onEnter: () => void;
}>): JSX.Element {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // With a mouse one types at once; on a phone the keyboard would cover the list.
    if (window.matchMedia('(pointer: fine)').matches) field.current?.focus();
  }, []);
  return (
    <input
      ref={field}
      type="search"
      aria-label={label}
      placeholder={label}
      autoComplete="off"
      value={value}
      onChange={(event) => {
        onChange(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') onEnter();
      }}
      className="block w-full rounded-xl border border-edge bg-panel px-3 py-2.5 text-base text-ink placeholder:text-mute focus:border-accent focus:outline-none"
    />
  );
}

/** The app's own list of choices, in a panel: searched by typing when it is long. */
export function PickSheet<T extends string>({
  title,
  search = 'Search',
  options,
  value,
  foot,
  onPick,
  onClose,
}: Readonly<{
  title: string;
  /** What the search field says. */
  search?: string | undefined;
  options: readonly Choice<T>[];
  value: T | undefined;
  /** What to know before picking, under the list. */
  foot?: string | undefined;
  onPick: (value: T) => void;
  onClose: () => void;
}>): JSX.Element {
  const [typed, setTyped] = useState('');
  const searched = options.length >= SEARCH_FROM;
  const wide = options.length >= WIDE_FROM;
  const shown = choicesLike(options, typed);
  const pick = (choice: Choice<T> | undefined): void => {
    if (choice === undefined) return;
    onPick(choice.value);
    onClose();
  };
  return (
    <Sheet open wide={wide} onClose={onClose} title={title}>
      <div className="space-y-4">
        {searched ? (
          <SearchField
            label={search}
            value={typed}
            onChange={setTyped}
            onEnter={() => {
              if (typed.trim() !== '') pick(shown.find((choice) => choice.disabled !== true));
            }}
          />
        ) : null}
        {/* A long list keeps its height, so that the panel does not shrink while searching. */}
        <div className={cn(searched && 'min-h-[50dvh]')}>
          {shown.length === 0 ? <p className="px-2 text-sm text-sub">Nothing found.</p> : null}
          <ul className={cn('-mx-1 grid grid-cols-1 content-start gap-0.5', wide && 'lg:grid-cols-2 lg:gap-x-3')}>
            {shown.map((choice) => (
              <li key={choice.value} className="min-w-0">
                <ChoiceRow
                  choice={choice}
                  chosen={choice.value === value}
                  onPick={() => {
                    pick(choice);
                  }}
                />
              </li>
            ))}
          </ul>
        </div>
        {foot === undefined ? null : <p className="text-xs text-sub">{foot}</p>}
      </div>
    </Sheet>
  );
}

const Arrow = (): JSX.Element => (
  <span aria-hidden className="shrink-0 text-sub">
    ▾
  </span>
);

/** What a box is about, a coin or a market: its logo, its name and its network, and the way to change it. */
export function PickButton({
  mark,
  name,
  note,
  label,
  onClick,
}: Readonly<{ mark: ReactNode; name: string; note: string; label: string; onClick: () => void }>): JSX.Element {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={`${label}: now ${name}, ${note}`}
      onClick={onClick}
      className="flex shrink-0 items-center gap-3 rounded-2xl border border-line bg-raised py-1.5 pr-3 pl-2 text-left text-sm hover:border-edge focus-visible:outline-2 focus-visible:outline-accent"
    >
      {mark}
      <span className="leading-tight">
        <span className="block font-semibold text-ink">{name}</span>
        <span className="block text-xs text-sub">{note}</span>
      </span>
      <Arrow />
    </button>
  );
}

interface PickerProps<T extends string> {
  readonly label: string;
  readonly value: T;
  readonly options: readonly Choice<T>[];
  readonly onChange: (value: T) => void;
  /** What the search field of its list says. */
  readonly search?: string;
}

/**
 * One of many, in a form: the choice made, which opens the list. Every dropdown of the app is this
 * one or `FilterPicker`, never the browser's own list.
 */
export function Picker<T extends string>({
  label,
  title = label,
  hideLabel = false,
  value,
  options,
  onChange,
  search,
  placeholder = 'Choose…',
  hint,
}: PickerProps<T> &
  Readonly<{
    /** What its list is called, where the label alone says too little. */
    title?: string;
    /** The label is only read aloud: what the choice is about is clear from its place. */
    hideLabel?: boolean;
    placeholder?: string;
    hint?: string;
  }>): JSX.Element {
  const [open, setOpen] = useState(false);
  const id = useId();
  const chosen = options.find((choice) => choice.value === value);
  return (
    <div className="min-w-0 text-sm">
      <span id={`${id}-label`} className={hideLabel ? 'sr-only' : 'font-medium text-ink'}>
        {label}
      </span>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-labelledby={`${id}-label ${id}-value`}
        onClick={() => {
          setOpen(true);
        }}
        className={cn(
          'flex w-full items-center gap-3 rounded-lg border border-edge bg-page px-3 py-2 text-left hover:border-mute focus-visible:border-accent focus-visible:outline-none',
          !hideLabel && 'mt-1.5',
        )}
      >
        <span id={`${id}-value`} className="flex min-w-0 flex-1 items-center gap-3">
          {chosen ? <ChoiceLine choice={chosen} /> : <span className="truncate text-sub">{placeholder}</span>}
        </span>
        <Arrow />
      </button>
      {hint === undefined ? null : <p className="mt-1.5 text-xs text-mute">{hint}</p>}
      {open ? (
        <PickSheet
          title={title}
          search={search}
          options={options}
          value={value}
          onPick={onChange}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

/** One of many, among the filters of a list: a small button with the name of the filter and what it lets through. */
export function FilterPicker<T extends string>({
  label,
  value,
  usual,
  options,
  onChange,
  search,
  className,
}: PickerProps<T> &
  Readonly<{
    /** The choice that filters nothing, or that of the start: any other one stands out. */
    usual: T;
    className?: string;
  }>): JSX.Element {
  const [open, setOpen] = useState(false);
  const chosen = options.find((choice) => choice.value === value);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setOpen(true);
        }}
        className={cn(
          'flex min-h-10 min-w-0 items-center gap-2 rounded-full border bg-panel px-3.5 py-1 text-left text-sm hover:border-mute focus-visible:outline-2 focus-visible:outline-accent',
          value === usual ? 'border-line' : 'border-accent',
          className,
        )}
      >
        <span className={cn('shrink-0 text-sub', value !== usual && 'max-sm:sr-only')}>{label}</span>
        {value === usual ? null : chosen?.mark}
        <span className="min-w-0 flex-1 truncate font-medium text-ink">{chosen?.short ?? chosen?.label}</span>
        <Arrow />
      </button>
      {open ? (
        <PickSheet
          title={label}
          search={search}
          options={options}
          value={value}
          onPick={onChange}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
