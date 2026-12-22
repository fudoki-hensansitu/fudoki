import json
import re
import subprocess
import xml.etree.ElementTree as ET
from collections import deque
from pathlib import Path
from ingestion.lib.conversion import ConversionContext, write_conversion
from ingestion.lib.node_tables import AMOUNT_POSITION_SUFFIXES, amount_position_fields, null_position_fields, write_coverage_words, coverage_regions
from ingestion.lib.parquet import ParquetColumn
from ingestion.generic.reading import Reading


UNADOPTED = {
    '本文': '事業の下に印字された説明の文章・注記。',
    '数量表': '事業の下に印字された件数・実績などの表。',
    '財源内訳': '事業の右の欄に印字された財源の内訳。',
    '総括': '款の集計に印字された執行率。',
}


def assign_slots(cells: list, slots: list) -> dict | None:
    taken = {}
    for cell in cells:
        slot = min(range(len(slots)), key=lambda n: abs(slots[n] - cell[0]))
        if slot in taken:
            return None
        taken[slot] = cell
    return taken


def label_edges(line: list, keys: list) -> list | None:
    words = sorted(line, key=lambda w: w['xMin'])
    if ''.join(w['text'] for w in words).replace(' ', '') != ''.join(keys):
        return None
    ends, edges, taken = [], [], 0
    for word in words:
        taken += len(word['text'].replace(' ', ''))
        ends.append((taken, word['xMax']))
    for index in range(len(keys)):
        total = sum(len(key) for key in keys[:index + 1])
        edges.append(next(x for count, x in ends if count >= total))
    return edges


