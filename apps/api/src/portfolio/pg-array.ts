/**
 * Postgres array literal sent as ONE parameter (Drizzle expands JS arrays into `($1, $2…)` lists,
 * which `unnest` cannot take). Values are ids and ISO timestamps, quoted and escaped anyway.
 */
export function pgArray(values: readonly string[]): string {
  const quoted = values.map((v) => '"' + v.replaceAll('\\', '\\\\').replaceAll('"', '\\"') + '"');
  return '{' + quoted.join(',') + '}';
}
