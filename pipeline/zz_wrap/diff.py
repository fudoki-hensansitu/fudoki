from __future__ import annotations
import json, os, sys, time, re
from collections import Counter
from pathlib import Path
from ingestion.fiscal import tables
from ingestion.generic.layout import normalize
from ingestion.lib.node_tables import read_rows
from ingestion.paths import PIPELINE


def read(name):
    d = tables.SETS / name
    out = {}
    for table in json.loads((d / tables.INDEX).read_text()):
        if 'nodes' in table:
            nodes = read_rows(d / table['nodes']['object']['file'])
            amounts = read_rows(d / table['amounts']['object']['file'])
            money = {}
            for a in amounts:
                money.setdefault(a['node_key'], []).append((a['header_path'], a['amount_text']))
            out[table['table_id']] = (nodes, money, amounts)
    return out


SUSPECT = re.compile(r'を計上?[0-9]|(?:繰入|負担|手数|分担|及び|及|並びに|負|業務委|務委|に要す|に係|に係る|に関す|のた|交付|支援員報|謝|補助及)$')


def suspects(name):
    for t, (nodes, money, _) in sorted(read(name).items()):
        for n in nodes:
            if n['node_key'] in money and SUSPECT.search(normalize(n['name_text'] or '')) and n['axis_header'] != '注記':
                print(f"  SUSP {t} p{n['physical_page']} [{n['level_header'] or n['axis_header']}] {n.get('code_text') or ''}|{n['name_text'][-60:]}")
    from ingestion.lib.cut_name_checks import overrun_names
    d = tables.SETS / name
    for t, (nodes, _, amounts) in sorted(read(name).items()):
        side = d / f'{t}.text-conservation.json'
        cons = json.loads(side.read_text()) if side.exists() else {}
        if 'error' in cons:
            print(f'  ?? {t} 文字の検査の失敗 {cons["error"][:100]}')
        for e in overrun_names(nodes, amounts, cons.get('dropped_lines', [])):
            print(f'  ?R {t[:22]} p{e["page"]} {e["name"]} | {e["next"]}'[:170])


def compare(path, old, new):
    lines, counts = [], Counter()
    a, b = read(old), read(new)
    for t in sorted(set(a) | set(b)):
        if t not in a or t not in b:
            counts['table'] += 1
            continue
        (na, ma, aa), (nb, mb, ab) = a[t], b[t]
        total = lambda rows: Counter((r['header_path'], r['amount_text']) for r in rows)
        if total(aa) != total(ab):
            counts['money'] += 1
            lines.append(f'  !! {t} 金額 -{list((total(aa) - total(ab)).items())[:4]} +{list((total(ab) - total(aa)).items())[:4]}')
        key = lambda n: (n['physical_page'], n['axis_header'], n['node_key'])
        ka, kb = {key(n): n for n in na}, {key(n): n for n in nb}
        show = lambda n, m: normalize(n.get('code_text') or '') + ' ' + normalize(n.get('name_text') or '') + ('*' if n['node_key'] in m else '')
        for k in sorted(set(ka) | set(kb), key=str):
            x, y = ka.get(k), kb.get(k)
            if x is not None and y is not None:
                if show(x, ma) != show(y, mb):
                    counts['name'] += 1
                    lines.append(f'  {t[:22]} p{k[0]} [{x["level_header"] or k[1]}] {show(x, ma)} → {show(y, mb)}')
            elif k[1] != '注記':
                n, m = (x, ma) if y is None else (y, mb)
                counts['gone' if y is None else 'born'] += 1
                lines.append(f'  {t[:22]} p{k[0]} [{n["level_header"] or k[1]}] {"消" if y is None else "増"} {show(n, m)}')
    return counts, lines


def orphans(path):
    checks = PIPELINE / 'ingestion/lib/cut_name_checks.py'
    checks.write_text(checks.read_text() + """

def check_names(document, conversion, tables, dropped=()):
    with open('/tmp/orphans', 'a') as out:
        priced = {a['node_key'] for a in tables.amounts}
        placed = [n for n in tables.nodes if n.get('x0') is not None and n['node_key'] in priced and n['axis_header'] != '注記']
        for line in dropped:
            above = [n for n in placed if n['physical_page'] == line['page'] and abs(n['x0'] - line['x0']) < 25 and n['x1'] > line['x0'] and -4 < line['y0'] - n['y1'] < 1.5 * (line['y1'] - line['y0'])]
            if above:
                n = max(above, key=lambda n: n['y1'])
                print(conversion['id'], f"p{line['page']} [{n['level_header'] or n['axis_header']}] {n.get('code_text') or ''}|{n['name_text']} / {line['text']} dy{line['y0'] - n['y1']:.1f}", file=out)
    return []
""")
    tables.convert_one(PIPELINE / 'ingestion/fiscal/jurisdictions' / path, upload=False)
    print(f'>>> orphans {path}')
    print('\n'.join('  = ' + line for line in Path('/tmp/orphans').read_text().splitlines()))


