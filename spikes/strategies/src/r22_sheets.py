"""Research 22: sheets of anonymous charts to decide on, six a sheet. Prints no coin, date, kind of question or outcome. python src/r22_sheets.py"""
import base64, gzip, json, zlib
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[3]
OUT = Path(__file__).resolve().parent.parent / 'output' / 'r22'
PACKED = ROOT / 'tools' / 'eye-test' / 'data' / 'packed'
SHOWN, W, H = 110, 780, 500
FONT = ImageFont.load_default(13)
BIG = ImageFont.load_default(20)


def unpack(text):
    raw = base64.b64decode(text)
    return json.loads(gzip.decompress(raw) if raw[:2] == b'\x1f\x8b' else zlib.decompress(raw))


def questions():
    """The first hundred of each deck: (deck, number, coin, at, cost, bars)."""
    out = []
    for deck in ('bounces-1', 'breakouts-1'):
        for q in json.loads((PACKED / f'{deck}.json').read_text(encoding='utf-8'))['questions'][:100]:
            out.append((deck, q['number'], q['coin'], q['at'], q['marketCost'], unpack(q['bars'])))
    return out


def order(n, repeats=24):
    """A shuffled order in which some questions come back, at least sixty places later."""
    rng = np.random.default_rng(22)
    first = [int(i) for i in rng.permutation(n)]
    again = [int(i) for i in rng.permutation(first[:120])[:repeats]]
    out = first[:]
    for i in again: out.insert(int(rng.integers(first.index(i) + 60, len(out) + 1)), i)
    return out


def wilder(x, n=14):
    out = np.full(len(x), np.nan)
    if len(x) <= n: return out
    v = out[n] = np.mean(x[1:n + 1])
    for i in range(n + 1, len(x)): v += (x[i] - v) / n; out[i] = v
    return out


def rsi(c):
    d = np.diff(c, prepend=c[0])
    up, down = wilder(np.maximum(d, 0)), wilder(np.maximum(-d, 0))
    return 100 * up / np.maximum(up + down, 1e-12)


def atr(b):
    p = np.r_[b[0, 4], b[:-1, 4]]
    return wilder(np.maximum(b[:, 2], p) - np.minimum(b[:, 3], p))


def mean(c, n): return np.array([c[i - n + 1:i + 1].mean() if i >= n - 1 else np.nan for i in range(len(c))])


def panel(d, x0, y0, w, h, b, title, scale):
    """Candles with the two averages, then volume and RSI under them."""
    o, hi, lo, c = (b[:, k] * scale for k in (1, 2, 3, 4))
    m50, m200, r, v = mean(c, 50), mean(c, 200), rsi(c), b[:, 5]
    s = slice(-SHOWN, None)
    o, hi, lo, c, m50, m200, r, v = (x[s] for x in (o, hi, lo, c, m50, m200, r, v))
    top, low = hi.max(), lo.min()
    pad = (top - low) * .03; top += pad; low -= pad
    hp, hv = int(h * .68), int(h * .1)
    px = (w - 40) / SHOWN
    X = lambda i: x0 + 2 + (i + .5) * px
    Y = lambda p: y0 + 18 + (top - p) / (top - low) * (hp - 18)
    d.rectangle([x0, y0, x0 + w - 4, y0 + h - 4], outline='#bbb')
    for k in range(5):
        p = low + (top - low) * k / 4
        d.line([x0, Y(p), x0 + w - 40, Y(p)], fill='#eee'); d.text((x0 + w - 38, Y(p) - 7), f'{p:.4g}', fill='#666', font=FONT)
    for i in range(len(c)):
        col = '#0a8f5b' if c[i] >= o[i] else '#d02c3c'
        d.line([X(i), Y(hi[i]), X(i), Y(lo[i])], fill=col)
        a, z = sorted((Y(o[i]), Y(c[i])))
        d.rectangle([X(i) - px * .33, a, X(i) + px * .33, max(z, a + 1)], fill=col)
        vh = v[i] / v.max() * hv if v.max() else 0
        d.rectangle([X(i) - px * .33, y0 + hp + 4 + hv - vh, X(i) + px * .33, y0 + hp + 4 + hv], fill='#9ab')
    for m, col in ((m50, '#e08a00'), (m200, '#2457c5')):
        pts = [(X(i), min(max(Y(p), y0 + 2), y0 + hp)) for i, p in enumerate(m) if np.isfinite(p)]
        if len(pts) > 1: d.line(pts, fill=col, width=2)
    a, z = y0 + hp + hv + 10, y0 + h - 8
    R = lambda q: z - q / 100 * (z - a)
    for q in (30, 70): d.line([x0, R(q), x0 + w - 40, R(q)], fill='#ddd')
    pts = [(X(i), R(q)) for i, q in enumerate(r) if np.isfinite(q)]
    if len(pts) > 1: d.line(pts, fill='#7a3fb0', width=2)
    d.text((x0 + 4, y0 + 2), title, fill='#333', font=FONT)
    d.text((x0 + w - 38, z - 16), f'{r[-1]:.0f}', fill='#7a3fb0', font=FONT)


if __name__ == '__main__':
    qs = questions()
    seq = order(len(qs))
    (OUT / 'order.json').write_text(json.dumps(seq))
    for s in range(0, len(seq), 6):
        img = Image.new('RGB', (2 * W, 3 * H), 'white'); d = ImageDraw.Draw(img)
        for k, i in enumerate(seq[s:s + 6]):
            past = qs[i][5]['past']
            h1, h4 = np.array(past['1h'], float), np.array(past['4h'], float)
            scale = 100 / h1[-1, 4]
            x, y = (k % 2) * W, (k // 2) * H
            panel(d, x + 4, y + 26, W // 2 - 4, H - 32, h4, '4h', scale)
            panel(d, x + W // 2 + 2, y + 26, W // 2 - 4, H - 32, h1, f'1h   ATR {atr(h1)[-1] * scale:.2f}%', scale)
            d.text((x + 8, y + 2), f'#{s + k + 1}', fill='black', font=BIG)
        img.save(OUT / f'sheet-{s // 6 + 1:02d}.png')
    print(len(seq), 'charts,', (len(seq) + 5) // 6, 'sheets')
