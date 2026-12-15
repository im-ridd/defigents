/**
 * Minimal structured logger (JSON lines on stderr). Every message and string field goes through
 * `redact`: URLs (RPC endpoints embed API keys) and connection strings never reach the logs.
 */
const URL_PATTERN = /\b(?:https?|postgres(?:ql)?|rediss?):\/\/\S+/g;

export function redact(text: string): string {
  return text.replaceAll(URL_PATTERN, '***');
}

type Fields = Record<string, unknown>;

function clean(fields: Fields): Fields {
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [key, typeof value === 'string' ? redact(value) : value]),
  );
}

function write(level: 'info' | 'warn' | 'error', message: string, fields: Fields): void {
  const line = JSON.stringify({ level, time: new Date().toISOString(), msg: redact(message), ...clean(fields) });
  if (level === 'error') console.error(line);
  else console.warn(line);
}

export const log = {
  info: (message: string, fields: Fields = {}): void => {
    write('info', message, fields);
  },
  warn: (message: string, fields: Fields = {}): void => {
    write('warn', message, fields);
  },
  error: (message: string, fields: Fields = {}): void => {
    write('error', message, fields);
  },
};

/** Error text safe for logs: domain errors carry safe messages; anything else is redacted. */
export function errorText(error: unknown): string {
  return redact(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
}
