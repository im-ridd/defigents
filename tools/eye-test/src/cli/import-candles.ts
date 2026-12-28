import { join } from 'node:path';
import { CandleStore } from '../candle-store.ts';
import { CANDLES, REPO } from '../paths.ts';
import { researchFiles } from '../research-files.ts';

/** Copies here the candles the researches left on this PC. Usage: node src/cli/import-candles.ts [folder] */
const store = new CandleStore(CANDLES);
const files = researchFiles(process.argv[2] ?? join(REPO, 'spikes', 'strategies', 'output'));
for (const { series, load } of files) store.write(series.id, load());
store.writeIndex(files.map((x) => x.series));
process.stdout.write(`${files.length} series ready\n`);
