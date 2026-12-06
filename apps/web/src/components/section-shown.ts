import { createContext } from 'react';

/**
 * Whether the section around a component is the one shown (false inside a section kept mounted but
 * hidden): a sheet open in a hidden section would stay modal and invisible, so it closes.
 */
export const SectionShown = createContext(true);
