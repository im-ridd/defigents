import { carry, PAPER, type CarryOptions, type CarryResult } from './carry.ts';
import { judge } from './judge.ts';
import { loadPanel } from './panel.ts';
import { btcPhases, report, save } from './report.ts';
import { carryOnHyperliquid } from './run-hyperliquid.ts';
import { between, day, figures, line, mean, pct } from './stats.ts';

/** Candidate A exactly as proposed for the paper trial, on both venues: `node src/run-paper.ts binance|hyperliquid`. */
const PUBLISHED = day('2024-01-01');
const SOURCE = day('2026-10-26');
const binance = process.argv[2] === 'binance';
const hyperliquid = binance ? undefined : carryOnHyperliquid();
const run = (o: Partial<CarryOptions> = {}): CarryResult => (hyperliquid ? hyperliquid.ranked({ ...PAPER, ...o }) : carry(loadPanel(), { ...PAPER, ...o }));

const paper = run();
const { series, book } = paper;
report(series, book.days, btcPhases(), PUBLISHED);
save(`paper-${process.argv[2]}`, { series, days: book.days });
const since = book.days.filter((d) => d.t >= PUBLISHED);
const yearly = (key: 'orders' | 'costs' | 'funding') => (since.reduce((s, d) => s + d[key], 0) / since.length) * 365;
console.log(`since 2024, a year: orders ${yearly('orders').toFixed(0)}, costs ${pct(-yearly('costs'))}, funding ${pct(-yearly('funding'))}; positions ${mean(paper.size).toFixed(1)}, stops ${paper.stops}`);
console.log(`since the source (2026-10-26) ${pct(figures(between(series, SOURCE)).total)}, deepest fall ${pct(-figures(between(series, SOURCE)).drawdown)}`);
const hard = run({ costs: 2 });
save(`paper-${process.argv[2]}-twice`, { series: hard.series, days: hard.book.days });
console.log(line('costs x2', hard.series));
console.log(line('costs x2, after', between(hard.series, PUBLISHED)));
judge('whole period', series, book.days);
judge('since 2024', between(series, PUBLISHED), since);
