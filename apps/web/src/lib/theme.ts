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
  | 'part-4';

/** The page's colour, written also here because the browser wants it before any style is read. */
export const PAGE_COLOR = '#121517';

const variable = (name: ColorName): string => `--color-${name}`;

/** For an SVG attribute or an inline style. */
export const color = (name: ColorName): string => `var(${variable(name)})`;

/** The parts of one whole, in the order they are given out. */
export const PART_COLORS = [color('part-1'), color('part-2'), color('part-3'), color('part-4')] as const;

export interface Paint {
  readonly color: (name: ColorName) => string;
  readonly font: string;
}

/** For a canvas, which knows nothing of CSS variables: the values as the element has them. */
export function paintOf(element: Element): Paint {
  const style = getComputedStyle(element);
  return { color: (name) => style.getPropertyValue(variable(name)).trim(), font: style.fontFamily };
}
