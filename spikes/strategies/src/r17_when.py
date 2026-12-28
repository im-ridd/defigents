"""Research 17, block 1: how often a phase is seen, how long it lasts and how late it is recognised. python src/r17_when.py"""
import sys
from r17_lib import *

all_ = {l.name: l for l in lines()}
print('stretches of at least 10 days, median length, share of the changes undone within 10 days')
for group, names in (('USA', ['USA']), ('12 others', [n for n in all_ if n not in ('USA', 'BTC')]), ('BTC', ['BTC'])):
    for m, labels in MAPS.items():
        row = []
        for k, label in enumerate(labels):
            every = [j - i for n in names for i, j in spans(all_[n].phase[m], k, 1)]
            long = [x for x in every if x >= 10]
            row.append(f'{label}: {len(long)} times, {int(np.median(long)) if long else 0} d, short {1 - len(long) / max(len(every), 1):.0%}')
        print(f'{group:10s} {m:14s}', ' | '.join(row))
print('\nbig falls: how much of the way down was gone when F1 said fall')
for group, names, need in (('USA', ['USA'], .2), ('12 others', [n for n in all_ if n not in ('USA', 'BTC')], .2), ('BTC', ['BTC'], .5)):
    gone, bounce = [], []
    for n in names:
        l = all_[n]; c = np.cumprod(1 + l.r); fall = l.phase['F1 direction'] == 0; rise = l.phase['F1 direction'] == 2
        i = 0
        while i < len(c):
            back = np.flatnonzero(c[i + 1:] >= c[i])
            j = i + 1 + back[0] if len(back) else len(c)
            low = i + int(np.argmin(c[i:j]))
            if 1 - c[low] / c[i] >= need and i > 250:
                hit = np.flatnonzero(fall[i:low + 1])
                gone.append((c[i] - c[i + hit[0]]) / (c[i] - c[low]) if len(hit) else 1.)
                up = np.flatnonzero(rise[low:j])
                if len(up): bounce.append(c[low + up[0]] / c[low] - 1)
            i = j
    print(f'{group:10s} falls {len(gone)}, gone already: median {np.median(gone):.0%}, from {np.percentile(gone, 25):.0%} to {np.percentile(gone, 75):.0%}; rise from the low when F1 says rise: median {np.median(bounce):.0%}')
