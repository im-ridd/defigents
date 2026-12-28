"""Research 22: a tree of at most three questions that imitates the choices of r22_answers.txt. It never reads an outcome. python src/r22_rule.py"""
import json
import numpy as np
from r22_sheets import OUT, atr, mean, questions, rsi
from r22_score import answers

NAMES = ['rsi 1h', 'rsi 4h', 'gap from mean 50 4h', 'gap from mean 200 4h', 'slope of mean 50 4h', 'move of 4 hours', 'place in 72 hours', 'gap from mean 50 1h', 'volume of 3 hours']
SIGNED = [2, 3, 4, 5, 7]
LEAST = 10                                            # charts in a leaf


def measures(h1, h4):
    """What the two charts show, distances in ATR of 1 hour."""
    c, a, p = h1[:, 4], atr(h1)[-1], h1[-1, 4]
    m4 = mean(h4[-280:, 4], 50)
    top, low = h1[-73:-1, 2].max(), h1[-73:-1, 3].min()
    return [rsi(c)[-1], rsi(h4[:, 4])[-1], (p - m4[-1]) / a, (p - h4[-200:, 4].mean()) / a, (m4[-1] - m4[-13]) / a, (p - c[-5]) / a, (p - low) / (top - low), (p - c[-50:].mean()) / a, h1[-3:, 5].mean() / h1[-100:, 5].mean()]


def turned(X):
    """The same measures seen from the side of the last four hours: a fall looks like a rise."""
    X = np.array(X, float); s = np.where(X[:, 5] >= 0, 1, -1)
    X[:, SIGNED] *= s[:, None]
    for k, whole in ((0, 100), (1, 100), (6, 1)): X[:, k] = np.where(s > 0, X[:, k], whole - X[:, k])
    return X, s


def turned_answer(a, s): return 'P' if a == 'P' else ('with ' if (a[0] == 'L') == (s > 0) else 'against ') + a[1]


def gini(y):
    _, n = np.unique(y, return_counts=True)
    return len(y) - (n ** 2).sum() / len(y)


def cut(X, y):
    """The question that separates the answers best: (gain, measure, value)."""
    best = (0, 0, 0.)
    for k in range(X.shape[1]):
        v = np.sort(X[:, k])
        for t in np.unique((v[LEAST - 1:-LEAST] + v[LEAST:len(v) - LEAST + 1]) / 2):
            m = X[:, k] <= t
            if min(m.sum(), (~m).sum()) < LEAST: continue
            g = gini(y) - gini(y[m]) - gini(y[~m])
            if g > best[0] + 1e-9: best = (g, k, float(t))
    return best


def common(y):
    n, c = np.unique(y, return_counts=True)
    return str(n[c.argmax()])


def grow(X, y, asks=3):
    """Always the most useful question next, three in all."""
    tree = {'say': common(y)}; open_ = [(cut(X, y), tree, X, y)]
    for _ in range(asks):
        open_.sort(key=lambda o: -o[0][0])
        (g, k, t), node, x, z = open_.pop(0)
        if g <= 0: break
        m = x[:, k] <= t
        node.update(ask=k, at=t, low={'say': common(z[m])}, high={'say': common(z[~m])})
        for side, w in (('low', m), ('high', ~m)): open_.append((cut(x[w], z[w]), node[side], x[w], z[w]))
    return tree


def say(tree, X):
    if 'ask' not in tree: return np.full(len(X), tree['say'], object)
    m = X[:, tree['ask']] <= tree['at']
    out = np.empty(len(X), object); out[m] = say(tree['low'], X[m]); out[~m] = say(tree['high'], X[~m])
    return out


def tell(tree, X, y, pad=''):
    if 'ask' not in tree: return print(f"{pad}-> {tree['say']}   {len(y)} charts,", dict(zip(*[v.tolist() for v in np.unique(y, return_counts=True)])))
    m = X[:, tree['ask']] <= tree['at']
    for side, w, sign in (('low', m, '<='), ('high', ~m, '>')): print(f"{pad}{NAMES[tree['ask']]} {sign} {tree['at']:.2f}"); tell(tree[side], X[w], y[w], pad + '   ')


if __name__ == '__main__':
    first = {}
    for i, a in zip(json.loads((OUT / 'order.json').read_text()), answers()): first.setdefault(i, a)
    X = np.array([measures(np.array(q[5]['past']['1h'], float), np.array(q[5]['past']['4h'], float)) for q in questions()])
    y = np.array([first[i] for i in range(200)], object)
    T, s = turned(X); z = np.array([turned_answer(a, k) for a, k in zip(y, s)], object)
    fold = np.random.default_rng(22).permutation(200) % 10
    back = lambda w, s: np.array([a if a == 'P' else ('L' if (a[0] == 'w') == (k > 0) else 'S') + a[-1] for a, k in zip(w, s)], object)
    right = {}
    for name, A, b in (('as seen', X, y), ('turned', T, z)):
        guess = np.empty(200, object)
        for f in range(10): guess[fold == f] = say(grow(A[fold != f], b[fold != f]), A[fold == f])
        if name == 'turned': guess = back(guess, s)
        right[name] = (guess == y).mean()
        both = (guess != 'P') & (y != 'P')
        print(f'{name}: guesses {right[name]:.0%} of answers it has not seen; when both trade, same side {np.mean([g[0] == a[0] for g, a in zip(guess[both], y[both])]):.0%}')
    print('always the commonest answer:', f'{(y == common(y)).mean():.0%}')
    name = max(right, key=right.get); A, b = (X, y) if name == 'as seen' else (T, z)
    tree = grow(A, b); print('chosen:', name); tell(tree, A, b)
    (OUT / 'tree.json').write_text(json.dumps(dict(view=name, tree=tree)))
