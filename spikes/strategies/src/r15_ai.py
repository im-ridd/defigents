"""Research 15, the experiments with AI. One small language for rules, the same for everybody:
{"tf": "4h", "when": [["move", 20, ">", 1.0], ["calm", 10, "<", 0]], "hold": 12, "short": true}
All the conditions must hold at a close; the position lasts `hold` candles from the last time they did; shorts are the mirror.
python src/r15_ai.py prepare | random | rules <file> | genetic real|<seed>"""
import json, pickle, sys, time
import numpy as np
import pandas as pd
from r15_lib import *

ODD = {'move', 'place', 'trend', 'bar'}
LEVELS = {'move': [-2, -1.5, -1, -.5, 0, .5, 1, 1.5, 2], 'trend': [-2, -1.5, -1, -.5, 0, .5, 1, 1.5, 2], 'place': [-.9, -.6, -.3, 0, .3, .6, .9], 'bar': [-.9, -.6, -.3, 0, .3, .6, .9],
          'calm': [-.5, -.25, 0, .25, .5], 'crowd': [-.5, -.25, 0, .25, .5], 'hour': [4, 8, 12, 16, 20]}
LENGTHS, HOLDS, TFS = [5, 10, 20, 50, 100, 200], [1, 3, 6, 12, 24, 48, 96], ['1h', '4h', '1d']


class Slim:
    """What a rule needs of a market at one candle length."""
    def __init__(self, m, tf):
        b = m.bars(tf)
        self.o, self.h, self.l, self.c, self.v = b.o, b.h, b.l, b.c, b.v
        self.hour, self.first, self.days = (b.clock % DAY) // HOUR, np.flatnonzero(b.new), b.day[b.new]
        self.k, self.cost = np.nan_to_num(m.scale(b)), m.cost
        self.long, self.short = b.long, b.short
        self.move = np.r_[b.o[1:], b.c[-1]] / b.o - 1
        r = pd.Series(np.log(b.c)).diff()
        self.sd = r.rolling(int(30 * DAY / TF[tf]) if tf != '1d' else 30).std().to_numpy()
        self.r, self.kept = r, {}

    def feature(self, name, n):
        if (name, n) in self.kept: return self.kept[name, n]
        c = pd.Series(self.c)
        with np.errstate(all='ignore'):
            if name == 'move': x = np.log(c / c.shift(n)) / (self.sd * n ** .5)
            elif name == 'trend': x = (c / c.rolling(n).mean() - 1) / (self.sd * n ** .5)
            elif name == 'place': lo, hi = pd.Series(self.l).rolling(n).min(), pd.Series(self.h).rolling(n).max(); x = 2 * (c - lo) / (hi - lo) - 1
            elif name == 'bar': x = 2 * (self.c - self.l) / (self.h - self.l) - 1
            elif name == 'calm': x = np.log(self.r.rolling(n).std() / self.r.rolling(10 * n).std())
            elif name == 'crowd': v = pd.Series(self.v); x = np.log(v.rolling(n).mean() / v.rolling(10 * n).mean())
            else: x = self.hour.astype(float)
        if len(self.kept) > 24: self.kept.pop(next(iter(self.kept)))
        self.kept[name, n] = x = np.asarray(x, 'f4')
        return x

    def side(self, rule):
        up, down = np.ones(len(self.c), bool), np.ones(len(self.c), bool)
        for name, n, how, level in rule['when']:
            x = self.feature(name, n)
            up &= x > level if how == '>' else x < level
            down &= (x < -level if how == '>' else x > -level) if name in ODD else (x > level if how == '>' else x < level)
        if not any(t[0] in ODD for t in rule['when']) or not rule['short']: down[:] = False
        s = pd.Series(np.where(up & ~down, 1., np.where(down & ~up, -1., np.nan)))
        return s.ffill(limit=rule['hold'] - 1).fillna(0).to_numpy() if rule['hold'] > 1 else s.fillna(0).to_numpy()

    def run(self, rule):
        """Net and costless return of each day, and the number of trades."""
        s = self.side(rule)
        w = np.r_[0., (s * self.k)[:-1]]
        gross = w * self.move
        turn = np.abs(np.diff(np.r_[0., w])) * self.cost + np.where(w > 0, w * self.long, -w * self.short)
        q = np.sign(w)
        return np.add.reduceat(gross - turn, self.first), np.add.reduceat(gross, self.first), int(((q != 0) & (q != np.r_[0., q[:-1]])).sum())


def tossed(m, seed):
    """The same candles, each with its side drawn at random."""
    raw = m.raw
    x = np.log(raw[:, 1:5] / np.r_[raw[0, 1], raw[:-1, 4]][:, None])
    x = np.where((np.random.default_rng(seed).random(len(raw)) < .5)[:, None], x, -x[:, [0, 2, 1, 3]])
    x = x - .5 * x[:, 3].var()
    base = np.r_[0., np.cumsum(x[:, 3])[:-1]]
    return Market(m.name, np.column_stack([raw[:, 0], 100 * np.exp(x + base[:, None]), raw[:, 5:]]), m.base, m.crypto, m.funding)


