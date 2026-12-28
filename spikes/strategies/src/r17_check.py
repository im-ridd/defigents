"""Research 17: the main result again from scratch, without r17_lib: BTC's own 5 minute candles, plain loops. python -I src/r17_check.py"""
import json, math, statistics
from array import array
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / 'output'
raw = array('d'); raw.frombytes((OUT / 'majors' / 'BTC-5m.f64').read_bytes())
close = {}
for i in range(0, len(raw), 6): close[int(raw[i] // 86_400_000)] = raw[i + 4]
day = sorted(close)
move = {b: math.log(close[b] / close[a]) for a, b in zip(day, day[1:])}
swing = {day[i]: statistics.stdev(move[d] for d in day[i - 29:i + 1]) for i in range(30, len(day))}
known = sorted(swing)
trades = [t for c in ('BTC', 'ETH', 'SOL') for t in json.loads((OUT / 'r17' / f'trades-breakout-{c}-1.json').read_text())['trades']]
for wait in (1, 2, 4, 8):                                       # days between the last close used and the day of the trade
    calm, wild = [], []
    for t in trades:
        d = int(t['open'] // 86_400_000) - wait
        past = [swing[x] for x in range(d - 1094, d + 1) if x in swing]
        if len(past) < 365 - 30: continue                       # the perp starts in 2020: the first year has no usual
        (calm if swing[d] <= statistics.median(past) else wild).append(t['net'] / 10)
    say = lambda x: f'{len(x)} trades, {statistics.mean(x):.3f}% each, t {statistics.mean(x) / statistics.stdev(x) * math.sqrt(len(x)):.2f}'
    print(f'{wait} days of delay: calm {say(calm)} | agitated {say(wild)}')
