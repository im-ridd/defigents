/** The original PostgreSQL error behind a driver/ORM wrapper (Drizzle puts it in `cause`). */
export interface DatabaseErrorInfo {
  /** SQLSTATE, e.g. 42501 insufficient_privilege, 23505 unique_violation, 44000 check option. */
  code: string | undefined;
  message: string;
}

const MAX_DEPTH = 5;

function sqlState(error: Error): string | undefined {
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : undefined;
}

export function databaseError(error: unknown): DatabaseErrorInfo | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_DEPTH && current instanceof Error; depth++) {
    const code = sqlState(current);
    if (code !== undefined) return { code, message: current.message };
    current = current.cause;
  }
  return undefined;
}
