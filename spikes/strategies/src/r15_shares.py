"""Research 15: splits the daily share prices (FINSABER, delisted names included) in the study half and the sealed half.
python src/r15_shares.py -> shares.npz in study and in sealed: days, names, and tables day x share of open, high, low, close, dollars."""
import csv, zlib
from array import array
import numpy as np
from r15_fetch import R15

names, days, cols = {}, {}, [array('d') for _ in range(5)]
who, when = array('i'), array('i')
with open(R15 / 'raw' / 'shares.csv', newline='') as f:
    rows = csv.reader(f)
    print(next(rows))
    for d, o, h, l, c, a, v, s in rows:
        try: o, h, l, c, a, v = map(float, (o, h, l, c, a, v or 0))
        except ValueError: continue
        if min(o, h, l, c, a) <= 0: continue
        k = a / c
        who.append(names.setdefault(s, len(names))); when.append(days.setdefault(d, len(days)))
        for col, x in zip(cols, (o * k, h * k, l * k, a, c * v)): col.append(x)
order = np.array(sorted(days))
rank = {d: i for i, d in enumerate(order)}
row = np.array([rank[d] for d in days])[np.frombuffer(when, 'i4')]
who = np.frombuffer(who, 'i4')
label = np.array(list(names))
half = np.array([zlib.crc32(n.encode()) % 2 for n in label])
print(len(row), 'rows', len(label), 'names', order[0], order[-1], len(order), 'days')
for side, folder in ((0, 'study'), (1, 'sealed')):
    keep = np.flatnonzero(half == side)
    at = np.full(len(label), -1); at[keep] = np.arange(len(keep))
    mine = at[who] >= 0
    out = {}
    for key, col in zip(('o', 'h', 'l', 'c', 'v'), cols):
        t = np.full((len(order), len(keep)), np.nan, 'f4')
        t[row[mine], at[who][mine]] = np.frombuffer(col, 'f8')[mine]
        out[key] = t
    np.savez_compressed(R15 / folder / 'shares.npz', days=order, names=label[keep], **out)
    there = np.isfinite(out['c'])
    ended = (len(order) - 1 - np.argmax(there[::-1], axis=0)) < len(order) - 5
    print(folder, len(keep), 'shares,', int(ended.sum()), 'gone before the end,', int(there[-1].sum()), 'on the last day,', int(there[0].sum()), 'on the first')
