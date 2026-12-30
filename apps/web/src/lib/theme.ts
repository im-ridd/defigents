/**
 * The colours of `app/theme.css`, for what cannot take a class: the shapes of a chart and the
 * canvas. Same names, never a value.
 */
export type ColorName =
  | 'page'
  | 'panel'
  | 'raised'
  | 'strong'
  | 'line'
  | 'edge'
  | 'ink'
  | 'sub'
  | 'mute'
  | 'gain'
  | 'loss'
  | 'warn'
  | 'accent'
  | 'part-1'
  | 'part-2'
  | 'part-3'
  | 'part-4'
  | 'part-5'
  | 'part-6';

/** The page's colour, written also here because the browser wants it before any style is read. */
export const PAGE_COLOR = '#121517';

const variable = (name: ColorName): string => `--color-${name}`;

/** For an SVG attribute or an inline style. */
export const color = (name: ColorName): string => `var(${variable(name)})`;

/** The parts of one whole, in the order they are given out (classes for the background). */
export const PART_FILLS = ['bg-part-1', 'bg-part-2', 'bg-part-3', 'bg-part-4', 'bg-part-5', 'bg-part-6'] as const;

export interface Paint {
  readonly color: (name: ColorName) => string;
  readonly font: string;
}

/** For a canvas, which knows nothing of CSS variables: the values as the element has them. */
export function paintOf(element: Element): Paint {
  const style = getComputedStyle(element);
  return { color: (name) => style.getPropertyValue(variable(name)).trim(), font: style.fontFamily };
}