def listed(path, page):
    checks = PIPELINE / 'ingestion/lib/cut_name_checks.py'
    if '=> []' not in (plain := checks.read_text()):
        checks.write_text(plain + '\n\ncheck_names = lambda *_: []  # => []\n')
    file = PIPELINE / 'ingestion/fiscal/jurisdictions' / path
    reason = tables.convert_one(file, upload=False)
    print(f'>>> listed {path} p{page} {str(reason)[:300]}')
    for name in tables.names([file]).values():
        for t, (nodes, money, _) in read(name).items():
            for n in sorted((n for n in nodes if n['physical_page'] == int(page) and n.get('x0')), key=lambda n: n['y0']):
                print(f'  = {t} y{n["y0"]:.0f}-{n["y1"]:.0f} x{n["x0"]:.0f} [{n["level_header"] or n["axis_header"]}] {n.get("code_text")}|{n.get("name_text")} {[v for _, v in money.get(n["node_key"], [])][:2]}')


def debug(path, pattern):

    checks = PIPELINE / 'ingestion/lib/cut_name_checks.py'
    checks.write_text(checks.read_text() + '\n\ncheck_names = lambda *_: []\n')
    from ingestion.generic import tree
    plain = tree.PricedRows.runs_over
    refs = []
    def traced(self, item, label, money, code, rest):
        got = plain(self, item, label, money, code, rest)
        shown = normalize(tree.text(label)) if label else ''
        name = item.name if item is not None else ''
        if (got if re.fullmatch('P[0-9]+', pattern) and label and label[0].page == int(pattern[1:]) else re.search(pattern, name) or re.search(pattern, shown)) and not money and item is not None and item.lines:
            last = item.lines[-1]
            refs.append(f'  # {got} {name[-20:]} | {shown} end={self.end:.1f} x1={max(g.x1 for g in last):.1f} x0={item.lines[0][0].x0:.1f} lx={label[0].x0:.1f} y={last[0].y1:.1f}/{label[0].y0:.1f} h={last[0].y1-last[0].y0:.1f} amounts={len(item.amounts)} kinds={item.kinds} decided={item.decided} code={item.code}/{code} opens={self.opens_name(label, rest)} below={tree.runs_on_below(item.name, shown)}')
        return got
    tree.PricedRows.runs_over = traced
    plain_items = tree.items
    plain_subject = tree.subject_items
    def shown_subject(group, *rest, **options):
        found = plain_subject(group, *rest, **options)
        for line in tree.lines([w for band in group.bands for w in band.words]):
            if re.search(pattern, normalize(tree.text(line))):
                near = [(round(b.x0), [round(r, 1) for r in b.rows if line[0].y0 - 30 < r < line[0].y1 + 30]) for b in group.bands if b.x0 <= line[-1].x1 and b.x1 >= line[0].x0]
                refs.append(f'  S p{line[0].page} 罫{near} {[(g.text, round(g.x0, 1), round(g.y0, 1), round(g.y1, 1)) for g in line]}')
        for i in found:
            if re.search(pattern, normalize(i.name)):
                refs.append(f'  T p{i.page} {i.role} {i.code} {i.name} {len(i.lines)}行')
        return found
    tree.subject_items = shown_subject
    def shown_items(group, header, *rest, **options):
        found = plain_items(group, header, *rest, **options)
        if True:
            for line in tree.lines([w for band in group.bands for w in band.words]):
                if re.search(pattern, normalize(tree.text(line))):
                    near = [round(r, 1) for b in group.bands if b.x0 <= line[0].x1 and b.x1 >= line[0].x0 for r in b.rows if line[0].y0 - 30 < r < line[0].y1 + 30]
                    refs.append(f'  L p{line[0].page} {header} 罫{near} {[(g.text, round(g.x0, 1), round(g.y0, 1), round(g.y1, 1)) for g in line]}')
            for i in found:
                if re.search(pattern, normalize(i.name)) or any(re.search(pattern, normalize(tree.text(l))) for l in i.lines):
                    refs.append(f'  I p{i.page} {i.role} {i.code} {i.name} {len(i.lines)}行 {len(i.amounts)}額')
        return found
    tree.items = shown_items
    plain_tails = tree.join_page_tails
    def shown_tails(all_items):
        last = {}
        for _, ordered, found in all_items:
            for axis in dict.fromkeys(g.axis for g in ordered):
                on = sorted((i for g in ordered if g.axis == axis for i in found[id(g)] if i.lines and i.lines[0]), key=lambda i: i.anchor)
                if on and re.fullmatch('J[0-9]+', pattern) and on[0].page == int(pattern[1:]):
                    a = last.get(axis)
                    refs.append(f'  J {axis} p{on[0].page} {[(i.name, i.role, i.code, len(i.amounts), round(i.anchor), i.level) for i in on[:4]]} 前 {a and (a.name, a.role, a.page, a.lines[0][0].x0)} 注{[normalize(tree.text(w)) for w in tree.lines([w for g in ordered if g.axis == axis for b in g.bands for w in b.words])][:3]} x{on[0].lines[0][0].x0:.1f}')
                if on:
                    last[axis] = on[-1]
        return plain_tails(all_items)
    tree.join_page_tails = shown_tails
    file = PIPELINE / 'ingestion/fiscal/jurisdictions' / path
    reason = tables.convert_one(file, upload=False) if hasattr(tables, 'convert_one') else tables.convert_group([file], False)
    print(f'>>> debug {path} {str(reason)[:300]}')
    print('\n'.join(dict.fromkeys(refs)))
    for name in tables.names([file]).values():
        try:
            for t, (nodes, money, _) in read(name).items():
                for n in nodes:
                    shown = normalize(n.get('code_text') or '') + ' ' + normalize(n.get('name_text') or '')
                    if re.search(pattern, shown):
                        print(f'  = {t} p{n["physical_page"]} [{n["level_header"] or n["axis_header"]}] {shown} {money.get(n["node_key"])}')
        except FileNotFoundError as error:
            print(error)


