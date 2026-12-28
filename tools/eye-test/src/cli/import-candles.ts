import { join } from 'node:path';
import { CandleStore } from '../data/candle-store.ts';
import { folders, REPO } from '../data/paths.ts';
import { researchFiles } from '../data/research-files.ts';

/** Copies here the candles the researches left on this PC. Usage: node src/cli/import-candles.ts [folder] */
const store = new CandleStore(folders().candles);
const files = researchFiles(process.argv[2] ?? join(REPO, 'spikes', 'strategies', 'output'));
for (const { series, load } of files) store.write(series.id, load());
store.writeIndex(files.map((x) => x.series));
process.stdout.write(`${files.length} series ready\n`);
