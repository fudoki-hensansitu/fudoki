from __future__ import annotations

import hashlib
import json
from pathlib import Path
import re
import subprocess
import unicodedata
import xml.etree.ElementTree as ET

from ingestion.generic.reading import Reading
from ingestion.fiscal.manifest import sha_file
from ingestion.lib.node_tables import AMOUNT_COLUMNS, NODE_COLUMNS, write_coverage_words
from ingestion.lib.parquet import write_parquet
from shared.amount import number

AMOUNT = re.compile(r'[△▲]?(?:0|[1-9][0-9]{0,2}(?:,[0-9]{3})*)')
CODE = re.compile(r'^([0-9０-９]+)[．.]')
SUB = re.compile(r'^[(（]([0-9０-９]+)[)）]')
DASH = re.compile(r'[-－−‐]')
ROW_GAP = 3.0


def group_rows(body, gap):
    rows: list[list] = []
    for w in sorted(body, key=lambda w: w['up'][1]):
        if rows and w['up'][1] - rows[-1][0]['up'][1] <= gap:
            rows[-1].append(w)
        else:
            rows.append([w])
    return rows


class Reader(Reading):
    REQUIRED_RULES = []

    def __init__(self, profile, workflow):
        super().__init__(profile, workflow)
        self.profile = profile

    def upright(self, word, height):
        x0, y0, x1, y1 = word['box']
        if not self.profile.get('turned', True):
            return (x0, y0, x1, y1)
        return (height - y1, x0, height - y0, x1)

    def words(self, pdf, page, directory):
        xml = directory / f'p{page}.bbox.xml'
        subprocess.run(['pdftotext', '-f', str(page), '-l', str(page), '-bbox-layout', str(pdf), str(xml)], check=True)
        tree = ET.parse(xml)
        pages = tree.findall('.//{*}page')
        if len(pages) != 1:
            raise ValueError(f'Expected one page from the text layer: p{page}')
        height = float(pages[0].get('height'))
        found = []
        for w in pages[0].iter():
            if w.tag.rsplit('}', 1)[-1] != 'word' or not (w.text or '').strip():
                continue
            box = tuple(float(w.get(k)) for k in ('xMin', 'yMin', 'xMax', 'yMax'))
            found.append({'text': w.text, 'box': box})
        for w in found:
            w['up'] = self.upright(w, height)
            w['cx'] = (w['up'][0] + w['up'][2]) / 2
            w['cy'] = (w['up'][1] + w['up'][3]) / 2
        return found, height

    @staticmethod
    def read(words):
        lines: list[list] = []
        for w in sorted(words, key=lambda w: (w['up'][1], w['up'][0])):
            if lines and abs(lines[-1][0]['up'][1] - w['up'][1]) <= ROW_GAP:
                lines[-1].append(w)
            else:
                lines.append([w])
        return ''.join(w['text'] for line in lines for w in sorted(line, key=lambda w: w['up'][0]))

    @staticmethod
    def key(text):
        return re.sub(r'\s+', '', unicodedata.normalize('NFKC', text))

    def check_heading(self, words, x, y, expected, where):
        inside = [w for w in words if x[0] <= w['cx'] <= x[1] and y[0] <= w['cy'] <= y[1]]
        printed = self.read(inside)
        if self.key(printed) != self.key(expected):
            raise ValueError(f'Printed heading differs at {where}: {printed!r} ≠ {expected!r}')

    @staticmethod
    def box(words):
        return (min(w['box'][0] for w in words), min(w['box'][1] for w in words),
                max(w['box'][2] for w in words), max(w['box'][3] for w in words))

    def display_box(self, x, y, height):
        if not self.profile.get('turned', True):
            return [x[0], y[0], x[1], y[1]]
        return [y[0], height - x[1], y[1], height - x[0]]

    def convert(self, inputs, destination, options):
        if len(inputs) != 1:
            raise ValueError('A turned summary is read from one original')
        source = inputs[0]
        if source['format'] != 'pdf' or source['pdf_type'] != 'text' or source['direction'] not in ('expenditure', 'revenue'):
            raise ValueError('A turned summary reads a text PDF of expenditure or revenue')
        if sha_file(source['path']) != source['sha256']:
            raise ValueError('Original SHA differs')
        profile = self.profile
        printed_account = profile.get('account_printed', options['account'])
        scopes = [s for s in source['scope'] if s['account'] == options['account']]
        pages = [p for s in scopes for first, last in s['pages'] for p in range(first, last + 1)]
        if pages != [profile['page']]:
            raise ValueError(f'The selected scope must be the one page the profile measured: {pages}')
        page = profile['page']
        destination = Path(destination)
        observations = destination / f'{options["table_id"]}-observations'
        observations.mkdir(parents=True)
        words, height = self.words(source['path'], page, observations)
        for exclusion in profile.get('exclusions', []):
            words = [w for w in words
                     if not (exclusion['x'][0] <= w['cx'] <= exclusion['x'][1]
                             and exclusion['y'][0] <= w['cy'] <= exclusion['y'][1])]

        lines: list[list] = []
        for w in sorted(words, key=lambda w: (w['up'][1], w['up'][0])):
            if lines and abs(lines[-1][0]['up'][1] - w['up'][1]) <= ROW_GAP:
                lines[-1].append(w)
            else:
                lines.append([w])
        unit_lines = [line for line in lines if self.key(self.read(line)) == self.key(profile['unit']['printed'])]
        if len(unit_lines) != 1:
            raise ValueError(f'Printed unit not found once: {profile["unit"]["printed"]}')
        unit = profile['unit']['text']
        title_lines = [line for line in lines if self.key(self.read(line)) == self.key(profile['title'])]
        if len(title_lines) != 1:
            raise ValueError(f'Printed title not found once: {profile["title"]}')
        header_rows = profile['header_rows']
        header_y = (header_rows[0][0], header_rows[-1][1])
        label = profile['label_column']
        self.check_heading(words, label['x'], header_y, label['header'], 'the label column')
        account = profile.get('account_column')
        if account:
            self.check_heading(words, account['x'], header_y, account['header'], 'the account column')
        for column in profile['columns']:
            for level, segment in enumerate(column['header']):
                span = segment.get('x', column['x'])
                span_y = segment.get('y', header_rows[level])
                self.check_heading(words, span, span_y, segment['text'], f'{column["x"]} level {level}')

        body = [w for w in words if profile['body'][0] <= w['cy'] <= profile['body'][1]]
        rows = group_rows(body, profile.get('row_gap', ROW_GAP))
        total_row = [w for w in words if profile['total_row']['y'][0] <= w['cy'] <= profile['total_row']['y'][1]]

        def cells(row, where):
            taken, values = set(), {}
            for index, column in enumerate(profile['columns']):
                inside = [w for w in row if column['x'][0] <= w['cx'] <= column['x'][1]]
                taken.update(id(w) for w in inside)
                if column['kind'] == 'ratio':
                    continue
                inside = [w for w in inside if not DASH.fullmatch(w['text'])]
                if len(inside) == 2:
                    sign = next((w for w in inside if w['text'] in ('△', '▲')), None)
                    num = next((w for w in inside if w is not sign), None) if sign else None
                    if sign is not None and num is not None and AMOUNT.fullmatch(num['text']):
                        merged = dict(num)
                        merged['text'] = sign['text'] + num['text']
                        merged['box'] = (min(sign['box'][0], num['box'][0]), min(sign['box'][1], num['box'][1]),
                                         max(sign['box'][2], num['box'][2]), max(sign['box'][3], num['box'][3]))
                        inside = [merged]
                if len(inside) > 1:
                    raise ValueError(f'More than one print in an amount cell: {where} {[w["text"] for w in inside]}')
                if inside and not AMOUNT.fullmatch(inside[0]['text']):
                    raise ValueError(f'Not an amount in an amount cell: {where} {inside[0]["text"]!r}')
                if inside:
                    values[index] = inside[0]
            label_words = [w for w in row if label['x'][0] <= w['cx'] <= label['x'][1]]
            taken.update(id(w) for w in label_words)
            account_words = [w for w in row if account and account['x'][0] <= w['cx'] <= account['x'][1]]
            taken.update(id(w) for w in account_words)
            left = [w['text'] for w in row if id(w) not in taken]
            if left:
                raise ValueError(f'Prints outside the declared columns: {where} {left}')
            return label_words, values, account_words

        nodes, amounts, kan, kan_keys, label_ids = [], [], [], [], set()
        heading = lambda column: column.get('heading') or '／'.join(s['text'] for s in column['header'])
        for row in rows:
            label_words, values, account_words = cells(row, f'row at y\'={row[0]["up"][1]:.1f}')
            label_ids.update(id(w) for w in label_words)
            if account_words and self.key(self.read(account_words)) != self.key(printed_account):
                raise ValueError(f'The account differs: {self.read(account_words)!r}')
            printed = self.read(label_words)
            sub = SUB.match(self.key(printed))
            if sub and kan:
                name = self.key(printed)[sub.end():]
                if not name:
                    raise ValueError(f'A 項 row without its printed name: {printed!r}')
                x0, y0, x1, y1 = self.box(label_words)
                node_key = 'n-' + hashlib.sha256(f'{page}:{x0:.2f}:{y0:.2f}:{label["header"]}'.encode()).hexdigest()[:24]
                nodes.append({'node_key': node_key, 'parent_node_key': kan_keys[-1], 'axis_header': label['header'],
                              'depth': 2, 'level_header': '項', 'code_text': sub.group(1), 'name_text': name,
                              'physical_page': page, 'x0': x0, 'y0': y0, 'x1': x1, 'y1': y1})
                for index, word in values.items():
                    if profile['columns'][index]['kind'] != 'amount':
                        continue
                    bx0, by0, bx1, by1 = word['box']
                    amounts.append({'node_key': node_key, 'header_path': heading(profile['columns'][index]),
                                    'amount_text': word['text'], 'unit_text': unit, 'physical_page': page,
                                    'x0': bx0, 'y0': by0, 'x1': bx1, 'y1': by1})
                continue
            found = CODE.match(self.key(printed)) or DASH.match(self.key(printed))
            if profile.get('codes', True):
                if not found:
                    raise ValueError(f'A 款 row without its printed number: {printed!r}')
                number_printed = re.match(r'[0-9０-９]+|[-－−‐]', printed.strip())
                code = number_printed.group(0)
                name = self.key(printed)[found.end():]
            else:
                code = None
                name = self.key(printed)
            if not name:
                raise ValueError(f'A 款 row without its printed name: {printed!r}')
            x0, y0, x1, y1 = self.box(label_words)
            node_key = 'n-' + hashlib.sha256(f'{page}:{x0:.2f}:{y0:.2f}:{label["header"]}'.encode()).hexdigest()[:24]
            nodes.append({'node_key': node_key, 'parent_node_key': None, 'axis_header': label['header'], 'depth': 1,
                          'level_header': '款', 'code_text': code, 'name_text': name, 'physical_page': page,
                          'x0': x0, 'y0': y0, 'x1': x1, 'y1': y1})
            kan.append((name, values))
            kan_keys.append(node_key)
            for index, word in values.items():
                if profile['columns'][index]['kind'] != 'amount':
                    continue
                bx0, by0, bx1, by1 = word['box']
                amounts.append({'node_key': node_key, 'header_path': heading(profile['columns'][index]),
                                'amount_text': word['text'], 'unit_text': unit, 'physical_page': page,
                                'x0': bx0, 'y0': by0, 'x1': bx1, 'y1': by1})
        if not nodes:
            raise ValueError('No 款 row read')

        total_label, totals, total_account = cells(total_row, 'the 計 row')
        if total_account:
            raise ValueError(f'The 計 row prints an account: {self.read(total_account)!r}')
        if self.key(self.read(total_label)) != self.key(profile['total_row']['label']):
            raise ValueError(f'The 計 row label differs: {self.read(total_label)!r}')
        amount_columns = [i for i, c in enumerate(profile['columns']) if c['kind'] == 'amount']
        breakdowns = [i for i, c in enumerate(profile['columns']) if c['kind'] == 'breakdown']
        for index in [*amount_columns, *breakdowns]:
            if index not in totals:
                raise ValueError(f'The 計 row prints no amount in column {profile["columns"][index]["x"]}')
            summed = sum(number(values[index]['text']) for _, values in kan if index in values)
            if summed != number(totals[index]['text']):
                raise ValueError(f'款 sum {summed:,} ≠ printed 計 {totals[index]["text"]} in {heading(profile["columns"][index])}')
        paths = [heading(c) for c in profile['columns']]
        compared, skipped = 0, []
        for identity in profile['row_sums']:
            whole, parts = paths.index(identity['whole']), [paths.index(p) for p in identity['parts']]
            for name, values in [*kan, ('計', totals)]:
                if whole not in values or any(p not in values for p in parts):
                    if whole in values or any(p in values for p in parts):
                        skipped.append(f'{name}（{identity["whole"]}）')
                    continue
                if number(values[whole]['text']) != sum(number(values[p]['text']) for p in parts):
                    raise ValueError(f'{name}: {identity["whole"]} ≠ {" + ".join(identity["parts"])}')
                compared += 1

        nodes_path = destination / f'{options["table_id"]}-nodes.parquet'
        amounts_path = destination / f'{options["table_id"]}-amounts.parquet'
        write_parquet(nodes_path, nodes, columns=NODE_COLUMNS)
        write_parquet(amounts_path, amounts, columns=AMOUNT_COLUMNS)
        table_x = (min(c['x'][0] for c in profile['columns']), max(c['x'][1] for c in profile['columns']))
        ratio_names = sorted({c['header'][-1]['text'] for c in profile['columns'] if c['kind'] == 'ratio'})
        regions = [{'kind': '数量表', 'reason': f'比率の欄（{c["header"][-1]["text"]}）。金額の欄ではない。', 'page': page,
                    'bbox': self.display_box(c['x'], (profile['body'][0], profile['total_row']['y'][1]), height)}
                   for c in profile['columns'] if c['kind'] == 'ratio']
        regions += [{**c['exclusion'], 'page': page,
                     'bbox': self.display_box(c['x'], (profile['body'][0], profile['total_row']['y'][1]), height)}
                    for c in profile['columns'] if c['kind'] == 'breakdown']
        regions.append({'kind': '総括', 'reason': '計の行。款の和と照合した統制値で、款の和には入れない。', 'page': page,
                        'bbox': self.display_box(table_x, profile['total_row']['y'], height)})
        regions += [{'kind': '別の表', 'reason': '同じ頁の他の会計の表。取り込んでいない。', 'page': page,
                     'bbox': self.display_box(t['x'], t['y'], height)}
                    for t in profile.get('other_tables', [])]
        scope = []
        for w in words:
            glued = re.match(r'^([0-9０-９]+)(.+)$', w['text'])
            if glued and id(w) in label_ids:
                x0, y0, x1, y1 = w['box']
                share = len(glued.group(1)) / len(w['text'])
                if profile.get('turned', True):
                    cut = y1 - (y1 - y0) * share
                    scope.append((page, (x0, cut, x1, y1), glued.group(1)))
                    scope.append((page, (x0, y0, x1, cut), glued.group(2)))
                else:
                    cut = x0 + (x1 - x0) * share
                    scope.append((page, (x0, y0, cut, y1), glued.group(1)))
                    scope.append((page, (cut, y0, x1, y1), glued.group(2)))
            else:
                scope.append((page, w['box'], w['text']))
        write_coverage_words(destination / f'{options["table_id"]}.parquet', scope, excluded_regions=regions)
        moved = [(('／'.join(s['text'] for s in c['header'])), c['heading']) for c in profile['columns'] if c.get('heading')]
        notes = [
            (f'物理{page}頁の表（{profile["title"]}）は頁に90°回して組まれているので、語の位置を表の向きに回して行と欄を読んだ（読み方 turned_summary、位置は表示頁の座標のまま）。'
             if profile.get('turned', True) else
             f'物理{page}頁の表（{profile["title"]}）は頁ごと回してあり、文字層が表の向きのままなので、その座標で行と欄を読んだ（読み方 turned_summary の turned: false）。'),
            (f'款の行 {len(kan)} 行を、区分の欄の印字のとおり款として置いた。項・目は印字されていない。'
             if len(kan) == len(nodes) else
             f'款の行 {len(kan)} 行を款、その下に括弧の番号で印字した行 {len(nodes) - len(kan)} 行を項として置いた。目は印字されていない。'),
            f'金額の単位は印字の「{profile["unit"]["printed"]}」。金額の欄 {len(amount_columns) + len(breakdowns)} 欄すべてで款の和と印字の「{profile["total_row"]["label"]}」が一致。'
            f'行の内訳（総額＝左の内訳の和など）を {compared} 行で照合して一致'
            + (f'（空欄を含む {len(skipped)} 行は照合していない: {"・".join(skipped)}）' if skipped else '') + '。',
            ('比率の欄（' + '・'.join(ratio_names) + '）は金額ではないので取り込んでいない。空欄の欄は金額の行を作っていない。'
             if ratio_names else '空欄の欄は金額の行を作っていない。'),
        ]
        if not profile.get('codes', True):
            notes.append('款に番号は印字されていないので、番号は付けていない。')
        others = sorted({s['account'] for s in source['scope']
                         if s['account'] != options['account']
                         and any(first <= page <= last for first, last in s['pages'])})
        if others:
            notes.append(f'同じ頁の他の会計（{"・".join(others)}）の表は取り込んでいない。')
        if breakdowns:
            notes.append('内訳の欄 ' + '・'.join('／'.join(s['text'] for s in profile['columns'][i]['header']) for i in breakdowns)
                         + ' は、和と計を照合したうえで取り込んでいない（' + '・'.join(sorted({profile['columns'][i]['exclusion']['kind'] for i in breakdowns})) + '）。')
        if moved:
            notes.append('金額の見出しを辞書の見出しに寄せた: ' + '・'.join(f'{a}→{b}' for a, b in moved) + '。')
        (observations / 'notes.json').write_text(json.dumps(notes, ensure_ascii=False, indent=2) + '\n')
        return {options['table_id']: {'nodes': nodes_path, 'amounts': amounts_path, 'notes': notes}}
