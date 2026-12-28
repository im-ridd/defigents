"""Research 23, steps 2 and 3: models trained on the past only, and the bot that follows them. Run with the python of output/r23/venv.
fit <1h|4h|24h> <all|book>  then  bot"""
import json, sys
import numpy as np
import pandas as pd
from r23_fetch import RAW, STEP

OUT = RAW.parent
MAJORS = ['BTC', 'ETH', 'SOL']
SPANS = {'1h': (1, 12), '4h': (2, 48), '24h': (3, 288)}       # column of y, candles
MARKET, LIMIT, PAST, WAIT = {'BTC': 6.5e-4, 'ETH': 6.5e-4}, 1.5e-4, 2e-4, 3
DAY = 86_400_000
SHORT = ('book', 'since23')                                  # with the book, and the same days without it
TREES = dict(objective='regression', learning_rate=.03, num_leaves=31, min_data_in_leaf=2000, feature_fraction=.5, bagging_fraction=.5, bagging_freq=1, lambda_l2=10., verbose=-1, seed=23, num_threads=9)
ROUNDS, PENALTY = 300, .01


def table(coins, kind):
    """All rows of the coins, sorted by coin; the book columns only in the version that has them."""
    parts = [np.load(OUT / 'table' / f'{c}.npz') for c in coins]
    names = parts[0]['names']
    skip = kind[3:].split('+') if kind.startswith('no-') else []           # 'no-others+perp': the same without those families
    use = np.array([(kind == 'book' or not str(n).startswith('book')) and str(n).split(':')[0] not in skip for n in names])
    pick = lambda d: d['X'][:, [list(d['names']).index(n) for n in names[use]]]
    return [str(n) for n in names[use]], np.concatenate([p['t'] for p in parts]), np.concatenate([np.full(len(p['t']), i) for i, p in enumerate(parts)]), np.concatenate([pick(p) for p in parts]), np.concatenate([p['y'] for p in parts]), np.concatenate([p['sd'] for p in parts])


def need_book(names, kind): assert kind != 'book' or any(n.startswith('book') for n in names), 'the tables were made without the book'


class Ridge:
    """Inputs cut at four times their size; a penalty of one hundredth of the rows."""
    def __init__(self, X, y):
        self.m, self.s = np.nanmean(X, 0), np.nanstd(X, 0) + 1e-9
        Z = self.clean(X)
        self.b = np.linalg.solve(Z.T @ Z / len(Z) + PENALTY * np.eye(Z.shape[1]), Z.T @ y / len(Z))
    def clean(self, X): return np.nan_to_num(np.clip((X - self.m) / self.s, -4, 4))
    def predict(self, X): return self.clean(X) @ self.b


def trees(X, y):
    import lightgbm as lgb
    return lgb.train(TREES, lgb.Dataset(X, y, free_raw_data=True), ROUNDS)


