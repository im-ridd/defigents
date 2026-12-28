"""Research 15: the judge of the study data. python src/r15_judge.py -> output/r15/judge.json and the tables."""
import itertools, json, math, pickle, sys
import numpy as np
import pandas as pd
from r15_lib import *
from r15_run import HERE
from r15_rules import IDEAS, versions, BOTH, TOP

BEFORE = 3300                         # combinations of researches 06 to 14
load = lambda f: pickle.load(open(HERE / f'{f}.pkl', 'rb'))
NAMES = {'top': 'crypto top 10', 'majors': 'BTC ETH SOL', 'trad': 'S&P gold EUR', 'SPX': 'S&P 500', 'shares': 'shares', 'coins': 'coins 32'}
SINCE = {'top': '2024-01-01', 'majors': '2024-01-01', 'coins': '2024-01-01', 'trad': '2018-01-01', 'SPX': '2018-01-01', 'shares': '2018-01-01'}
KEYS = {'A1': '4h', 'A2': '1h', 'A3': '1h', 'A4': '1d', 'A5': '1w', 'A6': '4h', 'A7': '1d'}


def everything():
    """{(group, idea, label): list of the results of its markets}, on the study data."""
    out = {}
    def put(group, results):
        for k, r in results.items(): out.setdefault((group, *k), []).append(r)
    for f in sorted(HERE.glob('top-*.pkl')): put('top', load(f.stem))
    for c in MAJORS: put('majors', load(f'majors-{c}')); put('majors', load(f'old-{c}'))
    for c in TRAD:
        one = load(f'trad-{c}')
        if c == 'SPX': put('SPX', {k: v for k, v in one.items() if k[0] in ('B4', 'B5', 'B6')})
        put('trad', {k: v for k, v in one.items() if k[0] not in ('B4', 'B5', 'B6')}); put('trad', load(f'old-{c}'))
    put('shares', load('panel-shares')); put('coins', load('panel-coins'))
    return out


def joined(group, idea, results, costs=1.):
    s = series(results, costs, 10 if group == 'top' else None)
    return s[s.index < dayno('2024-01-01')] if idea == 'B13' else s


def is_main(idea, label):
    if idea[0] == 'A': return label == 'main'
    if idea == 'B10': return label == '1w main'
    return label == f'{IDEAS[idea]["main"]} main'


def near_of(idea, label_main, labels):
    tf = label_main.split(' ')[0]
    return [x for x in labels if x != label_main and ((x.startswith(tf + ' ') and not x.endswith(' main')) or x.endswith('main*') or (idea == 'B10' and x != label_main))]


def expected_best(n, sd):
    """The best Sharpe that n useless tries give by luck (Bailey and Lopez de Prado)."""
    from statistics import NormalDist
    q = NormalDist().inv_cdf
    g = .5772156649
    return sd * ((1 - g) * q(1 - 1 / n) + g * q(1 - 1 / (n * math.e)))


def deflated(s, n):
    """The chance that the true weekly Sharpe is above what the best of n useless tries would show. The spread of the useless ones is
    that of pure luck, 1 / sqrt(weeks): the one measured here is mostly the costs of the fast versions."""
    from statistics import NormalDist
    w = weekly(s).to_numpy()
    sr = w.mean() / w.std(ddof=1)
    z = (w - w.mean()) / w.std()
    skew, kurt = (z ** 3).mean(), (z ** 4).mean()
    top = (sr - expected_best(n, 1 / math.sqrt(len(w)))) * math.sqrt(len(w) - 1)
    return NormalDist().cdf(top / math.sqrt(max(1e-9, 1 - skew * sr + (kurt - 1) / 4 * sr ** 2)))


