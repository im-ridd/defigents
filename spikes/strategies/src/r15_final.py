"""Research 15, the final test: the data set aside, opened once. Rules in the document, "Aggiunta prima di aprire i dati da parte".
python src/r15_final.py coins|single <k> <of>|shares|trad <market>|ai-trad <market>|ai-spot <k> <of>|report [rehearsal]
With `rehearsal` the same program runs on coins and markets already seen, to find its errors before the opening."""
import json, pickle, sys, time
import numpy as np
import pandas as pd
from r15_lib import *
from r15_ai import Slim, TFS
from r15_old import OLD, breakout, ichimoku
from r15_panel import Panel, basket, dips, kijun, on_basket, own_strength, past_change, ranked, shares
from r15_rules import IDEAS, play, trend, calm
from r15_run import HERE

REHEARSAL = sys.argv[-1] == 'rehearsal'
PLACE = R15 / ('rehearsal' if REHEARSAL else 'final')
PLACE.mkdir(exist_ok=True)
save = lambda name, x: pickle.dump(x, open(PLACE / f'{name}.pkl', 'wb'))
ALL = TRAD + FAR
MONEY = 1e6


def names():
    if REHEARSAL: return sorted({s for v in universe().values() for s in v})
    return sorted(f.stem[5:] for f in (R15 / 'sealed').glob('spot-*.npy'))


def raw_of(name):
    if not REHEARSAL: x = np.load(R15 / 'sealed' / f'spot-{name}.npy')
    else:
        q = np.load(R15 / 'study' / f'{name}-15m.npy'); h = q[:, 0] // HOUR
        s = np.flatnonzero(np.r_[True, h[1:] != h[:-1]]); e = np.r_[s[1:], len(q)] - 1
        x = np.column_stack([h[s] * HOUR, q[s, 1], np.maximum.reduceat(q[:, 2], s), np.minimum.reduceat(q[:, 3], s), q[e, 4], np.add.reduceat(q[:, 5], s), np.add.reduceat(q[:, 6], s)])
    x = x[x[:, 5] > 0].copy()
    # a halt of 12 hours or more that reopens on another scale is a change of denomination, not a gain
    for i in np.flatnonzero(np.diff(x[:, 0]) > 12 * HOUR) + 1:
        k = x[i, 1] / x[i - 1, 4]
        if k > 2.5 or k < .4: x[:i, 1:5] *= k; print(f'{name}: scale changed by {k:.4g}')
    return x


