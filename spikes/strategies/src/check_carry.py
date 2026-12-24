"""Candidate A written again from its rules alone, to check carry.ts: `python -I src/check_carry.py output`."""
import json, os, sys, statistics as st
from datetime import datetime, timezone

DAY = 86_400_000
ROOT = sys.argv[1]
SKIP = set('USDCUSDT BUSDUSDT TUSDUSDT FDUSDUSDT USDPUSDT USDEUSDT EURUSDT PAXGUSDT XAUTUSDT XAUUSDT BTCDOMUSDT DEFIUSDT FOOTBALLUSDT BLUEBIRDUSDT ALLUSDT'.split())
END = int(datetime(2026, 12, 23, tzinfo=timezone.utc).timestamp() * 1000)
START = int(datetime(2020, 1, 1, tzinfo=timezone.utc).timestamp() * 1000)
REUSED = {'LITUSDT': int(datetime(2025, 12, 23, tzinfo=timezone.utc).timestamp() * 1000), 'PUMPUSDT': int(datetime(2025, 7, 10, tzinfo=timezone.utc).timestamp() * 1000)}
december = json.load(open(os.path.join(ROOT, 'funding-december.json')))
first_december = int(datetime(2026, 12, 1, tzinfo=timezone.utc).timestamp() * 1000)

coins = {}
for name in os.listdir(os.path.join(ROOT, 'daily')):
    symbol = name[:-5]
    if symbol in SKIP:
        continue
    rows = {r[0]: r for r in json.load(open(os.path.join(ROOT, 'daily', name)))}
    for t, rate in december.get(symbol, []):
        minute = round(t / 60000) * 60000
        if t < first_december + 60000:
            continue
        day = (minute - 1) // DAY * DAY
        if day in rows:
            rows[day][6] += rate
    if symbol in REUSED:
        cut = REUSED[symbol]
        young = {t: r for t, r in rows.items() if t >= cut}
        rows = {t: r for t, r in rows.items() if t < cut}
        if young:
            coins[symbol + '#2'] = young
    if rows:
        coins[symbol] = rows
first = {s: min(r) for s, r in coins.items()}

def volume(s, t):
    r = coins[s]
    return st.median([r[t - k * DAY][5] if t - k * DAY in r else 0 for k in range(1, 31)])

def vol(s, t):
    r = coins[s]
    x = [r[t - k * DAY][4] / r[t - (k + 1) * DAY][4] - 1 for k in range(1, 31) if t - k * DAY in r and t - (k + 1) * DAY in r]
    return st.stdev(x) if len(x) >= 24 else None

def weights(t):
    ok = [s for s, r in coins.items() if t - first[s] >= 60 * DAY and t in r and t - DAY in r and r[t][5] > 0 and r[t - DAY][5] > 0]
    ranked = sorted(((volume(s, t), s) for s in ok), reverse=True)
    top = [s for v, s in ranked[:32] if v >= 5e6]
    if len(top) < 15:
        return None
    scored = []
    for rank, s in enumerate(top):
        v = vol(s, t)
        if v:
            scored.append((sum(coins[s][t - k * DAY][6] for k in range(1, 8) if t - k * DAY in coins[s]), rank, s, v))
    scored.sort()
    n = int(len(scored) / 3)
    out = {}
    for side, group in ((1, scored[:n]), (-1, scored[-n:])):
        total = sum(1 / v for *_, v in group)
        for _, _, s, v in group:
            out[s] = side * 0.5 / v / total
    return out

held, value, years, worst, peak = {}, 1.0, {}, 0.0, 1.0
started = False
t = START + 60 * DAY
while t < END:
    before = value
    if datetime.fromtimestamp(t / 1000, timezone.utc).weekday() == 0:
        new = weights(t)
        if new is not None:
            started = True
            # `held` is dollars at yesterday's close: bring it to today's open first.
            for s in held:
                move = held[s] * (coins[s][t][1] / coins[s][t - DAY][4] - 1)
                held[s] += move
                value += move
            cost = 0.0
            for s in set(held) | set(new):
                rate = 6.5 if s in ('BTCUSDT', 'ETHUSDT') else 8.5
                cost += abs(new.get(s, 0) * value - held.get(s, 0)) * rate / 1e4
            held = {s: w * value for s, w in new.items()}
            value -= cost
            base = {s: coins[s][t][1] for s in held}
        else:
            base = {s: coins[s][t - DAY][4] for s in held}
    else:
        base = {s: coins[s][t - DAY][4] for s in held}
    for s in list(held):
        r = coins[s][t]
        opened = held[s] * r[1] / base[s]
        close = held[s] * r[4] / base[s]
        value += close - held[s] - opened * r[6]
        held[s] = close
        if t + DAY not in coins[s] or coins[s][t + DAY][5] <= 0:
            value -= abs(close) * (6.5 if s in ('BTCUSDT', 'ETHUSDT') else 8.5) / 1e4
            del held[s]
    if started:
        y = datetime.fromtimestamp(t / 1000, timezone.utc).year
        years[y] = years.get(y, 1.0) * value / before
        peak = max(peak, value)
        worst = max(worst, 1 - value / peak)
    t += DAY
print('  '.join(f'{y} {100 * (v - 1):+.1f}%' for y, v in years.items()), f'| whole {100 * (value - 1):+.1f}% deepest {-100 * worst:.1f}%')
