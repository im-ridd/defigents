"""Research 17, block 2: every strategy already tried (2020-2026), on only in one phase of BTC, against always on and against fake calendars;
and the switch among them from 2022. python src/r17_known.py pairs|switch [fakes]"""
import json, re, sys
from r17_lib import *
from r15_judge import everything, is_main
from r15_lib import MAJORS

A, Z = dayno('2020-01-01'), dayno('2026-12-22')
DAYS = np.arange(A, Z + 1)
SPLIT = dayno('2024-01-01') - A
ONOFF = 8.5e-4


def from_file(path):
    j = json.loads(path.read_text())
    rows = j if isinstance(j, list) else j['series']
    return pd.Series([r for _, r in rows], index=[int(t // 86_400_000) for t, _ in rows])


def bounces(name):
    """The trades of a rule as a daily account: each risks a tenth of the capital, booked on the day it opened."""
    x = pd.read_pickle(OUT / 'r16' / f'{name}.pkl')
    day = (x.t // 86_400_000).astype(int)
    one = lambda c: ((x.gross - c * x.cost - x.fin) * .1).groupby(day.to_numpy()).sum().reindex(range(int(day.min()), int(day.max()) + 1)).fillna(0.)
    return one(1), one(2)


def known():
    """{name: (net, net with costs doubled or None)}"""
    out = {}
    for f in sorted(OUT.glob('result-*.json')):
        n = f.stem[7:]
        if re.search(r'twice|stop|hyperliquid|paper|trend-', n): continue
        j = json.loads(f.read_text())
        twice = OUT / f'result-{n}-twice.json'
        d = pd.Series([r for _, r in j['twice']], index=[int(t // 86_400_000) for t, _ in j['twice']]) if isinstance(j, dict) and 'twice' in j and isinstance(j['twice'], list) else from_file(twice) if twice.exists() else None
        out['10 ' + n.replace('second-', '')] = (from_file(f), d)
    for n, coins in (('trend-following', MAJORS[:2]), ('breakout', MAJORS), ('support-resistance', MAJORS)):
        out['bot ' + n] = (pd.concat([from_file(OUT / f'existing-{n}-{c}.json') for c in coins], axis=1).mean(axis=1), None)
    out['14 channels'] = (from_file(OUT / 'channels-main.json'), None)
    for k in range(1, 6): out[f'16 bounce {k}'] = bounces(f'confirm-{k}')
    out['16 bounce 1, majors'] = bounces('rule1-majors')
    from r15_judge import joined
    for (g, idea, label), res in everything().items():
        if g in ('top', 'majors', 'coins') and is_main(idea, label) and not (g == 'majors' and idea in ('A1', 'A2', 'A3')):
            out[f'15 {idea} {g}'] = (joined(g, idea, res), joined(g, idea, res, 2.))
    return out


def table():
    """Days by strategies: net and doubled returns, NaN where a strategy has no history yet."""
    k = known()
    put = lambda s: s.reindex(DAYS).where(DAYS >= max(A, s.index[0])).where(DAYS <= s.index[-1]) if len(s) else s
    names = list(k)
    net = np.column_stack([put(k[n][0]).to_numpy() for n in names])
    twice = np.column_stack([put(k[n][1] if k[n][1] is not None else k[n][0]).to_numpy() for n in names])
    for x, s in ((net, 0), (twice, 1)):       # days without orders inside a history give nothing
        for j in range(x.shape[1]):
            ok = np.flatnonzero(np.isfinite(x[:, j]))
            x[ok[0]:ok[-1] + 1, j] = np.nan_to_num(x[ok[0]:ok[-1] + 1, j])
    return names, net, twice


def btc_phases():
    l = lines(['BTC'])[0]
    i = np.searchsorted(l.day, A)
    return {m: l.phase[m][i:i + len(DAYS)] for m in MAPS}


def fall(x):
    e = np.cumprod(1 + np.nan_to_num(x), axis=0)
    return (1 - e / np.maximum.accumulate(np.maximum(e, 1), axis=0)).max(0)


def sharpe(x):
    with np.errstate(all='ignore'): return np.nanmean(x, 0) / np.nanstd(x, 0) * np.sqrt(365)


def gated(x, on, cost):
    flips = np.abs(np.diff(on.astype(float), prepend=0.))[:, None]
    return np.where(np.isfinite(x), x * on[:, None] - flips * cost, np.nan)


class Always:
    def __init__(self, net, twice): self.s, self.s2, self.dd = sharpe(net), sharpe(twice), fall(net * (.1 / (np.nanstd(net, 0) * np.sqrt(365))))


def passes(net, twice, base, on):
    """Conditions 1 to 3 for every strategy at once, and the Sharpe of being on only there."""
    g, g2 = gated(net, on, ONOFF), gated(twice, on, 2 * ONOFF)
    s, s2 = sharpe(g), sharpe(g2)
    with np.errstate(all='ignore'): dd = fall(g * (.1 / (np.nanstd(g, 0) * np.sqrt(365))))
    halves = (np.nansum(g[:SPLIT], 0) > 0) & (np.nansum(g[SPLIT:], 0) > 0)
    runs = spans(on.astype(int), 1)
    each = np.array([np.nansum(g[i:j], 0) for i, j in runs]) if runs else np.zeros((1, net.shape[1]))
    enough = (len(runs) >= 8) & (np.nansum(g, 0) - np.sort(each, 0)[-3:].sum(0) > 0)
    c = np.array([(s > base.s) & (s2 > base.s2) & (dd <= base.dd) & (s > 0) & (s2 > 0), halves, enough])
    return c, s, g


if __name__ == '__main__':
    mode, fakes = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 100
    names, net, twice = table()
    phase = btc_phases()
    base = Always(net, twice)
    rng = np.random.default_rng(17)
    moves = [int(k) for k in rng.uniform(60, len(DAYS) - 60, fakes)]
    if mode == 'pairs':
        print(len(names), 'strategies;', ', '.join(f'{n} {np.isfinite(net[:, i]).sum()}' for i, n in enumerate(names)))
        total, lucky, near = 0, np.zeros(fakes), []
        for m, labels in MAPS.items():
            for k, label in enumerate(labels):
                on = phase[m] == k
                c, s, g = passes(net, twice, base, on)
                beaten, fs = np.zeros(len(names)), []
                for q, move in enumerate(moves):
                    fc, f, _ = passes(net, twice, base, np.roll(on, move))
                    beaten += s > f; lucky[q] += fc.all(0).sum(); fs.append(f)
                beaten /= fakes
                total += c.all(0).sum()
                print(f'{m} {label}: {len(spans(on.astype(int), 1))} stretches, {on.mean():.0%} of the days; first three conditions {c.all(0).sum()}, and 99 fakes {(c.all(0) & (beaten >= .99)).sum()}')
                for i in np.flatnonzero(c.all(0) | (beaten >= .99)):
                    a = (1 + np.nansum(g[:, i]) / len(DAYS)) ** 365 - 1
                    near.append((c[:, i].sum() + (beaten[i] >= .99), beaten[i], f'{names[i]:26s} {m} {label:15s} always {base.s[i]:5.2f} only there {s[i]:5.2f}, conditions {"".join("+" if x else "-" for x in c[:, i])}, fakes beaten {beaten[i]:.0%}'))
        print(f'\npairs {len(names) * 13}; first three conditions: {total} with the true dates, {np.mean(lucky):.1f} on average with fake ones (as many or more in {np.mean(lucky >= total):.0%} of them)')
        for _, _, t in sorted(near, reverse=True)[:40]: print(t)
    if mode == 'switch':
        first = dayno('2022-01-01') - A
        year = year_of(DAYS)
        ys = np.arange(2020, 2027)
        x = np.nan_to_num(net); have = np.isfinite(net)

        def run(ph, n, pool, costs=1):
            """From 2022, at each new year: for every phase the best of the past; every strategy at 10% of volatility of its past."""
            src = net if costs == 1 else twice
            out, picks = [], {}
            for y in range(2022, 2027):
                past, now = year < y, year == y
                usable = np.array([have[past, i].sum() >= 365 and have[now, i].any() and i in pool for i in range(net.shape[1])])
                size = .1 / (np.nanstd(np.where(have, net, np.nan)[past], 0) * np.sqrt(365))
                score = lambda rows: np.where(usable & (have[rows].sum(0) >= 250), sharpe(net[rows]), -9)
                overall = score(past)
                p = {k: (int(np.argmax(v)) if v.max() > 0 else -1) for k, v in ((k, score(past & (ph == k)) if (past & (ph == k)).sum() >= 250 else overall) for k in range(n))}
                picks[y] = p
                who = np.array([p.get(q, -1) for q in ph[now]])
                r = np.where(who >= 0, np.nan_to_num(src[now])[np.arange(now.sum()), np.maximum(who, 0)] * size[np.maximum(who, 0)], 0)
                before = picks[y - 1].get(ph[np.flatnonzero(now)[0] - 1], -1) if y > 2022 else -1
                r -= (np.diff(who, prepend=before) != 0) * 2 * ONOFF * costs * np.where(who >= 0, np.minimum(size[np.maximum(who, 0)], 1), 1)
                out.append(r)
            return np.concatenate(out), picks

        def together(pool, src=net):
            out = []
            for y in range(2022, 2027):
                past, now = year < y, year == y
                ok = [i for i in pool if have[past, i].sum() >= 365 and have[now, i].any()]
                size = .1 / (np.nanstd(net[past][:, ok], 0) * np.sqrt(365))
                out.append((np.nan_to_num(src[now][:, ok]) * size).mean(1))
            return np.concatenate(out)

        tell = lambda name, r: print(f'{name:34s} Sharpe {sharpe(r):5.2f} a year at 10% {np.prod(1 + r * .1 / (r.std() * np.sqrt(365))) ** (365 / len(r)) - 1:6.1%} fall {fall((r * .1 / (r.std() * np.sqrt(365)))[:, None])[0]:5.1%}')
        lab = [i for i, n in enumerate(names) if n.startswith('bot') or n == '10 carry']
        ways = [i for i, n in enumerate(names) if not n.startswith('16')]
        for title, pool in (('the four of the app', lab), (f'all the {len(ways)} already tried', ways)):
            print('\n' + title)
            tell('all together', together(pool)); tell('   costs doubled', together(pool, twice))
            tell('always the best so far', run(np.zeros(len(DAYS), int), 1, pool)[0])
            for m, labels in MAPS.items():
                r, picks = run(phase[m], len(labels), pool)
                tell('switch ' + m, r); tell('   a day late', run(np.roll(phase[m], 1), len(labels), pool)[0]); print('   halves a year', [f'{x.mean() * 365:.1%}' for x in np.array_split(r, 2)]); tell('   costs doubled', run(phase[m], len(labels), pool, 2)[0])
                got = np.array([sharpe(run(np.roll(phase[m], k), len(labels), pool)[0]) for k in moves])
                print(f'   fakes beaten {np.mean(sharpe(r) > got):.1%} (median {np.median(got):.2f}); 2026:', ', '.join(f'{l}={names[picks[2026][k]] if picks[2026][k] >= 0 else "nothing"}' for k, l in enumerate(labels)))
