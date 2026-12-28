// Research 22: the simulator of r22_score.py against the one the app uses, on every plan of every question. node src/r22-check.ts
import { readFileSync } from 'node:fs';
import { follow, resultInRisks } from '../../../packages/eye-test/src/trade.ts';

const rows = JSON.parse(readFileSync('output/r22/check.json', 'utf8'));
let worst = 0;
for (const r of rows) {
  const t = follow(r.plan, r.price, r.future, { fillHours: 1, holdHours: 48 }, { market: r.cost, limit: 0.00015 });
  worst = Math.max(worst, Math.abs(resultInRisks(t!) - r.result));
}
console.log(rows.length, 'trades, largest difference', worst);
