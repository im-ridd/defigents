"""Research 25: the table. A figure is worth an alert if it earns after costs in both halves and beats the random moments; t by weeks. python src/r25_tell.py"""
import json
import numpy as np
import pandas as pd
from r25_figures import FIGURES, OUT, STOP

x = pd.concat([pd.read_pickle(p) for p in sorted(OUT.glob('*h-*.pkl')) for _ in [0]], keys=[p.stem for p in sorted(OUT.glob('*h-*.pkl'))]).reset_index(level=0, names='file')
x['span'] = x.file.str[:2]; x['r'] = (x.gross - x.cost) / (STOP * x.atr); x['g'] = x.gross / (STOP * x.atr)
ratio = pd.Series(json.loads((OUT.parent / 'r23' / 'ratio.json').read_text())); ratio.index = pd.to_datetime(ratio.index.astype(int), unit='D')
x['calm'] = ratio.reindex(x.t.dt.normalize()).to_numpy() <= 1
late = x.t >= '2024-01-01'; major = x.coin.isin(['BTC', 'ETH', 'SOL'])


def t_of(v, t):
    w = (v - v.mean()).groupby(t.dt.to_period('W')).sum()
    return v.mean() * len(v) / np.sqrt((w ** 2).sum())


for span in ('1h', '4h'):
    print(f'\n{span}: mean result in units of what is risked, after costs')
    for f in [*FIGURES, 'random']:
        m = (x.span == span) & (x.figure == f); y = x[m]
        if len(y) < 30: print(f'{f:20}{len(y)} too few'); continue
        part = lambda k: f'{y.r[k].mean():+.3f} ({int(k.sum())})'
        print(f'{f:20}{len(y):6} won {(y.r > 0).mean():.0%} net {y.r.mean():+.3f} gross {y.g.mean():+.3f} t {t_of(y.r, y.t):+.1f} | 20-23 {part(~late[m])} 24-26 {part(late[m])} | BTC ETH SOL {part(major[m])} | long {part(y.side == 1)} short {part(y.side == -1)} | calm {part(y.calm)} agitated {part(~y.calm)}')
