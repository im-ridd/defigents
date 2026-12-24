"""P written again from its rules, without looking at run-options.ts: `python -I src/check_ladder.py BTC`.

Funding is paid here at the real settlement (every eight hours) on the units held at that moment, there an hour at a time:
small differences are expected, large ones are not.
"""
import datetime
import json
import os
import sys

import numpy as np

coin = sys.argv[1]
here = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'output', 'majors')
bars = np.fromfile(os.path.join(here, f'{coin}-5m.f64')).reshape(-1, 6)
paid = {round(t / 3_600_000) * 3_600_000: r for t, r in json.load(open(os.path.join(here, f'{coin}-funding.json')))['funding']}
market = (8.5 if coin == 'SOL' else 6.5) / 1e4
limit = 1.5 / 1e4

steps = [0.02 * 1.3 ** n for n in range(8)]
depth = np.cumsum(steps)
sizes = [1.0] + [1.3 ** n for n in range(8)]
total = sum(sizes)

capital, value = 1000.0, {}
units = average = 0.0
orders, stop, stops, cycles = [], 0.0, 0, 0
for t, o, h, l, c, _ in bars.tolist():
    if t in paid and units:
        capital -= units * o * paid[t]
    if not units:
        part = capital / total
        units, average = part / o, o
        capital -= part * market
        orders = [(o * (1 - d), part * s) for d, s in zip(depth, sizes[1:])]
        stop = o * (1 - depth[-1]) * 0.9
        cycles += 1
    bought = False
    while orders and l < orders[0][0]:
        level, money = orders.pop(0)
        price, more = min(o, level), money / level
        capital -= more * price * limit
        average = (average * units + price * more) / (units + more)
        units += more
        bought = True
    if l <= stop:
        price = min(o, stop)
        capital += units * (price - average) - units * price * market
        units, stops = 0.0, stops + 1
    elif not bought and h > average * 1.02:
        price = max(o, average * 1.02)
        capital += units * (price - average) - units * price * limit
        units = 0.0
    year = datetime.datetime.fromtimestamp(t / 1000, datetime.timezone.utc).year
    value[year] = capital + units * (c - average)
before = 1000.0
for year, end in value.items():
    print(coin, year, f'{(end / before - 1) * 100:+.1f}%')
    before = end
print(coin, cycles, 'cycles', stops, 'stops')
