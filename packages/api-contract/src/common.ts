import { z } from 'zod';

/** Uniform error body: `code` is stable (machine-readable), `message` is for humans (Italian). */
export const errorBody = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});
export type ErrorBody = z.infer<typeof errorBody>;

export const isoDate = z.iso.datetime({ offset: true });
export const uuid = z.uuid();

/** Short human-entered labels (names of users, workspaces, passkeys). */
export const label = z.string().trim().min(1).max(80);
