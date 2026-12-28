import { readFileSync } from 'node:fs';
import { createDatabase, saveEyeTestDeck } from '@defigents/db';
import { loadConfig } from '../config.ts';
import { readPackedDeck } from '../eye-test/deck-import.ts';
import { redactUrls } from '../redact.ts';

/**
 * Adds a deck of the Eye test (ADR 0061) from the file on stdin, written by tools/eye-test. A deck already there is left
 * as it is; the same id with other content is refused. Run in the API container:
 *   docker compose exec -T api node apps/api/src/cli/eye-test-deck.ts < bounces-1.json
 */
async function main(): Promise<void> {
  const { definition, questions } = await readPackedDeck(JSON.parse(readFileSync(0, 'utf8')));
  const database = createDatabase({
    connectionString: loadConfig(process.env).databaseUrl,
    maxConnections: 1,
    applicationName: 'defigents-eye-test-deck',
  });
  try {
    const added = await saveEyeTestDeck(database.db, definition, questions);
    process.stdout.write(
      `${added ? 'Added' : 'Already there:'} ${definition.title}, ${String(questions.length)} questions\n`,
    );
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  console.error(`Error: ${error instanceof Error ? redactUrls(error.message) : 'unknown'}`);
  process.exitCode = 1;
});
