import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { EyeTest } from '../app/eye-test.ts';
import { AnswerLog } from '../data/answer-log.ts';
import { CandleStore } from '../data/candle-store.ts';
import { DeckStore } from '../data/deck-store.ts';
import { DECK_DEFINITIONS, folders } from '../data/paths.ts';
import { createEyeTestServer } from '../server.ts';

const port = Number(process.env.EYE_TEST_PORT ?? 4310);
const { candles, decks, answers } = folders(process.env.EYE_TEST_DATA);
const test = new EyeTest(new CandleStore(candles), new DeckStore(DECK_DEFINITIONS, decks), new AnswerLog(answers));
createEyeTestServer(test).listen(port, '127.0.0.1', () => {
  const address = `http://localhost:${port}`;
  process.stdout.write(`Eye test ready: ${address}  (close this window to stop)\n`);
  // Used by start.cmd: the page opens only once somebody answers.
  if (process.argv.includes('--open'))
    spawn(join(process.env.SystemRoot ?? 'C:/Windows', 'explorer.exe'), [address], { stdio: 'ignore' });
});
