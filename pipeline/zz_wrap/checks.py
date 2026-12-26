"""main の表で、検査の案が何を疑うかを数える"""
from __future__ import annotations
from collections import Counter, defaultdict
from statistics import median
import re
from zz_wrap.load import load
from zz_wrap.count import where

LEVELS = ('款', '項', '目')


def left_of_column(t):
    by = defaultdict(list)
    for r in t['rows']:
        if r[8] in LEVELS and r[5]:
            by[r[8], r[0]].append(r)
            by[r[8], 'odd' if r[0] % 2 else 'even'].append(r)
    seen = set()
    for (level, page), rows in by.items():
        if not isinstance(page, int):
            continue
        for r in rows:
            others = [o[3] for o in rows if o is not r]
            if len(others) < 2:
                others = [o[3] for o in by[level, 'odd' if page % 2 else 'even'] if o is not r]
            if len(others) < 3:
                continue
            h = 8
            if r[3] < median(others) - 1.5 * h and (r[0], r[1], r[6]) not in seen:
                seen.add((r[0], r[1], r[6]))
                yield r, median(others)


def tails(t):
    ends = defaultdict(float)
    for r in t['rows']:
        if r[9]:
            ends[r[7]] = max(ends[r[7]], r[4])
    for e in t['dropped']:
        text = e['text']
        if not re.search(r'[぀-ヿ一-鿿]', text) or e['kinds'] or re.match(r'[0-9・(（〇○●◎□■◇◆]', text):
            continue
        for r in t['rows']:
            h = 9
            if r[0] == e['page'] and r[9] and r[6] and 0 < e['y'] - r[2] <= 1.3 * h and r[4] >= ends[r[7]] - 1.2 * h:
                yield r, text
                break


def main():
    data = load()
    for title, check in (('左にはみ出す', left_of_column), ('右端の名前の下の落ちた字', tails)):
        found = {}
        for t in data:
            for r, other in check(t):
                found.setdefault((t['j'], t['y'], t['k'], t['d'], r[0], r[1]), (where(t), r, other))
        by = Counter(k[0] for k in found)
        print(f'\n== {title}: {len(found)} {len(by)} 自治体', by.most_common())
        shown = Counter()
        for k, (w, r, other) in sorted(found.items()):
            shown[k[0]] += 1
            if shown[k[0]] <= 12:
                print(w, f'p{r[0]} [{r[8] or r[7]}] x{r[3]}-{r[4]} {r[5]} {r[6]} | {other}')


if __name__ == '__main__':
    main()