def show_page(path, page, pattern=None):
    if page == '~':
        return orphans(path)
    if page.startswith('='):
        return listed(path, page[1:])
    if page == '#':
        return debug(path, pattern)
    import subprocess
    from ingestion.fiscal.storage import original_files
    document = json.loads((PIPELINE / 'ingestion/fiscal/jurisdictions' / path).read_text())
    for conversion in document['conversions']:
        for ocr in conversion.get('ocr_inputs', []):
            if int(page) in ocr['request'].get('pages', []):
                from ingestion.fiscal.storage import read_ocr
                found = json.loads(read_ocr(ocr, remote=True))
                for one in found['pages']:
                    if one['page_number'] == int(page):
                        items = [o for r in one['regions'] for o in r['observations'] if o['bbox_pdf_pt'] and o['kind'] == 'region']
                        items.sort(key=lambda o: (round(o['bbox_pdf_pt'][1] / 4), o['bbox_pdf_pt'][0]))
                        at = [o['bbox_pdf_pt'][1] for o in items if not pattern or re.search(pattern.lstrip('@'), o['raw_text'].replace(' ', ''))]
                        print(f'>>> OCR {path} p{page}')
                        for o in items:
                            if any(abs(o['bbox_pdf_pt'][1] - y) < 45 for y in at):
                                print('  |', ' '.join(f'{v:.0f}' for v in o['bbox_pdf_pt']), o['raw_text'][:80])
    for sha, file in original_files(document, remote=True).items():
        if pattern and pattern.startswith('@'):
            box = subprocess.run(['pdftotext', '-bbox-layout', '-f', page, '-l', page, file, '-'], capture_output=True, text=True).stdout
            found = [(float(m[1]), float(m[0]), float(m[2]), float(m[3]), re.sub('<[^>]+>|\\s', '', m[4])) for m in re.findall(
                r'<line xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)</line>', box, re.S)]
            at = [r[0] for r in found if re.search(pattern[1:], r[4])]
            for r in sorted(found):
                if any(-25 < r[0] - y < 45 for y in at):
                    print(f'>>> {path} p{page} {sha[:6]}  | {r[1]:.1f}-{r[2]:.1f} y{r[0]:.1f}-{r[3]:.1f} {r[4][:60]}')
            continue
        text = subprocess.run(['pdftotext', '-layout', '-f', page, '-l', page, file, '-'], capture_output=True, text=True).stdout
        rows = [re.sub(' {3,}', '   ', r) for r in text.splitlines() if r.strip()]
        if pattern:
            at = [i for i, r in enumerate(rows) if re.search(pattern, r)]
            rows = [r for i, r in enumerate(rows) if any(abs(i - a) <= 5 for a in at)]
        if rows:
            print(f'>>> {path} p{page} {sha[:8]}')
            print('\n'.join('  | ' + r[:150] for r in rows[:60]))