def prepare():
    for name in MAJORS + TRAD:
        m = major(name) if name in MAJORS else study(name)
        for tag, q in [('real', m)] + [(str(s), tossed(m, s)) for s in (1, 2, 3)]:
            pickle.dump({tf: Slim(q, tf) for tf in TFS}, open(R15 / 'raw' / f'slim-{tag}-{name}.pkl', 'wb'))
        print(name, flush=True)


def field(tag): return {n: pickle.load(open(R15 / 'raw' / f'slim-{tag}-{n}.pkl', 'rb')) for n in MAJORS + TRAD}


def score(rule, markets):
    """t of the weekly return of the six markets together, after costs; and the parts."""
    rows, free, trades = {}, {}, 0
    for name, m in markets.items():
        q = m[rule['tf']]
        net, gross, n = q.run(rule)
        rows[name], free[name], trades = pd.Series(net, index=q.days), pd.Series(gross, index=q.days), trades + n
    def t(names, x):
        s = pd.concat([x[n] for n in names], axis=1).sort_index()
        w = weekly(s.mean(axis=1)).to_numpy()
        return float(w.mean() / w.std() * len(w) ** .5) if w.std() > 0 else 0.
    every = list(markets)
    coins, trad = [n for n in every if markets[n]['1d'].cost > 5e-4], [n for n in every if markets[n]['1d'].cost <= 5e-4]
    out = dict(t=t(every, rows), free=t(every, free), trades=trades, coins=t(coins, rows) if coins else 0., trad=t(trad, rows) if trad else 0.)
    if trades < 100: out['t'] = min(out['t'], 0.)          # too few to say anything
    return out


def chance(rng):
    """A rule drawn at random from the language."""
    when = []
    for _ in range(rng.integers(1, 4)):
        name = str(rng.choice(list(LEVELS)))
        when.append([name, int(rng.choice(LENGTHS)), str(rng.choice(['>', '<'])), float(rng.choice(LEVELS[name]))])
    return dict(tf=str(rng.choice(TFS)), when=when, hold=int(rng.choice(HOLDS)), short=bool(rng.random() < .7))


def text(r): return f"{r['tf']} {' and '.join(f'{a}{n} {h} {x:g}' for a, n, h, x in r['when'])}, hold {r['hold']}{', both sides' if r['short'] else ', longs'}"


def show(rows):
    for r, s in rows: print(f"t {s['t']:5.2f}  free {s['free']:5.2f}  coins {s['coins']:5.2f}  trad {s['trad']:5.2f}  trades {s['trades']:6d}  {text(r)}")


def change(a, b, rng):
    """A child: part of one parent, part of the other, and one thing changed."""
    r = json.loads(json.dumps(a))
    if rng.random() < .6:
        pool = a['when'] + b['when']
        r['when'] = [pool[i] for i in rng.permutation(len(pool))[:rng.integers(1, 4)]]
        if rng.random() < .5: r['tf'], r['hold'] = b['tf'], b['hold']
    what = rng.integers(0, 5)
    if what == 0: r['tf'] = str(rng.choice(TFS))
    if what == 1: r['hold'] = int(rng.choice(HOLDS))
    if what == 2: r['short'] = not r['short']
    if what >= 3:
        i = rng.integers(0, len(r['when'])); q = list(r['when'][i])
        if what == 3: q[1] = int(rng.choice(LENGTHS))
        else: q = [q[0], q[1], str(rng.choice(['>', '<'])), float(rng.choice(LEVELS[q[0]]))]
        r['when'] = [q if k == i else x for k, x in enumerate(r['when'])]
    return r


def genetic(tag, size=60, rounds=15):
    markets, rng = field(tag), np.random.default_rng(15)
    known = {}
    def value(r):
        k = json.dumps(r, sort_keys=True)
        if k not in known: known[k] = (r, score(r, markets))
        return known[k][1]['t']
    people = [chance(rng) for _ in range(size)]
    for g in range(rounds):
        people.sort(key=value, reverse=True)
        top = people[:size // 4]
        people = top[:5] + [change(top[rng.integers(len(top))], top[rng.integers(len(top))], rng) for _ in range(size - 10)] + [chance(rng) for _ in range(5)]
    for r in people: value(r)
    best = sorted(known.values(), key=lambda x: -x[1]['t'])
    json.dump(best[:20], open(R15 / f'ai-genetic-{tag}.json', 'w'))
    print(tag, len(known), 'rules tried'); show(best[:5])


if __name__ == '__main__':
    t = time.time(); what = sys.argv[1]
    if what == 'prepare': prepare()
    if what == 'random':
        rng = np.random.default_rng(2026); markets = field('real')
        rows = sorted(((r, score(r, markets)) for r in (chance(rng) for _ in range(40))), key=lambda x: -x[1]['t'])
        json.dump(rows, open(R15 / 'ai-random.json', 'w')); show(rows[:8]); print('mean t', np.mean([s['t'] for _, s in rows]), 'free', np.mean([s['free'] for _, s in rows]))
    if what == 'rules':
        rows = [(r, score(r, field('real') if i < 0 else MARKETS)) for MARKETS in [field('real')] for i, r in enumerate(json.load(open(sys.argv[2])))]
        json.dump(rows, open(sys.argv[2].replace('.json', '-scored.json'), 'w')); show(rows)
    if what == 'genetic': genetic(sys.argv[2])
    print(round(time.time() - t), 's')