class Reader(Reading):
    REQUIRED_RULES = ['kan_name_fragment', 'parse_jigyo_continuation', 'parse_jigyo_heading', 'parse_kan_heading_fragment', 'parse_kou_heading', 'parse_moku_amounts', 'parse_moku_heading', 'parse_moku_pending']

    def __init__(self, profile, workflow):
        super().__init__(profile, workflow)
        self.PAGE_WIDTH = profile['page_width']
        self.PAGE_HEIGHT = profile['page_height']
        self.FOOTER_TOP = profile['footer_top']
        self.RIGHT_X = profile['right_x']
        self.NAME_RIGHT = profile['name_right']
        self.NUM = re.compile(r'^[△\-]?[0-9]{1,3}(?:,[0-9]{3})*$|^[0-9]+$|^－$')
        self.PAREN = re.compile(r'^[（(][0-9,]+[)）]$')
        self.PREV = re.compile(r'^[<＜][0-9,]+[>＞]?$|^[>＞]$')
        self.PREV_TEXT = re.compile(r'^[<＜][0-9,]+[>＞]$')
        self.KOU_HEADING = re.compile(r'^([0-9]{1,2})項$')
        self.MARKER_ITEM = re.compile(r'^[（(]([0-9]{1,2})[)）]')
        self.MARKER_SUB = re.compile(r'^[ア-ン]$')
        self._MARKER_LEAD = re.compile(r'^[（(](?:[0-9]{1,2}|[ア-ン])[)）]')
        self.COUNT_WORD = re.compile(r'^[0-9,]+(?:\.[0-9]+)?[^\d,.]+$')
        self.UNIT_SUFFIX = re.compile(r'(円|件|人|回|日|部|％|%|千円|万円|名|台|か所|箇所|世帯|戸|枚|本|席|時間|年度|年)$')
        self.AMOUNT_BAND = tuple(profile['amount_band'])
        self.DEPTH_STEP = profile['depth_step']
        self.NEXT_LINE = profile['next_line']
        self.KAN_KEYS = profile['kan_keys']
        self.DEFAULT_FUNDS = profile['default_funds']
        self.DEPT_SUFFIX = re.compile(r'(課|部|室|局|館|所|係|会|場|園|校|庁|院|センター|棟|大学|組合|本部|事務所|ホール)$')
        self.FUND_LABEL = re.compile(r'(金|料|債|財源|収入|税|費|寄附|積立|充当|繰入|分担|負担|使用|手数|広告|利子|交付|補助|助成|還付|雑入)')
        self.FUND_DENY = re.compile(r'(額|計|状況|区分|件数|人数|割合|率|年度|収支|差額|対象)$')
        self.LEAF_DENY = re.compile(r'(計|合計|差額|人数|件数|年度|平均|率|構成比|割合|回数|面積|日数|対象者数|利用者数)$')
        self.AMOUNT_FULL = re.compile(r'^[△\-]?[0-9]{1,3}(?:,[0-9]{3})+$|^[0-9]{5,}$')
        self.FUNDING_ECHO = re.compile(
            r'^(国庫支出金|都支出金|都総合交付金|市債|一般財源|その他|繰越金|繰入金|寄附金|'
            r'負担金|補助金|助成金|交付金|使用料|手数料|収入|返還金|入|出|財源|財源内訳|内訳)$')
        self.HEADER_TOKEN = re.compile(
            r'^(区|分|計|数|量|金|額|費|財|源|内|訳|等|名|内訳|区分|金額|内容|施設名|対象|'
            r'事業名|単価|月額|件数|人数|回数|日数|期間|収支|実績|状況|年度|摘要|項目|名称|'
            r'単位|利用|開催日)$')
        self.NUMERIC_CELL = re.compile(
            r'^[△\-]?[0-9０-９,\.]+$|^[0-9０-９,\.]+[^\d,\s]+$|^[（(][0-9,\.]+[)）]$|'
            r'^[<＜][0-9,\.]+[>＞]$|^－$|^△$|\d[\d,\.]*$')
        self.TABLE_TITLE_TAIL = re.compile(
            r'(状況|実績|内訳|一覧|明細|収支|結果|構成|割合|目標|概要|単価|給付額|支給額)$'
            r'|（単位|（ 単 位')
        self.DETAIL_COLUMNS = profile['detail_columns']
        self.DETAIL_COLUMNS = self.with_amount_positions(
            self.DETAIL_COLUMNS, {'款_' + n for n in self.DEFAULT_FUNDS})
        self.FUNDING_COLUMNS = profile['funding_columns']
        self.ANNEX_COLUMNS = profile['annex_columns']
        self.GLUED_PAREN = re.compile(r'^([（(][0-9,]+[)）])([0-9,]+)$')
        self.RANGE_MARK = re.compile(r'^[〜～−–—]$')
        self.RANGE_MARK = re.compile(r'^[〜～−–—]$')
        self.KAN_TITLE_MARK = re.compile(r'事務報告書')
        self.KAN_NUMBER = re.compile(r'^[0-9]{1,2}$')


    def table_like(self, words):
        return (sum(1 for w in words if self.NUMERIC_CELL.match(w['text'])) >= 1
                or sum(1 for w in words if self.HEADER_TOKEN.match(w['text'])) >= 2)

    def table_start(self, words):
        if not words:
            return False
        if len(self.squashed(words)) <= 40 and self.TABLE_TITLE_TAIL.search(self.squashed(words)):
            return True
        return self.table_like(words)

    def is_detail_amount(self, column, kan_funds):
        return (column.endswith(('決算額', '予算現額', '前年度決算額', '金額'))
                or column in kan_funds)

    def with_amount_positions(self, columns, kan_funds):
        return list(columns) + [f'{c}_{s}' for c in columns
                                if self.is_detail_amount(c, kan_funds) for s in AMOUNT_POSITION_SUFFIXES]

    def detail_columns(self, funds):
        fund_cols = ['款_' + n for n in funds]
        if fund_cols == ['款_国庫支出金', '款_都支出金', '款_市債', '款_その他', '款_一般財源']:
            return [c for c in self.DETAIL_COLUMNS]
        out = []
        skip = {'款_国庫支出金', '款_都支出金', '款_市債', '款_その他', '款_一般財源'}
        inserted = inserted_pos = False
        for c in self.DETAIL_COLUMNS:
            if c in skip:
                if not inserted:
                    out.extend(fund_cols)
                    inserted = True
                continue
            if any(c == f'{s}_{suffix}' for s in skip for suffix in AMOUNT_POSITION_SUFFIXES):
                if not inserted_pos:
                    out.extend(f'款_{n}_{suffix}' for n in funds for suffix in AMOUNT_POSITION_SUFFIXES)
                    inserted_pos = True
                continue
            out.append(c)
        return out

    def boxes(self, words):
        return [[w['xMin'], w['yMin'], w['xMax'], w['yMax']] for w in words]

    def amount_cells(self, keys, texts, owners, page):
        record = {}
        for key in keys:
            value = texts.get(key)
            words = owners.get(key, [])
            record[key] = value
            if value is not None:
                if not words:
                    raise ValueError(f'Printed amount without word boxes: {key}')
                record.update(amount_position_fields(key, page, self.boxes(words)))
            else:
                record.update(null_position_fields(key))
        return record

    def node_x(self, words):
        words = list(words)
        return {'左端': min(w['xMin'] for w in words), '右端': max(w['xMax'] for w in words)}

    def squashed(self, words):
        return ''.join(w['text'] for w in words)

    def observe(self, pdf, first, last, path):
        subprocess.run(['pdftotext', '-f', str(first), '-l', str(last), '-bbox-layout',
                        str(pdf), str(path)], check=True)
        pages = []
        for number, page in enumerate(ET.parse(path).findall('.//{*}page'), first):
            if abs(float(page.get('width')) - self.PAGE_WIDTH) > .5 or abs(float(page.get('height')) - self.PAGE_HEIGHT) > .5:
                raise ValueError(f'Unmeasured page dimensions at {number}')
            words = [dict(text=w.text or '', **{k: float(v) for k, v in w.attrib.items()})
                     for w in page.findall('.//{*}word') if (w.text or '').strip()]
            pages.append((number, words))
        if len(pages) != last - first + 1:
            raise ValueError('Incomplete Poppler page range')
        return pages

    def with_image_readings(self, pages, readings):
        declared = {}
        for reading in readings:
            if not reading.get('reason') or not reading.get('words'):
                raise ValueError('image_readings need words and a reason')
            declared.setdefault(reading['page'], []).extend(
                dict(text=w['text'], **dict(zip(('xMin', 'yMin', 'xMax', 'yMax'), map(float, w['box']))))
                for w in reading['words'])
        if missing := set(declared) - {page for page, _ in pages}:
            raise ValueError(f'image_readings outside the pages read: {sorted(missing)}')
        return [(page, words + declared.get(page, [])) for page, words in pages]

    def unglue(self, words):
        out = []
        for w in words:
            m = self.GLUED_PAREN.match(w['text'])
            if not m:
                out.append(w)
                continue
            span = w['xMax'] - w['xMin']
            frac = len(m.group(1)) / len(w['text'])
            cut = w['xMin'] + span * frac
            out.append({**w, 'text': m.group(1), 'xMax': cut})
            out.append({**w, 'text': m.group(2), 'xMin': cut})
        return out

    def lines(self, words):
        result = []
        for word in self.unglue(sorted(words, key=lambda w: (w['yMin'], w['xMin']))):
            if not result or word['yMin'] - result[-1][0]['yMin'] > 5:
                result.append([])
            result[-1].append(word)
        return [sorted(row, key=lambda w: w['xMin']) for row in result]

    def titled(self, words):
        return (len(words) >= 3 and self.is_amount(words[0]['text']) and words[0]['xMin'] < 70
                and words[-1]['xMin'] - words[-2]['xMax'] > 6 and bool(self.DEPT_SUFFIX.search(words[-1]['text'])))

    def rejoined(self, lines):
        lines = list(lines)
        for index, line in enumerate(lines):
            if line[-1]['xMin'] >= self.RIGHT_X or not self.titled(line):
                continue
            moved = []
            for near in range(index + 1, min(index + 6, len(lines))):
                right = [w for w in lines[near] if w['xMin'] >= self.RIGHT_X - 6]
                if not right:
                    continue
                kind = self.PREV_TEXT if moved else self.PAREN
                if len(right) == len(lines[near]) or not kind.match(right[0]['text']):
                    break
                lines[near] = [w for w in lines[near] if w not in right]
                moved.append(right)
                if len(moved) == 2:
                    break
            if moved:
                lines[index] = line + moved[0]
                lines[index + 1:index + 1] = moved[1:]
        return lines

    def text_of(self, words):
        value = ''
        previous = None
        for word in words:
            if previous is not None and word['xMin'] - previous['xMax'] > 1:
                value += ' '
            value += word['text']
            previous = word
        return value or None

    def amount_right(self, words):
        edges = [w['xMax'] for w in words if self.AMOUNT_FULL.match(w['text'])
                 and self.AMOUNT_BAND[0] <= w['xMax'] <= self.AMOUNT_BAND[1] + 8]
        return max(edges) if edges else None

    def kan_name_side(self, item, page, y):
        if item is None or item[0] != page:
            return ''
        words = item[1]
        if abs(words[0]['yMin'] - y) > 20 or self.KAN_TITLE_MARK.search(self.squashed(words)):
            return ''
        left = [w for w in words if w['xMin'] < 115]
        if not left or any(w['xMax'] > 250 for w in left) or any(
                self.is_amount(w['text']) or self.KOU_HEADING.match(w['text']) or self.MARKER_ITEM.match(w['text'])
                or self.PAREN.match(w['text']) or self.PREV.match(w['text']) for w in left):
            return ''
        return ''.join(w['text'] for w in left)

    def position(self, page, words):
        return {'物理頁': page, '上端': min(w['yMin'] for w in words),
                '下端': max(w['yMax'] for w in words)}

    def printed(self, page, words, amount):
        cell = next((w for w in reversed(words) if w['text'] == amount), None) if amount is not None else None
        named = words[:words.index(cell)] if cell is not None and words[0] is not cell else words
        return {**self.position(page, words), **self.node_x(named), '_words': [(page, w) for w in words],
                '_amount': (page, [cell]) if cell is not None else None}

    def amount_box(self, column, item):
        if not item.get('_amount') or item.get('金額') is None:
            return null_position_fields(column)
        page, words = item['_amount']
        return amount_position_fields(column, page, self.boxes(words))

    def num_or_none(self, text):
        m = re.sub(r'[^0-9-]', '', text) if text else ''
        return int(m) if m and m != '-' else None

    def is_amount(self, token):
        return bool(self.NUM.match(token))

    def numeric(self, text):
        if text in (None, '－'):
            return None
        return int(re.sub(r'[^0-9-]', '', text))

    def without_counts(self, words, keep):
        if len(words) <= keep or not self.COUNT_WORD.match(words[-1]['text']):
            return words, []
        cut = next(n for n in range(int(keep), len(words)) if self.COUNT_WORD.match(words[n]['text']))
        return words[:cut], words[cut:]

    def segments(self, words):
        count = 1
        for a, b in zip(words, words[1:]):
            if b['xMin'] - a['xMax'] > 6:
                count += 1
        return count

    def kan_values(self, words):
        cells = [w['text'] for w in words]
        if len(cells) != 7:
            raise ValueError(f'款集計/歳出合計の金額行が7セルでない: {cells}')
        return dict(zip(self.KAN_KEYS, cells))

    class Builder:
        def __init__(self, reader):
            self.reader = reader
            self.detail = []
            self.funding = []
            self.annex = []
            self.obs_kan, self.obs_kou, self.obs_moku, self.obs_jigyo, self.obs_total = [], [], [], [], []
            self.subject_rows = []
            self.kan_amount_cells = []
            self.kan_label_edges: list | None = None
            self.kan: dict | None = None
            self.kou: dict | None = None
            self.moku = None
            self.jigyo: dict | None = None
            self.item = None
            self.pending_sub = None
            self.last_sub = None
            self.pending_funding = None
            self.pending_moku = None
            self.pending_kan = None
            self.kan_rejected = set()
            self.after_total = False
            self.detail_cols: list | None = None
            self.in_table = False
            self.in_named_table = False
            self.declared_stats = False
            self.pending_leaf = None
            self.right_extra = []

        def capture_subject(self):
            row = {k: None for k in self.detail_cols if k.startswith(('款_', '項_', '目_'))}
            for level, subject in (('款', self.kan), ('項', self.kou), ('目', self.moku)):
                if subject:
                    row.update({level + '_' + k.lstrip('_'): v for k, v in subject.items()
                                if not k.startswith('_')})
            self.subject_rows.append(row)

        def path_cols(self, allowed=None):
            out = {}
            if self.kan:
                out['款_番号'] = self.kan['番号']
            kodirect = self.jigyo is not None and self.jigyo.get('_kodirect')
            if self.kou and not kodirect:
                out['項_番号'] = self.kou['番号']
            if self.moku:
                out['目_番号'] = self.moku['番号']
            if self.jigyo:
                out['事業_番号'] = self.jigyo['番号']
                out['事業_物理頁'] = self.jigyo['物理頁']
                out['事業_上端'] = self.jigyo['上端']
            return out

        def emit_leaf(self, sub=None, under=None):
            parent = {'node': under, 'row': None, 'children': True} if under is not None else None
            if sub is not None and under is None:
                last = self.last_sub
                if (last is not None and not sub.get('_marker') and sub.get('_right') is not None
                        and last['node'].get('_right') is not None
                        and sub['_right'] <= last['node']['_right'] - self.reader.DEPTH_STEP):
                    parent = last
                else:
                    self.last_sub = None
            if parent is not None and not parent['children']:
                self.detail.remove(parent['row'])
                parent['children'] = True
            row = {k: None for k in (self.detail_cols or self.reader.DETAIL_COLUMNS)}
            if self.kan:
                row.update({'款_' + k: v for k, v in self.kan.items()})
            kodirect = self.jigyo is not None and self.jigyo.get('_kodirect')
            if self.kou and not kodirect:
                row.update({'項_' + k.lstrip('_'): v for k, v in self.kou.items()
                            if not k.startswith('_')})
            if self.moku:
                row.update({'目_' + k: v for k, v in self.moku.items()})
            if self.jigyo:
                row.update({'事業_' + k: v for k, v in self.jigyo.items() if not k.startswith('_')})
            if self.item:
                row.update({'内訳_' + k: v for k, v in self.item.items() if not k.startswith('_')})
            owner = parent['node'] if parent is not None else sub
            if self.item:
                row.update(self.reader.amount_box('内訳_金額', self.item))
            if owner:
                row.update({'細目_番号': owner.get('番号'), '細目_名称': owner.get('名称'), '細目_金額': owner.get('金額'),
                            **{'細目_' + k: owner[k] for k in ('物理頁', '上端', '下端', '左端', '右端')},
                            **self.reader.amount_box('細目_金額', owner)})
            if parent is not None:
                row.update({'細々目_名称': sub.get('名称'), '細々目_金額': sub.get('金額'),
                            **{'細々目_' + k: sub[k] for k in ('物理頁', '上端', '下端', '左端', '右端')},
                            **self.reader.amount_box('細々目_金額', sub)})
            row['_words'] = [w for part in (self.jigyo, self.item, owner, sub) if part for w in part.get('_words', ())]
            if self.jigyo:
                self.jigyo['_leaf'] = True
            if self.item:
                self.item['_leaf'] = True
                if sub is not None:
                    self.item.setdefault('_leaves', []).append((row, sub))
            self.detail.append(row)
            if sub is not None and parent is None:
                self.last_sub = {'node': sub, 'row': row, 'children': False, 'item': self.item}

        def flush_sub(self):
            if self.pending_sub:
                sub = self.pending_sub
                self.pending_sub = None
                children = sub.pop('_children', [])
                if len(children) == 1:
                    child = children[0]
                    if child.get('数量') is None:
                        sub['名称'] = (sub['名称'] or '') + '\n' + (child['名称'] or '')
                        sub['右端'] = max(sub['右端'], child['右端'])
                    else:
                        sub['数量'] = ' '.join(t for t in [child['名称'], child['数量']] if t)
                    sub.update({'金額': child['金額'], '_right': child.get('_right'),
                                '_amount': child['_amount'], '_words': sub['_words'] + child['_words'],
                                '下端': max(sub['下端'], child['下端'])})
                name = sub['名称'] or ''
                if (re.search(r'(^|\s)[\d,]+(\s|$)', name)
                        or self.reader.FUNDING_ECHO.match(name.replace(' ', ''))):
                    self.emit_annex(sub['物理頁'], sub['words'])
                elif len(children) > 1:
                    for child in children:
                        self.emit_leaf(child, under=sub)
                    self.last_sub = None
                elif sub['金額'] is not None:
                    self.emit_leaf(sub)

        def absorb_into_sub(self, leaf, left):
            sub = self.pending_sub
            if sub is None or sub['金額'] is not None or leaf.get('金額') is None:
                return False
            follows = (not sub.get('_children') and leaf['物理頁'] == sub['物理頁']
                       and leaf['上端'] - sub['上端'] <= self.reader.NEXT_LINE)
            if left <= sub['words'][0]['xMin'] + 5 and not follows:
                return False
            sub.setdefault('_children', []).append(leaf)
            return True

        def close_item(self):
            self.flush_sub()
            if self.item:
                self.join_next_line()
            if self.item and not self.item.get('_leaf'):
                if self.item['金額'] is None and self.jigyo is not None:
                    self.item = None
                else:
                    self.emit_leaf()
            self.item = None
            self.last_sub = None

        def join_next_line(self):
            leaves = self.item.pop('_leaves', [])
            if self.item['金額'] is not None or self.item.get('_heading') or len(leaves) != 1:
                return
            row, sub = leaves[0]
            if (sub.get('_marker') or sub['物理頁'] != self.item['物理頁']
                    or sub['上端'] - self.item['上端'] > self.reader.NEXT_LINE):
                return
            self.detail.remove(row)
            if sub.get('数量') is None:
                self.item['名称'] = (self.item['名称'] or '') + '\n' + (sub['名称'] or '')
                self.item['右端'] = max(self.item['右端'], sub['右端'])
            self.item.update({'金額': sub['金額'], '_amount': sub['_amount'], '_words': self.item['_words'] + sub['_words'],
                              '下端': sub['下端'], '_leaf': False})

        def close_jigyo(self):
            self.close_item()
            if self.pending_leaf:
                self.emit_annex(self.pending_leaf['物理頁'], self.pending_leaf['words'])
                self.pending_leaf = None
            self.flush_funding()
            self.in_table = False
            self.in_named_table = False
            if self.jigyo and not self.jigyo.get('_leaf'):
                self.emit_leaf()
            self.jigyo = None

        def flush_funding(self):
            if self.pending_funding:
                self.emit_annex(self.pending_funding['page'], self.pending_funding['words'])
                self.pending_funding = None

        def emit_annex(self, page, words):
            if not words:
                return
            row = {k: None for k in self.reader.ANNEX_COLUMNS}
            row.update(self.path_cols())
            row.update({'本文': self.reader.text_of(words), '物理頁': page,
                        '上端': min(w['yMin'] for w in words),
                        '下端': max(w['yMax'] for w in words),
                        '左端': min(w['xMin'] for w in words),
                        '右端': max(w['xMax'] for w in words)})
            self.annex.append(row)

        def emit_funding(self, page, label_words, amount_word):
            row = {k: None for k in self.reader.FUNDING_COLUMNS}
            row.update(self.path_cols())
            row.update({'財源_名称': self.reader.text_of(label_words), '財源_金額': amount_word['text'],
                        '財源_物理頁': page,
                        '財源_上端': min(w['yMin'] for w in label_words),
                        '財源_下端': max(max(w['yMax'] for w in label_words), amount_word['yMax'])})
            self.funding.append(row)

        def table_viable(self, words):
            first = words[0]['text']
            if self.reader._MARKER_LEAD.match(first):
                return True
            if (len(words) == 1 and self.reader.AMOUNT_FULL.match(first)
                    and (self.pending_leaf is not None or self.pending_sub is not None
                         or (self.item is not None and self.item.get('金額') is None))):
                return True
            return False

        def split_trailing(self, body):
            rest = list(body)
            if len(rest) == 1 and self.reader.PREV_TEXT.match(rest[-1]['text']):
                return [], None, rest[0], []
            if (len(rest) >= 2
                    and (self.reader.PREV_TEXT.match(rest[-1]['text'])
                         or (len(rest[-1]['text']) >= 2 and self.reader.FUND_LABEL.search(rest[-1]['text'])
                             and not self.reader.FUND_DENY.search(rest[-1]['text'])))
                    and self.reader.AMOUNT_FULL.match(rest[-2]['text'])
                    and self.reader.AMOUNT_BAND[0] <= rest[-2]['xMax'] <= self.reader.AMOUNT_BAND[1] + 8):
                tail = rest.pop()
                prev = tail if self.reader.PREV_TEXT.match(tail['text']) else None
                funds = [] if prev is not None else [tail]
                return rest[:-1], rest[-1]['text'], prev, funds
            amount = None
            if rest and self.reader.AMOUNT_FULL.match(rest[-1]['text']) \
                    and self.reader.AMOUNT_BAND[0] <= rest[-1]['xMax'] <= self.reader.AMOUNT_BAND[1] + 8:
                amount = rest.pop()['text']
            return rest, amount, None, []

        def pop_right_extra(self):
            extra, self.right_extra = self.right_extra, []
            return extra

        def left_line(self, words, page):
            if not words:
                return False
            first = words[0]
            if self.pending_leaf is not None:
                if (len(words) == 1 and self.reader.AMOUNT_FULL.match(first['text'])
                        and self.reader.AMOUNT_BAND[0] <= first['xMax'] <= self.reader.AMOUNT_BAND[1] + 8
                        and self.leaf_within_parent(self.reader.num_or_none(first['text']))):
                    pl = self.pending_leaf
                    self.pending_leaf = None
                    leaf = {'番号': None, '名称': pl['名称'], '数量': None,
                            '金額': first['text'], '物理頁': pl['物理頁'],
                            '上端': pl['上端'], '下端': first['yMax'], '_right': first['xMax'],
                            **self.reader.node_x(pl['words']), '_amount': (page, words),
                            '_words': [*((pl['物理頁'], w) for w in pl['words']), (page, first)]}
                    if not self.absorb_into_sub(leaf, pl['words'][0]['xMin']):
                        self.emit_leaf(leaf)
                    return True
                self.emit_annex(self.pending_leaf['物理頁'], self.pending_leaf['words'])
                self.pending_leaf = None
            if self.jigyo is not None and self.jigyo['番号'] is None and self.reader.titled(words):
                self.close_item()
                self.in_table = False
                self.item = {'番号': first['text'], '名称': self.reader.text_of(words[1:-1]), '所属': words[-1]['text'],
                             '金額': None, '_heading': True, '_right': float('inf'),
                             **self.reader.printed(page, words, None), **self.reader.node_x(words[:-1])}
                return True
            marker = self.reader.MARKER_ITEM.match(first['text'])
            if marker and first['xMin'] < 110 and self.jigyo is not None \
                    and not re.search(r'^・|[、。]$', first['text'][marker.end():]):
                body = words[1:]
                body, amount, prev, funds = self.split_trailing(body)
                if amount is None and self.in_named_table and self.declared_stats:
                    return False
                self.in_table = False
                right = self.reader.amount_right(words) if amount is not None else None
                kept = [w for w in words if w is not prev and w not in funds]
                last = self.last_sub
                if (self.item is None and right is not None and last is not None and last['item'] is None
                        and not last['children'] and not last['node'].get('_marker')
                        and last['node'].get('_right') is not None
                        and right <= last['node']['_right'] - self.reader.DEPTH_STEP):
                    heading = last['node']
                    self.detail.remove(last['row'])
                    self.last_sub = None
                    self.item = {'番号': None, '名称': heading['名称'], '金額': heading['金額'],
                                 '物理頁': heading['物理頁'], '上端': heading['上端'],
                                 '下端': heading['下端'], '_heading': True, '_right': heading['_right'],
                                 **{k: heading[k] for k in ('左端', '右端', '_amount', '_words')}}
                if (self.item is not None and self.item.get('_heading') and right is not None
                        and right <= self.item['_right'] - self.reader.DEPTH_STEP):
                    self.flush_sub()
                    head = first['text'][marker.end():] or None
                    name = ' '.join(t for t in [head, self.reader.text_of(body)] if t)
                    self.emit_leaf({'番号': marker.group(0), '名称': name or None, '数量': None,
                                    '金額': amount, '_marker': True, '_right': right,
                                    **self.reader.printed(page, kept, amount)})
                    return True
                self.close_item()
                parent = self.reader.num_or_none(self.jigyo['当年度決算額'])
                if amount is not None and parent is not None \
                        and self.reader.num_or_none(amount) > parent:
                    return False
                if prev is not None:
                    if self.jigyo['前年度決算額'] is None:
                        self.jigyo['前年度決算額'] = prev['text']
                        self.jigyo['_words'].append((page, prev))
                        self.jigyo.update(amount_position_fields('前年度決算額', page, self.reader.boxes([prev])))
                    else:
                        self.emit_annex(page, [prev])
                if funds:
                    self.right_extra.extend(funds)
                head = first['text'][marker.end():] or None
                if amount is not None:
                    body, counts = self.reader.without_counts(body, head is None)
                    kept = [w for w in kept if w not in counts]
                name = ' '.join(t for t in [head, self.reader.text_of(body)] if t)
                self.item = {'番号': marker.group(0), '名称': name or None,
                             '金額': amount, **self.reader.printed(page, kept, amount)}
                return True
            sub = self.reader.MARKER_SUB.match(first['text'])
            if (sub and self.item is not None and self.item['左端'] < first['xMin'] < 120
                    and len(words) > 1 and len(words[1]['text']) >= 2):
                body = words[1:]
                body, amount, prev, funds = self.split_trailing(body)
                count = None
                if amount is not None and not self.leaf_within_parent(self.reader.num_or_none(amount)):
                    body, amount, prev, funds = list(words[1:]), None, None, []
                if prev is not None:
                    if self.jigyo['前年度決算額'] is None:
                        self.jigyo['前年度決算額'] = prev['text']
                        self.jigyo['_words'].append((page, prev))
                        self.jigyo.update(amount_position_fields('前年度決算額', page, self.reader.boxes([prev])))
                    else:
                        self.emit_annex(page, [prev])
                if funds:
                    self.right_extra.extend(funds)
                kept = [w for w in words if w is not prev and w not in funds]
                if body and (self.reader.COUNT_WORD.match(body[-1]['text'])
                             or re.match(r'^\d{1,4}$', body[-1]['text'])):
                    counted = body.pop()
                    count = counted['text']
                    kept = [w for w in kept if w is not counted]
                self.in_table = False
                self.flush_sub()
                self.pending_sub = {'番号': first['text'], '名称': self.reader.text_of(body),
                                    '数量': count, '金額': amount, 'words': words, '_marker': True,
                                    '_right': self.reader.amount_right(words) if amount is not None else None,
                                    **self.reader.printed(page, kept, amount)}
                if amount is not None:
                    self.flush_sub()
                return True
            if self.in_table:
                txt = self.reader.squashed(words)
                if (self.in_named_table and self.declared_stats and len(txt) <= 40
                        and not self.table_viable(words)):
                    return False
                if (self.reader.table_like(words)
                        or (len(re.findall(r'[ぁ-ん]', txt)) < 2 and len(txt) <= 40)):
                    return False
                self.in_table = False
                self.in_named_table = False
            if (len(words) == 1 and self.reader.AMOUNT_FULL.match(first['text'])
                    and self.reader.AMOUNT_BAND[0] <= first['xMax'] <= self.reader.AMOUNT_BAND[1] + 8):
                if self.pending_sub and self.pending_sub['金額'] is None:
                    self.pending_sub['金額'] = first['text']
                    self.pending_sub['_right'] = first['xMax']
                    self.pending_sub['_amount'] = (page, words)
                    self.pending_sub['_words'].append((page, first))
                    self.pending_sub['下端'] = max(self.pending_sub['下端'], first['yMax'])
                    self.flush_sub()
                    return True
                if self.item is not None and self.item['金額'] is None:
                    self.item['金額'] = first['text']
                    self.item['_amount'] = (page, words)
                    self.item['_words'].append((page, first))
                    self.item['下端'] = max(self.item['下端'], first['yMax'])
                    return True
            if len(words) >= 2 and self.reader.AMOUNT_FULL.match(words[-1]['text']) \
                    and self.reader.AMOUNT_BAND[0] <= words[-1]['xMax'] <= self.reader.AMOUNT_BAND[1] + 8 \
                    and any(self.reader.COUNT_WORD.match(w['text']) for w in words[:-1]):
                owner = self.pending_sub or self.item
                if (owner is not None and owner['金額'] is None and not owner.get('_children') and not owner.get('_leaf')
                        and owner['物理頁'] == page and words[0]['yMin'] - owner['上端'] <= self.reader.NEXT_LINE
                        and self.leaf_within_parent(self.reader.num_or_none(words[-1]['text']))):
                    owner.update({'金額': words[-1]['text'], '_right': words[-1]['xMax'], '_amount': (page, [words[-1]]),
                                  '下端': words[-1]['yMax']})
                    owner['_words'].append((page, words[-1]))
                    self.flush_sub()
                    return True
            if self.jigyo is not None and len(words) >= 2:
                segs = self.reader.segments(words)
                last = self.reader.num_or_none(words[-1]['text']) if self.reader.AMOUNT_FULL.match(words[-1]['text']) else None
                if segs in (2, 3) and last is not None and last >= 10000 \
                        and self.reader.AMOUNT_BAND[0] <= words[-1]['xMax'] <= self.reader.AMOUNT_BAND[1] + 8:
                    qty = None
                    names = words[:-1]
                    if segs == 3:
                        mid = words[-2]['text']
                        if not re.match(r'^[0-9,]+[^\d,\s]', mid):
                            return False
                        qty = mid
                        names = words[:-2]
                    name_text = self.reader.text_of(names)
                    if (names and not self.reader.LEAF_DENY.search(self.reader.squashed(names))
                            and not self.reader.FUNDING_ECHO.match(self.reader.squashed(names))
                            and not any(self.reader.is_amount(w['text']) or self.reader.PAREN.match(w['text'])
                                        or re.match(r'^[\d,（()）<>＜＞〜～\-－]+$', w['text'])
                                        for w in names)
                            and self.leaf_within_parent(last)):
                        leaf = {'番号': None, '名称': name_text, '数量': qty,
                                '金額': words[-1]['text'], '_right': words[-1]['xMax'],
                                **self.reader.printed(page, [*names, words[-1]], words[-1]['text'])}
                        if not self.absorb_into_sub(leaf, first['xMin']):
                            self.flush_sub()
                            self.emit_leaf(leaf)
                        return True
            if (self.jigyo is not None and len(words) == 1
                    and not self.reader.is_amount(first['text'])
                    and 2 <= len(first['text']) <= 40
                    and not (re.search(r'[。、※【]|ぁ-ん$', first['text'])
                             and not re.match(r'^[（(][ア-ン][)）]', first['text']))
                    and not self.reader.LEAF_DENY.search(first['text'])):
                self.pending_leaf = {'名称': first['text'], 'words': words,
                                     **self.reader.position(page, words)}
                return True
            return False

        def leaf_within_parent(self, amount):
            if amount is None:
                return True
            parent = None
            if self.item is not None and self.item['金額'] is not None:
                parent = self.reader.num_or_none(self.item['金額'])
            if parent is None and self.jigyo is not None:
                parent = self.reader.num_or_none(self.jigyo['当年度決算額'])
            return parent is None or amount <= parent

        def right_line(self, words, page):
            if not words:
                return
            if self.jigyo is None:
                self.emit_annex(page, words)
                return
            famounts = [w for w in words if self.reader.is_amount(w['text']) and 545 <= w['xMax'] <= 585]
            others = [w for w in words if w not in famounts]
            if (self.pending_funding
                    and words[0]['yMin'] - self.pending_funding['y0'] > 60):
                self.emit_annex(self.pending_funding['page'], self.pending_funding['words'])
                self.pending_funding = None
            if famounts and not others and self.pending_funding:
                prev = self.pending_funding
                self.pending_funding = None
                row = {k: None for k in self.reader.FUNDING_COLUMNS}
                row.update(self.path_cols())
                row.update({'財源_名称': self.reader.text_of(prev['words']),
                            '財源_金額': famounts[-1]['text'], '財源_物理頁': prev['page'],
                            '財源_上端': min(w['yMin'] for w in prev['words']),
                            '財源_下端': famounts[-1]['yMax']})
                self.funding.append(row)
                return
            label_text = self.reader.squashed(others)
            fund_like = len(label_text) >= 2 and self.reader.FUND_LABEL.search(label_text) and not self.reader.FUND_DENY.search(label_text)
            if not famounts and fund_like:
                if self.pending_funding:
                    self.pending_funding['words'] += others
                else:
                    self.pending_funding = {'words': others, 'page': page,
                                            'y0': min(w['yMin'] for w in others)}
                return
            if famounts and others and fund_like:
                if self.pending_funding:
                    prev = self.pending_funding
                    label_words = prev['words'] + others
                    self.pending_funding = None
                    row = {k: None for k in self.reader.FUNDING_COLUMNS}
                    row.update(self.path_cols())
                    row.update({'財源_名称': (self.reader.text_of(prev['words']) or '') + '\n' + (self.reader.text_of(others) or ''),
                                '財源_金額': famounts[-1]['text'], '財源_物理頁': prev['page'],
                                '財源_上端': min(w['yMin'] for w in label_words),
                                '財源_下端': max(max(w['yMax'] for w in label_words),
                                               famounts[-1]['yMax'])})
                    self.funding.append(row)
                else:
                    self.emit_funding(page, others, famounts[-1])
                return
            self.emit_annex(page, words)

    def convert(self, inputs, destination, options):
        if len(inputs) != 1:
            raise ValueError('Hachioji general settlement requires one original')
        source = inputs[0]
        if (source['target']['document_kind'] != 'settlement'
                or source['direction'] != 'expenditure' or source['format'] != 'pdf'
                or source['pdf_type'] != 'text'):
            raise ValueError('This measured layout is Hachioji text settlement expenditure only')
        account = options.get('account', '一般会計')
        funds = options.get('fund_columns') or [n for n in self.DEFAULT_FUNDS]
        if not 1 <= len(funds) <= 5 or any(not isinstance(n, str) or not n for n in funds):
            raise ValueError('fund_columns must be 1 to 5 printed fund names')
        stat_titles = options.get('stat_titles') or []
        if any(not isinstance(t, str) or not t for t in stat_titles):
            raise ValueError('stat_titles must be non-empty strings')
        kan_keys = ['決算額'] + funds + ['執行率']
        selected = sorted({p for scope in source['scope'] if scope['account'] == account
                    for first, last in scope['pages'] for p in range(first, last + 1)})
        if not selected:
            raise ValueError(f'Measured scope for {account} is empty')
        runs = []
        start = prev = selected[0]
        for p in selected[1:]:
            if p == prev + 1:
                prev = p
            else:
                runs.append((start, prev))
                start = prev = p
        runs.append((start, prev))
        destination = Path(destination)
        observations = destination / 'hachioji-observations'
        observations.mkdir(parents=True, exist_ok=True)
        pages = []
        for first, last in runs:
            name = 'pages-bbox.html' if len(runs) == 1 else f'pages-bbox-{first}-{last}.html'
            pages.extend(self.observe(source['path'], first, last, observations / name))
        pages = self.with_image_readings(pages, options.get('image_readings') or [])

        b = self.Builder(self)
        b.detail_cols = self.detail_columns(funds)
        b.declared_stats = bool(stat_titles)
        unadopted = {kind: [] for kind in UNADOPTED}
        def observe_unadopted(page, line):
            left = [w for w in line if w['xMin'] < self.RIGHT_X]
            table = bool(left) and self.table_like(left)
            for w in line:
                kind = '数量表' if table else '本文' if w['xMin'] < self.RIGHT_X else '財源内訳'
                unadopted[kind].append((page, (w['xMin'], w['yMin'], w['xMax'], w['yMax']), w['text']))

        def observe_rate(page, words):
            unadopted['総括'].extend((page, (w['xMin'], w['yMin'], w['xMax'], w['yMax']), w['text']) for w in words)

        label_state = None
        for page, words in pages:
            b.flush_funding()
            stream = deque((page, line) for line in self.rejoined(self.lines(words)))
            last = None
            while stream:
                page, line = stream.popleft()
                before, last = last, (page, line)
                y = line[0]['yMin']
                flat = self.squashed(line)
                if y > self.FOOTER_TOP:
                    b.emit_annex(page, line)
                    continue
                if b.jigyo is not None and any(t in flat for t in stat_titles):
                    b.in_table = True
                    b.in_named_table = True
                if b.pending_kan is not None:
                    pk = b.pending_kan
                    if self.KAN_TITLE_MARK.search(flat):
                        if not pk['title']:
                            pk['title'] = True
                            head = [w for w in line if w['xMin'] < 115 and not self.is_amount(w['text'])]
                            if head:
                                pk['名称'] = pk['名称'] + ''.join(w['text'] for w in head)
                        pk['held'].append((page, line))
                        continue
                    if pk['title'] and (frag := self.rule('kan_name_fragment')(line)) is not None:
                        pk['名称'] = pk['名称'] + frag
                        pk['held'].append((page, line))
                        continue
                    if pk['title'] and len(pk['held']) > 1:
                        b.close_jigyo()
                        for held_page, held_line in pk['held']:
                            b.emit_annex(held_page, held_line)
                        b.kan = {'番号': pk['番号'], '名称': pk['名称'],
                                 **{k: None for k in kan_keys},
                                 '物理頁': pk['物理頁'], '上端': pk['上端'], '下端': pk['下端'],
                                 **self.node_x([w for _, held_line in pk['held'] for w in held_line if w['xMin'] < 115])}
                        b.kou = b.moku = None
                        b.kan_amount_cells = []
                        label_state = 'kan'
                        b.pending_kan = None
                    else:
                        items = pk['held'] + [(page, line)]
                        b.pending_kan = None
                        for held_page, held_line in pk['held']:
                            b.kan_rejected.add((held_page, held_line[0]['yMin'], held_line[0]['xMin']))
                        for item in reversed(items):
                            stream.appendleft(item)
                        continue
                if (fragment := self.rule('parse_kan_heading_fragment')(line, page)) is not None \
                        and (page, line[0]['yMin'], line[0]['xMin']) not in b.kan_rejected:
                    b.pending_kan = fragment
                    continue
                if '事務報告書' in flat and line[0]['xMin'] < 70:
                    b.close_jigyo()
                    head = [w for w in line if w['xMin'] < 115]
                    if head and self.is_amount(head[0]['text']):
                        name = ''
                        for w in head[1:]:
                            if w['text'] == '主':
                                break
                            name += w['text']
                        name = (self.kan_name_side(before, page, y) + (name or self.text_of(head[1:]) or '')
                                + self.kan_name_side(stream[0] if stream else None, page, y))
                        b.kan = {'番号': head[0]['text'], '名称': name,
                                 **{k: None for k in kan_keys}, **self.position(page, head),
                                 **self.node_x(head)}
                        b.kou = b.moku = None
                        b.kan_amount_cells = []
                        label_state = 'kan'
                    b.emit_annex(page, line)
                    continue
                if label_state == 'kan' and '執行率' in flat:
                    label_state = 'kan_amounts'
                    b.kan_label_edges = label_edges(line, kan_keys)
                    b.emit_annex(page, line)
                    continue
                if label_state == 'kan_amounts' and b.kan_amount_cells and not all(
                        self.is_amount(w['text']) or w['text'].endswith(('%', '％')) for w in line):
                    cells = sorted(b.kan_amount_cells, key=lambda c: c[0])
                    width = len(kan_keys)
                    rate = lambda text: text.endswith(('%', '％')) or re.fullmatch(r'[0-9]{1,3}\.[0-9]', text)
                    if len(cells) < width and rate(cells[-1][1]) and not rate(cells[0][1]):
                        left, right = cells[0][0], cells[-1][0]
                        slots = [left + (right - left) * n / (width - 1) for n in range(width)]
                        taken = assign_slots(cells, slots)
                        if taken is None and b.kan_label_edges:
                            slots = b.kan_label_edges
                            taken = assign_slots(cells, slots)
                        if taken is None:
                            raise ValueError(f'款集計の金額セルが同じ升に入る（{page}頁）: {[t for _, t, _, _ in cells]}')
                        b.kan_amount_cells = [taken.get(n, (slots[n], '', page, None)) for n in range(width)]
                    else:
                        raise ValueError(f'款集計の金額セルが{width}に満たない（{page}頁）: {[t for _, t, _, _ in cells]}')
                    ordered = b.kan_amount_cells
                    vals = dict(zip(kan_keys, [t or None for _, t, _, _ in ordered]))
                    owners = {k: [w] for k, (_, _, _, w) in zip(kan_keys, ordered) if w is not None}
                    amount_keys = [k for k in kan_keys if k != '執行率']
                    b.kan.update(self.amount_cells(amount_keys, {k: vals[k] for k in amount_keys},
                                                   {k: owners[k] for k in amount_keys if k in owners}, page))
                    b.kan['執行率'] = vals['執行率']
                    observe_rate(page, owners.get('執行率', []))
                    b.obs_kan.append({'page': page, '番号': b.kan['番号'], '名称': b.kan['名称'], **vals,
                                      **self.position(page, line)})
                    b.capture_subject()
                    b.kan_amount_cells = []
                    label_state = None
                if label_state == 'kan_amounts':
                    b.kan_amount_cells.extend((w['xMax'], w['text'], page, w) for w in line)
                    if len(b.kan_amount_cells) > len(kan_keys):
                        raise ValueError(f'款集計の金額セルが{len(kan_keys)}超（{page}頁）: {[t for _, t, _, _ in b.kan_amount_cells]}')
                    if len(b.kan_amount_cells) == len(kan_keys):
                        ordered = sorted(b.kan_amount_cells, key=lambda c: c[0])
                        vals = dict(zip(kan_keys, [t for _, t, _, _ in ordered]))
                        owners = {k: [w] for k, (_, _, _, w) in zip(kan_keys, ordered)}
                        amount_keys = [k for k in kan_keys if k != '執行率']
                        b.kan.update(self.amount_cells(amount_keys,
                                                  {k: vals[k] for k in amount_keys},
                                                  {k: owners[k] for k in amount_keys}, page))
                        b.kan['執行率'] = vals['執行率']
                        observe_rate(page, owners['執行率'])
                        b.obs_kan.append({'page': page, '番号': b.kan['番号'], '名称': b.kan['名称'],
                                          **vals, **self.position(page, line)})
                        b.capture_subject()
                        b.kan_amount_cells = []
                        label_state = None
                    b.emit_annex(page, line)
                    continue
                if '歳出合計' in flat and len(line) <= 6 and y < 140:
                    b.close_jigyo()
                    b.kan = b.kou = b.moku = None
                    b.after_total = True
                    label_state = 'total_labels'
                    b.emit_annex(page, line)
                    continue
                if '給与費決算明細書' in flat and y < 140:
                    b.close_jigyo()
                    b.kan = b.kou = b.moku = None
                    b.kan_amount_cells = []
                    label_state = None
                if label_state == 'total_labels':
                    if '執行率' in flat:
                        b.emit_annex(page, line)
                        continue
                    label_state = 'total_amounts'
                if label_state == 'total_amounts':
                    b.obs_total.append({'page': page, **self.kan_values(line), **self.position(page, line)})
                    label_state = None
                    b.emit_annex(page, line)
                    continue
                if b.pending_moku is not None:
                    if (all(w['xMax'] < 450 for w in line)
                            and (parsed := self.rule('parse_moku_amounts')(line))):
                        amts, owners = parsed
                        pm = b.pending_moku
                        b.pending_moku = None
                        pm.pop('words')
                        b.close_jigyo()
                        b.kou = {'番号': pm.pop('項_番号'), '名称': pm.pop('項_名称'),
                                 '物理頁': pm.pop('項_物理頁'), '上端': pm.pop('項_上端'),
                                 '下端': pm.pop('項_下端'),
                                 '左端': pm.pop('項_左端'), '右端': pm.pop('項_右端')}
                        pm.update(self.amount_cells(['予算現額', '当年度決算額', '前年度決算額'],
                                               amts, owners, page))
                        b.moku = pm
                        b.obs_moku.append({'page': pm['物理頁'], '款': b.kan and b.kan['番号'],
                                           '項': b.kou['番号'], '目': pm['番号'], '名称': pm['名称'],
                                           '予算現額': pm['予算現額'], '当年度決算額': pm['当年度決算額'],
                                           '前年度決算額': pm['前年度決算額']})
                        b.capture_subject()
                        continue
                    b.emit_annex(b.pending_moku['物理頁'], b.pending_moku['words'])
                    observe_unadopted(b.pending_moku['物理頁'], b.pending_moku['words'])
                    b.pending_moku = None
                moku = self.rule('parse_moku_heading')(line, page)
                if moku:
                    b.close_jigyo()
                    b.kou = {'番号': moku.pop('項_番号'), '名称': moku.pop('項_名称'),
                             '物理頁': moku.pop('項_物理頁'), '上端': moku.pop('項_上端'),
                             '下端': moku.pop('項_下端'), '左端': moku.pop('項_左端'),
                             '右端': moku.pop('項_右端')}
                    b.moku = moku
                    b.obs_moku.append({'page': page, '款': b.kan and b.kan['番号'],
                                       '項': b.kou['番号'], '目': moku['番号'], '名称': moku['名称'],
                                       '予算現額': moku['予算現額'], '当年度決算額': moku['当年度決算額'],
                                       '前年度決算額': moku['前年度決算額']})
                    b.capture_subject()
                    continue
                pending = self.rule('parse_moku_pending')(line, page)
                if pending:
                    pending['words'] = line
                    b.pending_moku = pending
                    continue
                kou = self.rule('parse_kou_heading')(line, page)
                if kou:
                    b.close_jigyo()
                    b.kou = {'番号': kou['番号'], '名称': kou['名称'], '物理頁': kou['物理頁'],
                             '上端': kou['上端'], '下端': kou['下端'],
                             '左端': kou['左端'], '右端': kou['右端'],
                             **{k: kou[k] for k in ('予算現額', '当年度決算額', '前年度決算額')},
                             **{k: kou[k] for k in kou
                                if any(k == f'{c}_{s}' for c in ('予算現額', '当年度決算額', '前年度決算額')
                                       for s in AMOUNT_POSITION_SUFFIXES)}}
                    b.moku = None
                    b.obs_kou.append({'page': page, '款': b.kan and b.kan['番号'],
                                       '項': kou['番号'], '名称': kou['名称'],
                                       '予算現額': kou['予算現額'],
                                       '当年度決算額': kou['当年度決算額'],
                                       '前年度決算額': kou['前年度決算額']})
                    b.capture_subject()
                    continue
                jigyo = self.rule('parse_jigyo_heading')(line, page)
                if jigyo:
                    observe_unadopted(page, line)
                    b.close_jigyo()
                    if (b.kou is not None and b.kan is not None and b.kan.get('決算額') is not None
                            and (nd := self.num_or_none(jigyo['当年度決算額'])) is not None
                            and (td := self.num_or_none(b.kou.get('当年度決算額'))) is not None
                            and (kd := self.num_or_none(b.kan['決算額'])) is not None
                            and nd > td and nd == kd):
                        jigyo['_kodirect'] = True
                    b.jigyo = jigyo
                    b.obs_jigyo.append({'page': page, '款': b.kan and b.kan['番号'],
                                        '項': b.kou and b.kou['番号'], '目': b.moku and b.moku['番号'],
                                        '番号': jigyo['番号'], '名称': jigyo['名称'],
                                        '担当課': jigyo['所属'], '予算現額': jigyo['予算現額'],
                                        '当年度決算額': jigyo['当年度決算額']})
                    continue
                cont = self.rule('parse_jigyo_continuation')(line)
                if cont and b.jigyo is not None and b.jigyo['前年度決算額'] is None and b.item is None:
                    observe_unadopted(page, line)
                    b.jigyo['前年度決算額'] = cont['前年']
                    b.jigyo['_words'] += [(page, w) for w in line if w not in (cont['annex'] or [])]
                    b.jigyo.update(amount_position_fields('前年度決算額', page, self.boxes(cont['words'])))
                    if cont['課']:
                        b.jigyo['所属'] = (b.jigyo['所属'] + '\n' + cont['課']
                                           if b.jigyo['所属'] else cont['課'])
                    if cont['annex']:
                        b.emit_annex(page, cont['annex'])
                    continue
                observe_unadopted(page, line)
                left = [w for w in line if w['xMin'] < self.RIGHT_X]
                if b.left_line(left, page):
                    b.right_line(b.pop_right_extra() + [w for w in line if w['xMin'] >= self.RIGHT_X], page)
                    continue
                if left and not (self.segments(left) == 1 and b.jigyo is not None
                                 and b.item is None and not b.in_table
                                 and not self.TABLE_TITLE_TAIL.search(self.squashed(left))):
                    b.emit_annex(page, left)
                    if self.table_start(left):
                        b.in_table = True
                        if b.declared_stats and len(self.squashed(left)) <= 40 and self.TABLE_TITLE_TAIL.search(self.squashed(left)):
                            b.in_named_table = True
                b.right_line([w for w in line if w['xMin'] >= self.RIGHT_X], page)
        b.close_jigyo()

        (observations / 'observations.json').write_text(json.dumps(
            {'款集計': b.obs_kan, '項見出し': b.obs_kou, '目見出し': b.obs_moku, '事業見出し': b.obs_jigyo,
             '歳出合計': b.obs_total}, ensure_ascii=False, indent=2) + '\n')

        def cols(names):
            return tuple(ParquetColumn(k, 'BIGINT' if k.endswith('物理頁')
                         else 'DOUBLE' if k.endswith(('上端', '下端', '左端', '右端'))
                         else 'VARCHAR') for k in names)

        outputs = {}
        context = lambda tid: ConversionContext(source['sha256'], tid, __file__)
        emit = options.get('emit') or ('detail', 'funding', 'annex')
        if any(k not in ('detail', 'funding', 'annex') for k in emit):
            raise ValueError(f'Unknown emit kinds: {emit}')
        if 'detail' in emit:
            if not options.get('detail_table_id'):
                raise ValueError('emit detail requires detail_table_id')
            rows = [{c: row.get(c) for c in b.detail_cols} for row in [*b.subject_rows, *b.detail]]
            adopted = {(page, tuple(box)) for row in b.detail for page, word in row['_words']
                       for box in self.boxes([word])}
            detail_path = destination / (options['detail_table_id'] + '.parquet')
            outputs[options['detail_table_id']] = {
                'path': Path(write_conversion(detail_path,
                             rows, columns=cols(b.detail_cols),
                             context=context(options['detail_table_id'])).path),
                'metadata': self.detail_metadata(b.detail_cols, funds, options.get('scope_label'),
                                            options.get('stat_titles'))}
            write_coverage_words(detail_path,
                                 [(pg, (w['xMin'], w['yMin'], w['xMax'], w['yMax']), w['text'])
                                  for pg, words in pages for w in words if w['yMin'] < self.FOOTER_TOP],
                                 excluded_regions=[region for kind, reason in UNADOPTED.items()
                                                   for region in coverage_regions(
                                                       [word for word in unadopted[kind] if (word[0], word[1]) not in adopted],
                                                       kind=kind, reason=reason)])
        if 'funding' in emit:
            if not options.get('funding_table_id'):
                raise ValueError('emit funding requires funding_table_id')
            outputs[options['funding_table_id']] = {
                'path': Path(write_conversion(destination / (options['funding_table_id'] + '.parquet'),
                             b.funding, columns=cols(self.FUNDING_COLUMNS),
                             context=context(options['funding_table_id'])).path),
                'metadata': {'units': [{'text': '円', 'scope': {'kind': 'columns',
                                 'columns': ['財源_金額']}}],
                             'notes': [{'text': '事業ブロック右欄の財源内訳。事業の当年度決算額の独立した印字分解であり、'
                                        'detail表の葉金額とは別の軸。ラベルが行またぎの場合は改行で保持。',
                                        'scope': {'kind': 'table'}}],
                             'column_contexts': [{'columns': self.FUNDING_COLUMNS[:7],
                                                  'header_path': ['事業', '財源内訳'],
                                                  'grain_columns': ['事業_物理頁', '事業_上端', '財源_上端']}]}}
        if 'annex' in emit:
            if not options.get('annex_table_id'):
                raise ValueError('emit annex requires annex_table_id')
            outputs[options['annex_table_id']] = {
                'path': Path(write_conversion(destination / (options['annex_table_id'] + '.parquet'),
                         b.annex, columns=cols(self.ANNEX_COLUMNS),
                         context=context(options['annex_table_id'])).path),
                'metadata': {'notes': [{'text': '歳出明細以外の全印字行（頁見出し・款集計行・説明以外の注記・'
                                        '内表・歳出合計・決算総括・給与費決算明細・頁脚）。1印字行=1行で原文保持。'
                                        '款_〜事業_列は行が属する見出しの原典座標。', 'scope': {'kind': 'table'}}],
                             'column_contexts': [{'columns': ['本文', '物理頁', '上端', '下端', '左端', '右端'],
                                                  'header_path': ['印字行'],
                                                  'grain_columns': ['物理頁', '上端']}]}}
        return outputs

    def detail_metadata(self, columns, funds, scope_label=None, stat_titles=None):
        kan_funds = {'款_' + n for n in (list(funds) + self.DEFAULT_FUNDS)}
        amounts = [c for c in columns
                   if c.endswith(('決算額', '予算現額', '前年度決算額', '金額')) or c in kan_funds]
        contexts = [{'columns': [c for c in columns if c.startswith(level + '_')],
                     'header_path': ['科目' if level in ('款', '項', '目') else '事業', level],
                     'grain_columns': [level + '_物理頁', level + '_上端']}
                    for level in ('款', '項', '目', '事業', '内訳', '細目', '細々目') if any(c.startswith(level + '_') for c in columns)]
        note = ('「主要な施策の成果・事務報告書」の歳出部（' + (scope_label or '物理148-464頁') + '）。'
                '款・項・目の印字された名称・金額・位置を保持する。項の金額は印字されない場合がある。'
                '目の下の事業と内訳は主要な施策の抜粋で、その和は目・事業の決算額より小さいことがある。'
                '範囲番号の目は一つの目として保持する。款の財源内訳は別の金額欄である。'
                '（予算現額）・<前年度決算額>は印字通りの文字列。'
                '事業の説明の文章・財源内訳・件数の表は含めない。')
        if funds != self.DEFAULT_FUNDS:
            note += (f'款の資金分解{len(funds)}列は原典款見出しの印字どおり（' + '・'.join(funds) + '）で、'
                     '一般会計の分解（国庫支出金・都支出金・市債・その他・一般財源）とは列名が異なる。'
                     f'決算額・執行率と合わせた{len(funds) + 2}列が款集計行に対応する。')
        if stat_titles:
            note += ('宣言された統計表（' + '・'.join(stat_titles) + '）の (n) 行は表断片として '
                     'annex へ送り、属する事業行を葉とする。')
        return {'units': [{'text': '円', 'scope': {'kind': 'columns', 'columns': amounts}}],
                'notes': [{'text': note, 'scope': {'kind': 'table'}}],
                'column_contexts': contexts}
