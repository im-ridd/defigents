import type { Method } from './r19.ts';

/** Research 19: every version of the four ways, with its place on the ordered numbers to find its neighbours. */
export interface Version { way: 'two steps' | 'fine entry' | 'part closed' | 'trailing' | 'reward'; kind: string; at: number[]; label: string; m: Method }
const versions: Version[] = [];
[0, 1 / 3, 1 / 2].forEach((first, a) => [0.5, 1, 1.5].forEach((far, z) =>
  versions.push({ way: 'two steps', kind: '', at: [a, z], label: `first ${first.toFixed(2)}, rest at ${far} ATR`, m: { steps: { first, far } } })));
[30, 60].forEach((minutes, a) => [4, 12].forEach((hours, z) => [false, true].forEach((tight) =>
  versions.push({ way: 'fine entry', kind: `${tight}`, at: [a, z], label: `${minutes} min, ${hours} h, ${tight ? 'tight' : 'usual'} stop`, m: { fine: { minutes, hours, tight } } }))));
[1 / 3, 1 / 2].forEach((part, a) => [1, 2, 3].forEach((target, z) => [false, true].forEach((lift) =>
  versions.push({ way: 'part closed', kind: `${lift}`, at: [a, z], label: `${part.toFixed(2)} at ${target}R${lift ? ', stop to entry' : ''}`, m: { partial: { part, target, lift } } }))));
[1, 2, 3].forEach((after, a) => [2, 3, 4, 9].forEach((width, z) =>
  versions.push({ way: 'trailing', kind: 'width', at: [a, z], label: `from ${after}R ${width} ATR`, m: { trailing: { after, width } } })));
[1, 1.5, 2].forEach((even, a) => versions.push({ way: 'trailing', kind: 'even', at: [a], label: `stop to entry from ${even}R`, m: { even } }));
// Research 21: only trades above one to three.
[2, 3, 4].forEach((times, a) => versions.push({ way: 'reward', kind: 'room', at: [a], label: `room of ${times}R`, m: { room: times } }));
[3, 4, 5].forEach((times, a) => versions.push({ way: 'reward', kind: 'goal', at: [a], label: `goal at ${times}R`, m: { goal: { times, only: false } } }));
[2, 3, 4].forEach((times, a) => versions.push({ way: 'reward', kind: 'only', at: [a], label: `stop or ${times}R`, m: { goal: { times, only: true } } }));
export const VERSIONS: readonly Version[] = versions;
export const near = (v: Version): Version[] =>
  VERSIONS.filter((o) => o.way === v.way && o.kind === v.kind && o.at.reduce((s, x, i) => s + Math.abs(x - v.at[i]!), 0) <= 1);
