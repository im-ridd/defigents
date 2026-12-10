import { readFileSync } from 'node:fs';
import { createDatabase } from '@defigents/db';
import { z } from 'zod';
import { logoBytes } from '../airdrops/airdrop-logo.ts';
import { AirdropRadarRepository } from '../airdrops/airdrop-radar-repository.ts';
import { AirdropRepository } from '../airdrops/airdrop-repository.ts';
import { cardRecord } from '../airdrops/airdrop-service.ts';
import { cardImport, newUpdates, withTaskIds } from '../airdrops/card-import.ts';
import { loadConfig } from '../config.ts';
import { redactUrls } from '../redact.ts';

/**
 * Loads a card written with Claude after a research (A8, ADR 0038) from the JSON on stdin: creates
 * it, or replaces the card with the same name keeping its tasks' ids (and, without `published`, its
 * state), sets its logo and adds the timeline lines it lacks; the radar's candidate it was written
 * from, if given, is closed on it. It goes through the same checks and curation functions as the
 * API, as the platform's own account given with `--as <user id>`. Run in the API container:
 *   docker compose exec -T api node apps/api/src/cli/airdrop-card.ts --as <user id> < card.json
 */
const userId = z.uuid();

function argument(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at === -1 ? undefined : process.argv[at + 1];
}

/** What the card is now: a card replaced without `published` keeps its state. */
function stateOf(published: boolean | undefined, replaced: boolean): string {
  if (published === undefined) return replaced ? 'published state kept' : 'draft';
  return published ? 'published' : 'draft';
}

async function main(): Promise<void> {
  const curator = userId.parse(argument('--as'));
  const input = cardImport.safeParse(JSON.parse(readFileSync(0, 'utf8')));
  if (!input.success) throw new Error(`Invalid card:\n${z.prettifyError(input.error)}`);
  const { card, logo, updates, candidateId } = input.data;
  const bytes = logo === null ? null : logoBytes(logo.mime, logo.data);
  const database = createDatabase({
    connectionString: loadConfig(process.env).databaseUrl,
    maxConnections: 1,
    applicationName: 'defigents-airdrop-card',
  });
  try {
    const airdrops = new AirdropRepository(database.db);
    const existingId = await airdrops.idByName(card.name);
    const existing = existingId === undefined ? { tasks: [], updates: [] } : await airdrops.contents(existingId);
    const id = await airdrops.saveCard(curator, existingId, cardRecord(withTaskIds(card, existing)));
    if (id === undefined) throw new Error('Not saved: the account given is not the platform account');
    if (logo !== null && bytes !== null) await airdrops.setLogo(curator, id, logo.mime, bytes);
    const added = newUpdates(updates, existing);
    for (const update of added) {
      await airdrops.addUpdate(curator, id, { ...update, postedAt: new Date(update.postedAt) });
    }
    if (candidateId !== null && !(await new AirdropRadarRepository(database.db).toCard(curator, candidateId, id))) {
      throw new Error(`Card saved, but candidate ${candidateId} not found`);
    }
    const state = stateOf(card.published, existingId !== undefined);
    process.stdout.write(
      `${existingId === undefined ? 'Created' : 'Replaced'} ${card.name} (${state}): /airdrops/project?id=${id}, ` +
        `${String(added.length)} timeline lines added${logo === null ? '' : ', logo set'}\n`,
    );
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  console.error(`Error: ${error instanceof Error ? redactUrls(error.message) : 'unknown'}`);
  process.exitCode = 1;
});