def overfit(table, blocks=12):
    """How often the best version of one half of the years is below the middle in the other half."""
    x = table.dropna().to_numpy()
    if len(x) < blocks * 8 or x.shape[1] < 4: return np.nan
    part = np.array_split(np.arange(len(x)), blocks)
    sums, squares, n = (np.array([f(x[p]) for p in part]) for f in (lambda y: y.sum(0), lambda y: (y ** 2).sum(0), len))
    bad = total = 0
    for half in itertools.combinations(range(blocks), blocks // 2):
        a = np.zeros(blocks, bool); a[list(half)] = True
        def sharpe(k):
            m = sums[k].sum(0) / n[k].sum()
            return m / np.sqrt(np.maximum(squares[k].sum(0) / n[k].sum() - m ** 2, 1e-18))
        best = sharpe(a).argmax(); other = sharpe(~a)
        bad += (other < other[best]).mean() < .5; total += 1
    return bad / total


def judge(group, idea, label, all_, sd, count):
    r = all_[group, idea, label]
    since = '2022-01-01' if idea == 'B13' else SINCE[group]
    s, twice, free = (joined(group, idea, r, c) for c in (1., 2., 0.))
    whole, late, late2, late0 = figures(s), figures(s, since), figures(twice, since), figures(free, since)
    y = years(s)
    rest = s[~pd.to_datetime(s.index.to_numpy() * DAY, unit='ms').year.isin(y.nlargest(3).index)]
    near = [x for g, i, x in all_ if g == group and i == idea]
    near = near_of(idea, label, near) if idea[0] == 'B' else []
    good = [figures(joined(group, idea, all_[group, idea, x]), since)['annual'] > .052 for x in near]
    if not near:                                                      # part A has no neighbours: its markets one by one
        each = [figures(series([q]), since)['annual'] > 0 for q in r]
        good = each
    linked = correlation(s)
    checks = [late['annual'] >= .08, whole['dd'] < .25, late2['annual'] > .052, not linked >= .3, sum(good) >= len(good) * 2 / 3, figures(rest)['annual'] > 0, whole['t'] >= 2]
    trades = sum(q.trades for q in r)
    return dict(group=group, idea=idea, label=label, start=str(pd.to_datetime(s.index[0] * DAY, unit='ms').date()), end=str(pd.to_datetime(s.index[-1] * DAY, unit='ms').date()),
                trades=trades, hours=float(np.nanmedian([q.hold for q in r])) if any(np.isfinite(q.hold) for q in r) else None, whole=whole, late=late, late2=late2, late0=late0, all0=figures(free), rest=figures(rest)['annual'],
                near=f'{sum(good)} of {len(good)}', linked=linked, checks=[bool(c) for c in checks], passed=int(sum(checks)), years={int(k): float(v) for k, v in y.items()},
                deflated_now=deflated(s, count), deflated_all=deflated(s, count + BEFORE))


if __name__ == '__main__':
    all_ = everything()
    all_ = {k: v for k, v in all_.items() if k[1] != 'hold'}
    net = {k: joined(k[0], k[1], v) for k, v in all_.items()}
    sharpe = {k: (lambda w: w.mean() / w.std(ddof=1))(weekly(s)) for k, s in net.items() if s.std() > 0}
    sd, count = float(np.std(list(sharpe.values()))), len(all_)
    print(count, 'versions; spread of their weekly Sharpe', round(sd, 4), '| positive after costs', sum(v > 0 for v in sharpe.values()))
    for g in NAMES:
        t = pd.concat({k: weekly(s) for k, s in net.items() if k[0] == g and k[1] != 'B13' and s.std() > 0}, axis=1)
        print(f'{NAMES[g]:14s} {t.shape[1]:3d} versions, overfitting probability {overfit(t):.0%}')
    rows = [judge(g, i, l, all_, sd, count) for g, i, l in all_ if is_main(i, l)]
    others = [judge(g, i, l, all_, sd, count) for g, i, l in all_ if not is_main(i, l)]
    json.dump(dict(mains=rows, others=others, count=count, sd=sd), open(R15 / 'judge.json', 'w'), default=float)
    p = lambda x: f'{x * 100:7.1f}' if x == x else '      -'
    print(f"\n{'':30s} trades  whole%    fall%      t | late%  twice%  free% | near    linked rest%  passed  deflated now/all")
    for r in sorted(rows, key=lambda r: (-r['passed'], -r['whole']['t'])):
        print(f"{r['idea']:4s}{NAMES[r['group']]:14s}{r['label']:9s} {r['trades']:7d} {p(r['whole']['annual'])} {p(r['whole']['dd'])} {r['whole']['t']:7.2f} |{p(r['late']['annual'])}{p(r['late2']['annual'])}{p(r['late0']['annual'])} | {r['near']:8s} {r['linked']:5.2f}{p(r['rest'])}   {r['passed']}  {''.join('y' if c else '-' for c in r['checks'])}  {r['deflated_now']:.2f} {r['deflated_all']:.2f}")
