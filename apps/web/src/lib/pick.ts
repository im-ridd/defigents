/** What a choice of a list is searched by. */
export interface PickText {
  readonly label: string;
  /** The small line under the name. */
  readonly note?: string | undefined;
  /** Other words that find it: a ticker, an address. */
  readonly find?: string | undefined;
}

/** From how many choices a list has a search field: fewer are read at a glance. */
export const SEARCH_FROM = 8;

const textOf = ({ label, note = '', find = '' }: PickText): string => `${label} ${note} ${find}`.toLowerCase();

/** The choices with every word typed, those whose name starts with it first; all of them when nothing is typed. */
export function choicesLike<T extends PickText>(choices: readonly T[], search: string): readonly T[] {
  const typed = search.trim().toLowerCase();
  if (typed === '') return choices;
  const words = typed.split(/\s+/);
  const starts = (choice: T): boolean => choice.label.toLowerCase().startsWith(typed);
  const found = choices.filter((choice) => {
    const text = textOf(choice);
    return words.every((word) => text.includes(word));
  });
  return [...found.filter(starts), ...found.filter((choice) => !starts(choice))];
}
