/** Ends the hold in force, when there is one. */
let release: (() => void) | undefined;

const bottomOfScreen = (): number => window.scrollY + window.innerHeight;

/**
 * Before a part of the page changes for a shorter one: the page stays long enough for what is on the
 * screen not to be pulled down. The room it keeps is past the end of the page, never between its parts,
 * and goes away as the page scrolls back up.
 */
export function holdPage(): void {
  release?.();
  const { style } = document.body;
  let held = bottomOfScreen();
  style.minHeight = `${String(held)}px`;
  const follow = (): void => {
    held = Math.min(held, bottomOfScreen());
    style.minHeight = `${String(held)}px`;
    if (window.scrollY <= 0) release?.();
  };
  window.addEventListener('scroll', follow, { passive: true });
  release = () => {
    window.removeEventListener('scroll', follow);
    style.minHeight = '';
    release = undefined;
  };
}