def main():
    if os.environ.get('PAGES'):
        for line in Path('zz_wrap/pages').read_text().splitlines()[int(os.environ['INDEX'])::10]:
            show_page(*line.split())
        return
    index, count, cap = int(os.environ['INDEX']), int(os.environ['COUNT']), int(os.environ.get('CAP', '400'))
    old = json.loads(Path(os.environ['KEYS']).read_text())
    new = {p: n for p, n in tables.names([PIPELINE / p for p in old if (PIPELINE / p).exists()]).items() if n}
    only = Path('zz_wrap/only').read_text().split() if Path('zz_wrap/only').exists() else None
    chosen = [p for p in new if only is None or any(o in p for o in only)]
    groups = sorted(tables.groups([PIPELINE / p for p in chosen]), key=lambda g: -sum(p.stat().st_size for p in g))
    mine = [p for i, g in enumerate(groups) if i % count == index for p in g]
    started = time.time()
    names = {tables.relative(p): old[tables.relative(p)] for p in mine}
    have = tables.restore_all(names, remote=True)
    checks = PIPELINE / 'ingestion/lib/cut_name_checks.py'
    checks.write_text(checks.read_text() + '''

plain_check = check_names


def check_names(document, conversion, tables, dropped=()):
    priced = {a['node_key'] for a in tables.amounts}
    placed = [n for n in tables.nodes if n.get('x0') is not None and n['node_key'] in priced and n['axis_header'] != '注記']
    dropped = list(dropped)
    unpriced = [dict(n, page=n['physical_page'], text=n['name_text'] or '', kept=True) for n in tables.nodes if n.get('x0') is not None and n['node_key'] not in priced and not n.get('code_text') and n['axis_header'] != '注記']
    with open('/tmp/orphans', 'a') as out:
        for line in [*dropped, *unpriced]:
            shown, height = normalize(line['text']), line['y1'] - line['y0']
            above = [n for n in placed if n['physical_page'] == line['page'] and -3 <= line['x0'] - n['x0'] < 3 * height and n['x1'] > line['x0'] and -.3 * height <= line['y0'] - n['y1'] <= 1.2 * height]
            if above and line['x1'] <= max(above, key=lambda n: n['y1'])['x1'] + 2 * height:
                n = max(above, key=lambda n: n['y1'])
                name = normalize(n['name_text'] or '')
                if runs_on_below(name, shown) and shown not in name and not re.search(r'[0-9]{3}|計', shown):
                    target = document['target']
                    print(target['jurisdiction'], target['fiscal_year'], target['document_kind'][:4], document['direction'][:3], f"p{line['page']} [{n['level_header'] or n['axis_header']}] {n.get('code_text') or ''}|{name[-28:]} / {shown[:28]} dy{(line['y0'] - n['y1']) / height:.1f}{' node' if line.get('kept') else ''}", file=out)
    return plain_check(document, conversion, tables, dropped)
''')
    result = tables.convert_all(mine, upload=False)
    if Path('/tmp/orphans').exists():
        print('\n'.join('ORPH ' + line for line in sorted(set(Path('/tmp/orphans').read_text().splitlines()))))
    total = Counter()
    print('=== RESULT')
    for path in sorted(names):
        if path in result['failed']:
            print(f'FAILED {path}: {result["failed"][path][:1500]}')
            continue
        if names[path] not in have:
            print('NOOLD', path)
            continue
        counts, lines = compare(path, names[path], new[path])
        total.update(counts)
        if counts:
            print(f'## {path.split("jurisdictions/")[1]} {dict(counts)}')
            print('\n'.join(line[:160] for line in lines[:cap]))
        print(f'@@ {path.split("jurisdictions/")[1]}')
        suspects(new[path])
    print(f'=== TOTAL {dict(total)} converted {result["converted"]} failed {len(result["failed"])} {time.time() - started:.0f}s')


if __name__ == '__main__':
    main()
