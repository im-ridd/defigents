/** How long content takes to reach its place once the finger lets it go. */
const GLIDE_MS = 240;
/** The most a single frame moves on: while a heavy section is being built, the movement waits instead of jumping. */
const FRAME_MS = 32;

/** Where it is after `ms`, from `from` pixels off its place to 0: fast first, then slowing down. */
export function glideAt(from: number, ms: number): number {
  const left = 1 - Math.min(Math.max(ms / GLIDE_MS, 0), 1);
  return from * left ** 3;
}

/**
 * Moves an element sideways from `from` pixels off its place to its place, and returns what stops it
 * there at once. Drawn frame by frame, as while the finger holds it: with an animation of the browser
 * (`Element.animate`) Chrome sometimes left the element deaf to every click (2026-12-08). At the end
 * the element has no transform left.
 */
export function glide(element: HTMLElement, from: number): () => void {
  let frame = 0;
  let last: number | undefined;
  let elapsed = 0;
  const stop = (): void => {
    cancelAnimationFrame(frame);
    element.style.transform = '';
  };
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    stop();
    return stop;
  }
  const draw = (now: number): void => {
    elapsed += Math.min(now - (last ?? now), FRAME_MS);
    last = now;
    const at = glideAt(from, elapsed);
    if (Math.abs(at) < 0.5) {
      stop();
      return;
    }
    element.style.transform = `translateX(${at.toFixed(1)}px)`;
    frame = requestAnimationFrame(draw);
  };
  element.style.transform = `translateX(${from.toFixed(1)}px)`;
  frame = requestAnimationFrame(draw);
  return stop;
}
