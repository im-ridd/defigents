/** Small helpers to build the page without a library. Text is always set as text, never as HTML. */

type Child = Node | string | null;

interface Options {
  readonly class?: string;
  readonly onClick?: () => void;
  readonly disabled?: boolean;
  readonly pressed?: boolean;
  readonly title?: string;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: Options = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (options.class !== undefined) node.className = options.class;
  if (options.title !== undefined) node.title = options.title;
  if (options.pressed !== undefined) node.setAttribute('aria-pressed', String(options.pressed));
  if (options.onClick) node.addEventListener('click', options.onClick);
  if (options.disabled === true) node.toggleAttribute('disabled', true);
  node.append(...children.filter((x) => x !== null));
  return node;
}

export function button(label: string, onClick: () => void, options: Omit<Options, 'onClick'> = {}): HTMLButtonElement {
  const node = el('button', { ...options, onClick }, label);
  node.type = 'button';
  return node;
}

export function byId(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw new Error(`The page has no #${id}`);
  return node;
}

const percentFormat = new Intl.NumberFormat('en-US', {
  style: 'percent',
  minimumFractionDigits: 2,
  signDisplay: 'exceptZero',
});

export const percent = (x: number): string => percentFormat.format(x);
export const signed = (x: number, digits = 2): string => `${x > 0 ? '+' : ''}${x.toFixed(digits)}`;
export function tone(x: number): 'up' | 'down' | 'soft' {
  if (x === 0) return 'soft';
  return x > 0 ? 'up' : 'down';
}

/** 95 → "1h 35m". */
export function duration(minutes: number): string {
  const total = Math.round(Math.abs(minutes));
  const parts = [
    [Math.floor(total / 1440), 'd'],
    [Math.floor((total % 1440) / 60), 'h'],
    [total % 60, 'm'],
  ] as const;
  return (
    parts
      .filter(([n]) => n > 0)
      .slice(0, 2)
      .map(([n, unit]) => `${n}${unit}`)
      .join(' ') || '0m'
  );
}
