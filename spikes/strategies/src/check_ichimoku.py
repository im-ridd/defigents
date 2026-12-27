"""Ichimoku with the exit beyond the Kijun, written again from scratch: `python -I src/check_ichimoku.py output`."""
import json, sys, os, datetime as dt
import numpy as np
D = 86400000; T0 = int(dt.datetime(2020,1,1,tzinfo=dt.timezone.utc).timestamp()*1000); N = 2548
OUT = set('USDCUSDT BUSDUSDT TUSDUSDT FDUSDUSDT USDPUSDT USDEUSDT EURUSDT PAXGUSDT XAUTUSDT XAUUSDT BTCDOMUSDT DEFIUSDT FOOTBALLUSDT BLUEBIRDUSDT ALLUSDT LITUSDT PUMPUSDT'.split())
root = os.path.join(sys.argv[1], 'daily'); mk = {}
for f in sorted(os.listdir(root)):
    s = f[:-5]
    if s in OUT: continue
    r = [x for x in json.load(open(os.path.join(root, f))) if x[5] > 0 and 0 <= round((x[0]-T0)/D) < N]
    if len(r) < 110: continue
    a = np.array([[np.nan if v is None else v for v in x[:7]] for x in r], float)
    a[:, 0] = np.round((a[:, 0]-T0)/D); mk[s] = a
names = list(mk); vol = np.zeros((len(names), N+1))
for m, s in enumerate(names):
    full = np.zeros(N); d = mk[s][:, 0].astype(int); full[d] = mk[s][:, 5]
    for i in range(1, N+1):
        if d[0] < i <= d[-1]+1: vol[m, i] = np.median(full[max(0, i-30):i])
cut = np.sort(vol, axis=0)[-50]
def mid(h, l, n):
    out = np.full(len(h), np.nan); w = np.lib.stride_tricks.sliding_window_view
    out[n-1:] = (w(h, n).max(1)+w(l, n).min(1))/2; return out
trades = []
for m, s in enumerate(names):
    d, o, h, l, c, v, f = mk[s].T; f = np.nan_to_num(f); di = d.astype(int)
    t, k, b = mid(h, l, 9), mid(h, l, 26), mid(h, l, 52); a = (t+k)/2
    tr = np.maximum(h[1:], c[:-1])-np.minimum(l[1:], c[:-1]); atr = [h[0]-l[0]]
    for i, x in enumerate(tr, 1): atr.append(atr[-1]+(x-atr[-1])/min(14, i+1))
    def state(i):
        up = max(a[i-26], b[i-26]); lo = min(a[i-26], b[i-26])
        if c[i] > up and t[i] > k[i] and c[i] > h[i-26] and a[i] > b[i] and c[i] > k[i]: return 1
        if c[i] < lo and t[i] < k[i] and c[i] < l[i-26] and a[i] < b[i] and c[i] < k[i]: return -1
        return 0
    st = [0]*78+[state(i) for i in range(78, len(c))]; busy = -1
    for i in range(79, len(c)-1):
        if st[i] == 0 or st[i] == st[i-1] or i < busy or vol[m, di[i]] <= 0 or vol[m, di[i]] < cut[di[i]]: continue
        j = i+1; e = len(c)-1; px = c[-1]
        for q in range(j, len(c)-1):
            if (c[q]-k[q])*st[i] < 0: e = q+1; px = o[e]; break
        busy = e; trades.append((di[j], m, st[i], j, e, px, 3*atr[i]/o[j]))
side = [6.5e-4 if s in ('BTCUSDT', 'ETHUSDT') else 8.5e-4 for s in names]
by = {}
for x in trades: by.setdefault(x[0], []).append(x)
eq = 1.0; held = []; curve = []
for day in range((int(dt.datetime(2020,3,23,tzinfo=dt.timezone.utc).timestamp()*1000)-T0)//D, N):
    start = eq
    for x in sorted(by.get(day, []), key=lambda x: -vol[x[1], day]):
        if len(held) >= 10: break
        cash = start*min(.01/x[6], .2); entry = mk[names[x[1]]][x[3], 1]
        held.append([x, cash/entry, entry, x[3]]); eq -= cash*side[x[1]]
    keep = []
    for p in held:
        x, units, last, row = p; a = mk[names[x[1]]]
        if int(a[row, 0]) != day: keep.append(p); continue
        px = x[5] if row == x[4] else a[row, 4]; entry = a[x[3], 1]
        eq += x[2]*units*(px-last)-x[2]*units*entry*np.nan_to_num(a[row, 6])
        if row == x[4]: eq -= units*entry*side[x[1]]
        else: p[2] = px; p[3] += 1; keep.append(p)
    held = keep; curve.append(eq)
cv = np.array(curve); print('trades', len(trades), 'annual %.1f%%' % (100*(cv[-1]**(365/len(cv))-1)), 'deepest fall %.1f%%' % (100*(1-cv/np.maximum.accumulate(cv)).max()))