def spot(name, floor=MONEY):
    """A coin, alive in the months after 30 days with a median of at least `floor` dollars traded a day."""
    raw = raw_of(name)
    m = Market(name, raw, HOUR, True, lambda b, gap: np.zeros(b.n)); m.cost = 15e-4
    d = m.daily
    money = pd.Series(d.v, index=d.day).reindex(range(int(d.day[0]), int(d.day[-1]) + 1)).fillna(0).rolling(30).median()
    m.live = []
    for start in pd.date_range('2020-02-01', '2026-12-01', freq='MS'):
        k = int(start.timestamp() // 86400)
        if money.get(k - 1, 0) >= floor: m.live.append((k * DAY, int((start + pd.offsets.MonthBegin(1)).timestamp() * 1000)))
    return m


def alive(m, day):
    ok = np.zeros(len(day), bool)
    for a, z in m.live: ok |= (day >= a // DAY) & (day < z // DAY)
    return ok


def keep(m, r):
    ok = alive(m, r.day)
    return Result(r.day[ok], r.gross[ok], r.cost[ok], r.fin[ok], r.trades, r.hold)


def longs(x): return np.maximum(x, 0)


def single(k, of):
    from r15_old import ichimoku_side
    from r15_rules import states
    from r15_trust import trades
    out, moves = {}, {}
    for n in names()[k::of]:
        m = spot(n, floor())
        if not m.live: continue
        got = {}
        b, s = trend(m, '1d'); got['B1', 'all'], got['B1', 'longs'] = follow(m, b, s), follow(m, b, longs(s))
        for tf in ('1h', '4h', '1w'): got[f'B1 {tf}', 'all'] = follow(m, *trend(m, tf))
        up, down, lu, ld = ichimoku_side(b.h, b.l, b.c); s = states(up, down, lu, ld)
        got['A4', 'all'], got['A4', 'longs'] = follow(m, b, s), follow(m, b, longs(s))
        got['A2', 'all'] = breakout(m)
        got['A2', 'longs'] = only_longs(m)
        got['hold', 'all'] = follow(m, *calm(m, '1d'))
        out[n] = {key: keep(m, r) for key, r in got.items()}
        rows = np.array(trades(m, False), float).reshape(-1, 13)
        ok = np.zeros(len(rows), bool)
        for a, z in m.live: ok |= (rows[:, 0] >= a) & (rows[:, 0] < z)
        moves[n] = rows[ok & np.isfinite(rows).all(1)]
    save(f'single-{k}', out); save(f'trades-{k}', moves)


def only_longs(m):
    import r15_old
    whole = r15_old.with_stops
    r15_old.with_stops = lambda *a, **o: whole(*a, **{**o, 'longs_only': True})
    try: return breakout(m)
    finally: r15_old.with_stops = whole


def panel():
    first, count = dayno('2020-01-01'), dayno('2026-12-23') - dayno('2020-01-01')
    who = names(); t = np.full((count, len(who), 5), np.nan)
    for i, n in enumerate(who):
        m = Market(n, raw_of(n), HOUR, True, lambda b, gap: np.zeros(b.n)); d = m.daily
        k = d.day - first; ok = (k >= 0) & (k < count)
        t[k[ok], i] = np.column_stack([d.o, d.h, d.l, d.c, d.v])[ok]
    o, h, l, c, v = (t[:, :, i] for i in range(5))
    return Panel(first + np.arange(count), who, o, h, l, c, v, np.zeros_like(c), np.full(len(who), 15e-4), True)


def floor():
    """One million dollars a day, or 250,000 if in over half of the weeks fewer than 15 coins reach it."""
    f = PLACE / 'floor.json'
    if f.exists(): return json.loads(f.read_text())['floor']
    p = panel(); n = ((p.money >= MONEY) & p.here).sum(1)[60::7]
    x = MONEY if np.mean(n < 15) <= .5 else 250_000.
    f.write_text(json.dumps(dict(floor=x, weeks_below=float(np.mean(n < 15)), typical=float(np.median(n)))))
    return x


def upper(p, score, **o):
    """The long half alone, with all the capital in it."""
    def f(q, s):
        from r15_panel import ranked as whole
        n = len(q.days); w = np.zeros(len(q.names)); gross, cost = np.zeros(n), np.zeros(n); trades = 0
        monday = np.r_[True, (q.days[1:] + 3) // 7 != (q.days[:-1] + 3) // 7]
        for d in range(1, n):
            if monday[d]:
                k = np.flatnonzero(q.here[d] & (q.age[d - 1] >= 60) & (q.money[d] >= o['money']) & np.isfinite(s[d]) & (q.vol[d] > 0))
                if len(k) >= 15:
                    k = k[np.argsort(-q.money[d, k], kind='stable')[:32]]; k = k[np.argsort(-s[d, k], kind='stable')][:len(k) // 3]
                    x = np.zeros(len(w)); x[k] = 1 / q.vol[d, k]; x /= x.sum()
                    cost[d] = (np.abs(x - w) * q.cost).sum(); trades += int((np.abs(x - w) > 1e-9).sum()); w = x
            move = np.nan_to_num(q.next[d] / q.o[d] - 1); gross[d] = (w * move).sum(); w = w * (1 + move) / (1 + gross[d] - cost[d])
            gone = (w != 0) & ~np.isfinite(q.o[min(d + 1, n - 1)]); cost[d] += (w[gone] * q.cost[gone]).sum(); w[gone] = 0
        return Result(q.days, gross, cost, np.zeros(n), trades)
    return f(p, score)


def coins_():
    p, f = panel(), floor()
    btc = major('BTC').daily
    m = pd.Series(np.log(btc.c), index=btc.day).diff().reindex(p.days).to_numpy()
    s, plain = own_strength(p, 21, m), past_change(p, 21)
    top = np.where(p.here & (p.age >= 60) & (p.money >= f), p.money, -1)
    limit = -np.sort(-top, axis=1)[:, min(31, top.shape[1] - 1)]
    live = (top > 0) & (top >= limit[:, None])
    r = np.where(live, p.next / p.o - 1, np.nan)
    enough = np.isfinite(r).sum(1) >= 15
    with np.errstate(all='ignore'): held = np.where(enough, np.nan_to_num(np.nanmean(r, axis=1)), 0)
    out = {('B10', 'all'): ranked(p, s, money=f), ('B10', 'longs'): upper(p, s, money=f), ('A5', 'all'): ranked(p, plain, money=f), ('A5', 'longs'): upper(p, plain, money=f),
           ('hold', 'all'): Result(p.days, held, np.zeros(len(held)), np.zeros(len(held)), 1)}
    q = p.here; p.here = q & (p.money >= f)
    out['A4 basket', 'all'] = kijun(p)
    import r15_panel
    whole = r15_panel.slots
    r15_panel.slots = lambda a, up, down, x, y, **o: whole(a, up, np.zeros_like(down), x, y, **o)
    out['A4 basket', 'longs'] = kijun(p); r15_panel.slots = whole; p.here = q
    for k in range(7):
        x = p.days.copy(); p.days = p.days - k; r = ranked(p, s, money=f); p.days = x; r.day = x; out['B10 days', k] = r
    save('panel', out)


def shares_():
    p = shares('study') if REHEARSAL else shares('sealed', 'final test')
    r = basket(p)
    save('shares', {('B14', 'all'): on_basket(p, 'B14', {}), ('A7', 'all'): dips(p), ('B12', 'all'): on_basket(p, 'B12', {}), ('A4 basket', 'all'): kijun(p), ('A5', 'all'): ranked(p, past_change(p, 21)),
                    ('hold', 'all'): Result(p.days, r, np.zeros(len(r)), np.zeros(len(r)), 1)})
    print(len(p.names), 'names, a day', int(p.here.sum(1).mean()), 'left out', p.unsound)


def far(name):
    """A traditional market set aside; for the three already studied only the years from 2024 count."""
    if REHEARSAL: return study('SPX' if name in SESSION else 'GOLD'), dayno('2018-01-01')
    m = sealed(name, 'final test')
    if name not in TRAD: return m, 0
    raw = np.vstack([study(name).raw, m.raw]); raw = raw[np.r_[True, np.diff(raw[:, 0]) > 0]]
    return Market(name, raw, TF['5m'], False), dayno('2024-01-01')


def trad(name):
    m, since = far(name)
    out = {(k, 'all'): f(m) for k, f in OLD.items()}
    for idea in ('B1', 'B2', 'B3', 'B11', 'B12', 'B14') + (('B4', 'B5', 'B6') if name in SESSION else ()):
        out[idea, 'all'] = play(m, idea, IDEAS[idea]['main'], {})
    for tf in IDEAS['B1']['tfs']: out[f'B1 {tf}', 'all'] = play(m, 'B1', tf, {})
    b = m.bars('1d'); out['hold', 'all'] = follow(m, b, np.ones(b.n), np.ones(b.n))
    for k, r in out.items():
        ok = r.day >= max(since, r.day[0] + 60); out[k] = Result(r.day[ok], r.gross[ok], r.cost[ok], r.fin[ok], r.trades if not since else np.nan, r.hold)
    save(f'trad-{name}', out)


def rules_():
    """The five best of each author on the study data."""
    claude = [x for i in range(1, 5) for x in json.load(open(R15 / 'ai' / f'round{i}-scored.json'))]
    five = lambda rows: [r for r, s in sorted(rows, key=lambda x: -x[1]['t'])[:5]]
    return {'claude': five(claude), 'random': five(json.load(open(R15 / 'ai-random.json'))), 'genetic': five(json.load(open(R15 / 'ai-genetic-real.json')))}


def ai(markets, tag):
    out = {}
    for name, m, since in markets:
        x = {tf: Slim(m, tf) for tf in TFS}
        for tf, q in x.items():
            if m.live is not None: q.k = q.k * alive(m, m.bars(tf).day)
        for who, rules in rules_().items():
            for i, rule in enumerate(rules):
                q = x[rule['tf']]; net, gross, n = q.run(rule)
                ok = alive(m, q.days) if m.live is not None else q.days >= max(since, q.days[0] + 60)
                out[who, i, name] = pd.Series(net[ok], index=q.days[ok]), pd.Series(gross[ok], index=q.days[ok]), n
    save(tag, out)


if __name__ == '__main__':
    t = time.time(); what, *rest = [a for a in sys.argv[1:] if a != 'rehearsal']
    if what == 'floor': print(floor(), (PLACE / 'floor.json').read_text())
    if what == 'coins': coins_()
    if what == 'single': single(int(rest[0]), int(rest[1]))
    if what == 'shares': shares_()
    if what == 'trad': [trad(n) for n in rest]
    if what == 'ai-trad': ai([(n, *far(n)) for n in rest], f'ai-trad-{rest[0]}')
    if what == 'ai-spot': ai([(n, m, 0) for n in names()[int(rest[0])::int(rest[1])] if (m := spot(n, floor())).live], f'ai-spot-{rest[0]}')
    print(what, *rest, round(time.time() - t), 's', flush=True)