def quarters(first): return [(int(q.start_time.value // 1_000_000), int(q.end_time.value // 1_000_000) + 1) for q in pd.period_range(first, '2026Q4', freq='Q')]


def fit(span, kind, others=()):
    """Every quarter from the past only, two days apart. The same models also speak about coins they never saw."""
    k, n = SPANS[span]
    names, t, who, X, y, sd = table(MAJORS, kind)
    need_book(names, kind)
    z = np.clip(y[:, k] / (sd * np.sqrt(n)), -5, 5)
    ok = np.isfinite(z) & (t >= int(pd.Timestamp('2023-01-10' if kind in SHORT else '2021-01-01').value // 1_000_000))
    more = table(others, kind) if others else None
    out, far, weight = {m: np.full(len(t), np.nan, 'f4') for m in ('ridge', 'trees')}, {}, []
    if more: far = {m: np.full(len(more[1]), np.nan, 'f4') for m in out}
    for a, b in quarters('2024Q1' if kind in SHORT else '2022Q1'):
        learn, use = ok & (t < a - 2 * DAY), (t >= a) & (t < b)
        for name, make in (('ridge', Ridge), ('trees', trees)):
            model = make(X[learn], z[learn])
            out[name][use] = model.predict(X[use])
            if name == 'trees': (OUT / 'models').mkdir(exist_ok=True); model.save_model(OUT / 'models' / f'{span}-{kind}-{a}.txt')
            if more: s = (more[1] >= a) & (more[1] < b); far[name][s] = model.predict(more[3][s])
            if name == 'trees': weight.append(model.feature_importance('gain'))
    np.savez(OUT / f'said-{span}-{kind}.npz', t=t, who=who, sd=sd, **out)
    if more: np.savez(OUT / f'said-{span}-{kind}-others.npz', t=more[1], who=more[2], sd=more[5], **far)
    w = pd.Series(np.sum(weight, 0), names); w = (w / w.sum()).sort_values(ascending=False)
    live = np.isfinite(out['ridge']) & np.isfinite(z)
    print(span, kind, {m: round(float(np.corrcoef(v[live], z[live])[0, 1]), 4) for m, v in out.items()}, 'most used', [(n_, f'{v:.0%}') for n_, v in w.head(8).items()], flush=True)


def speak(span, kind, coins, tail='-others'):
    """The saved models on coins they never saw, one coin at a time to spare memory."""
    import lightgbm as lgb
    parts = []
    for i, c in enumerate(coins):
        _, t, _, X, _, sd = table([c], kind)
        said = np.full(len(t), np.nan, 'f4')
        for a, b in quarters('2024Q1' if kind in SHORT else '2022Q1'):
            m = (t >= a) & (t < b)
            if m.any(): said[m] = lgb.Booster(model_file=str(OUT / 'models' / f'{span}-{kind}-{a}.txt')).predict(X[m], num_threads=9)
        parts.append((t, np.full(len(t), i), sd, said)); print(c, len(t), flush=True)
    t, who, sd, said = (np.concatenate(x) for x in zip(*parts))
    np.savez(OUT / f'said-{span}-{kind}{tail}.npz', t=t, who=who, sd=sd, trees=said)


def bot(coin, t, said, sd, n, how, paid, market, times=1.):
    """One position at a time: entered when the expected move is over the cost of going in and out."""
    bars = np.load(OUT / 'table' / f'{coin}-bars.npy')
    row = np.load(OUT / 'table' / f'{coin}.npz')['row']
    o, h, l, c = bars.T
    hope = said * sd * np.sqrt(n)
    fees = 2 * (market if how == 'market' else LIMIT)
    rows, busy = [], -1
    for i in np.flatnonzero(np.abs(np.nan_to_num(hope)) > fees):
        r = row[i]
        if r < busy: continue
        s = 1 if hope[i] > 0 else -1
        if how == 'market': enter, price, fee = r + 1, o[r + 1], market
        else:
            w = slice(r + 1, r + 1 + WAIT)
            hit = l[w] < c[r] * (1 - PAST) if s > 0 else h[w] > c[r] * (1 + PAST)
            if not hit.any(): continue
            enter, price, fee = r + 1 + int(hit.argmax()), c[r], LIMIT
        z = r + n
        if how == 'market': leave, out, fee2 = z, c[z], market
        else:
            w = slice(z + 1, z + 1 + WAIT)
            hit = h[w] > c[z] * (1 + PAST) if s > 0 else l[w] < c[z] * (1 - PAST)
            leave, out, fee2 = (z + 1 + int(hit.argmax()), c[z], LIMIT) if hit.any() else (z + WAIT, c[z + WAIT], market)
        rows.append((t[i], coin, s, s * (out / price - 1), times * (fee + fee2), s * paid.get(int(t[i] // DAY), 0.) * (leave - enter) / 288, abs(hope[i]))); busy = leave + 1
    return pd.DataFrame(rows, columns=['t', 'coin', 'side', 'gross', 'cost', 'fin', 'hope'])


def weekly(v, t):
    w = (v - v.mean()).groupby((t // DAY + 3) // 7).sum()
    return v.mean() * len(v) / np.sqrt((w ** 2).sum())


def judge(name, x):
    if len(x) < 100: return print(f'{name:28}{len(x):6} trades, too few')
    v = x.gross - x.cost - x.fin
    year = pd.to_datetime(x.t, unit='ms').dt.year
    per, coins = v.groupby(year).mean() * 1e4, v.groupby(x.coin).mean() * 1e4
    last = v[year >= 2025].mean() * 1e4
    good = [weekly(v, x.t) >= 3, (per > 0).sum() >= len(per) - 1, (v - .5 * x.cost).mean() > 0, last > 0, (coins > 0).all()]
    print(f'{name:28}{len(x):6} trades won {(v > 0).mean():.0%} net {v.mean() * 1e4:+6.1f} bp (hoped {(x.hope).mean() * 1e4:.0f}, before costs {x.gross.mean() * 1e4:+.1f}) t {weekly(v, x.t):+.2f} | years {per.round(0).astype(int).tolist()} | coins {coins.round(1).to_dict()} | {sum(good)} of 5')


def paid(coin):
    from r15_lib import DAY as D, OUT as O
    rows = json.loads((O / 'daily' / f'{coin}USDT.json').read_text())
    return {int(r[0] // D): r[6] or 0. for r in rows}


if __name__ == '__main__':
    if sys.argv[1] == 'fit': fit(sys.argv[2], sys.argv[3], tuple(sys.argv[4].split(',')) if len(sys.argv) > 4 else ())
    if sys.argv[1] == 'speak': speak(sys.argv[2], sys.argv[3], sys.argv[4].split(','), *sys.argv[5:6])
    if sys.argv[1] == 'bot':
        coins, tail = (sys.argv[2].split(','), '-others') if len(sys.argv) > 2 else (MAJORS, '')
        cost = {c: paid(c) for c in coins}
        for kind in ('all', 'book'):
            for span, (k, n) in SPANS.items():
                f = OUT / f'said-{span}-{kind}{tail}.npz'
                if not f.exists(): continue
                d = np.load(f)
                for m in ('ridge', 'trees'):
                    for how in ('market', 'limit'):
                        x = pd.concat([bot(c, d['t'][d['who'] == i], d[m][d['who'] == i], d['sd'][d['who'] == i], n, how, cost[c], MARKET.get(c, 8.5e-4)) for i, c in enumerate(coins)], ignore_index=True)
                        judge(f'{kind} {span} {m} {how}', x)
                        x.to_pickle(OUT / f'trades-{kind}-{span}-{m}-{how}{tail}.pkl')
