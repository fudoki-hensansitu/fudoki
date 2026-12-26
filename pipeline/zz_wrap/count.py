from __future__ import annotations
from collections import Counter, defaultdict
import re
from zz_wrap.load import load

SUBJECT = ('款', '項', '目')


def where(t):
    return f"{t['j']} {t['y']} {t['k'][:4]} {t['d'][:3]} {t['t'][:28]} {t['conv'][8:]}"


DATA = KNOWN = None


def scan(at):
    t, known = DATA[at], KNOWN
    out = []
    add = lambda kind, key, value: out.append((kind, key, value))
    base = (t['j'], t['y'], t['k'], t['d'])
    rows = sorted(t['rows'])
    memo = {}

    def k(name):
        if name not in memo:
            memo[name] = known(name, t)
        return memo[name]
    heads, tails = {}, {}
    for i, m in enumerate(rows):
        page, y0, y1, x0, x1, code, name, axis, level, priced, parent = m
        if not name:
            continue
        km = k(name)
        if name not in heads:
            heads[name] = [(name[:c], name[c:]) for c in range(1, min(len(name) - 1, 16)) if k(name[c:]) > km]
            tails[name] = [(name[:-c], name[-c:]) for c in range(1, min(len(name) - 1, 16)) if k(name[:-c]) > km]
        for n in reversed(rows[max(0, i - 12):i]):
            a = n[6]
            if n[0] not in (page, page - 1) or not a:
                continue
            h = min(n[2] - n[1], y1 - y0) or 8
            if not ((n[0] == page and y0 - n[2] <= 2.2 * h and n[3] <= x0 + 60) or (n[0] == page - 1 and i < 8)):
                continue
            ka = k(a)
            for p, s in heads[name]:
                if k(a + p) > ka:
                    add('A 次の名前に付く', (*base, page, a, name), (where(t), page, f'{a} | {name} => {a+p} / {s}', level or axis, k(a + p), k(s)))
            for p, s in tails[a]:
                if k(s + name) > km:
                    add('B 前の名前に付く', (*base, page, a, name), (where(t), page, f'{a} | {name} => {p} / {s+name}', level or axis, k(s + name), k(p)))
            if not code and n[0] == page and not n[10] and k(a + name) > max(ka, km if not priced else 0):
                add('C 2行目が別の行', (*base, page, a, name), (where(t), page, f'{a}{"*" if n[9] else ""} | {name}{"*" if priced else ""}', level or axis, k(a + name), 0))
    for e in t['dropped']:
        text = re.sub(r'[0-9,.()△\-]', '', e['text'])
        if not re.search(r'[\u3040-\u30ff\u4e00-\u9fff]', text) or len(text) > 24 or e['kinds']:
            continue
        for n in rows:
            if n[0] == e['page'] and n[6] and -2 <= e['y'] - n[1] and e['y'] - n[2] <= 1.2 * min(n[2] - n[1], 14) and k(n[6] + text):
                add('D 末尾が落ちる(既知)', (*base, n[0], n[6], text), (where(t), n[0], f'{n[6]} + {text}', n[8] or n[7], k(n[6] + text), k(n[6])))
                break
        else:
            add('E 落ちた字(その他)', (*base, e['page'], text), (where(t), e['page'], text, '', 0, 0))
    return out


def main():
    data = load()
    seen = defaultdict(set)      # name -> {(j, y, k)}
    for t in data:
        for r in t['rows']:
            if r[6]:
                seen[r[6]].add((t['j'], t['y'], t['k']))
    places = {name: len({p[0] for p in ps}) for name, ps in seen.items()}

    def known(name, t):
        ps = seen.get(name)
        if not ps:
            return 0
        return len({p[0] for p in ps} - {t['j']}) + (1 if any(p[0] == t['j'] and p[1:] != (t['y'], t['k']) for p in ps) else 0)
    hits = defaultdict(dict)
    global DATA, KNOWN
    DATA, KNOWN = data, known
    import multiprocessing as mp
    with mp.get_context('fork').Pool(4) as pool:
        for part in pool.imap_unordered(scan, range(len(data)), chunksize=8):
            for kind, key, value in part:
                hits[kind].setdefault(key, value)
    print('\n== 件数（自治体）')
    for kind, found in sorted(hits.items()):
        by = Counter(k[0] for k in found)
        print(f'{kind}: {len(found)} 件 {len(by)} 自治体 ' + ' '.join(f'{j}:{c}' for j, c in by.most_common()))
    for kind, found in sorted(hits.items()):
        print(f'\n== {kind}')
        shown = Counter()
        cap = 14 if kind[0] in 'AB' else 8
        for k, v in sorted(found.items(), key=lambda kv: (kv[0][0], kv[0][1])):
            shown[k[0]] += 1
            if shown[k[0]] <= cap:
                print(f'{v[0]} p{v[1]} [{v[3]}] {v[2]} ({v[4]},{v[5]})')
    print('\n== 科目の名前で1つの自治体だけ・終わりが変')
    odd = {}
    for t in data:
        for r in t['rows']:
            if r[8] in SUBJECT and r[6] and places[r[6]] == 1 and not re.search(r'(費|金|債|子|等|料|税|付|出|入|\))$', r[6]):
                odd.setdefault((t['j'], r[6]), []).append((t['y'], t['k'][:4], t['d'][:3], r[0], r[8]))
    for (j, name), v in sorted(odd.items()):
        print(j, name, v[0], f'x{len(v)}')
    print('\n== 落ちた字の数（文字、例は40まで）')
    total = Counter()
    for t in data:
        total[t['j'], t['reading']] += t['totals'].get('dropped', 0)
    print(' '.join(f'{j}/{r}:{c}' for (j, r), c in total.most_common(120)))


if __name__ == '__main__':
    main()
