export const EYE_TEST_HREF = '/agents/lab/eye-test';

export const deckHref = (id: string): string => `${EYE_TEST_HREF}?deck=${encodeURIComponent(id)}`;
export const resultsHref = (id: string): string => `${deckHref(id)}&view=results`;
