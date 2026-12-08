import re

from ingestion.generic.patterns.quirks.explained_projects import KANA, KANA_SHAPES
from ingestion.lib.ocr_ink import superseded

SCOPE = 'document'
OPTIONS = {'const': True}

COLUMN = 5.0
KANA_START = re.compile(r'[ァ-ヶぁ-ゟー]')
LEAD = re.compile(r'([^\s)）])([)）]?)(\s*)(.*)')


def _numbering(text: str) -> tuple[str, str, str] | None:
    found = LEAD.fullmatch(text)
    if not found:
        return None
    kana = found.group(1).translate(KANA_SHAPES)
    return (kana, found.group(2), found.group(4)) if kana in KANA else None


def read(observation: dict) -> dict:
    last: list[tuple[float, str, str]] = []
    pages = []
    for page in observation['pages']:
        replaced = superseded(page)
        lines = []
        for region in page['regions']:
            words = {}
            for o in region['observations']:
                if o['kind'] == 'word' and o.get('parent_id') and o.get('bbox_pdf_pt'):
                    words.setdefault(o['parent_id'], []).append(o)
            for o in region['observations']:
                if o['kind'] == 'region' and o.get('bbox_pdf_pt') and o['id'] not in replaced and words.get(o['id']):
                    lines.append((o, min(words[o['id']], key=lambda w: w['bbox_pdf_pt'][0])))
        changed: dict[str, tuple[str, str]] = {}
        merged: dict[str, tuple[str, float]] = {}
        dropped: set[str] = set()
        margin = min((first['bbox_pdf_pt'][0] for _, first in lines), default=0.0)
        for line, first in sorted(lines, key=lambda pair: (pair[0]['bbox_pdf_pt'][1], pair[0]['bbox_pdf_pt'][0])):
            read_as = _numbering(first['raw_text'])
            if read_as is None:
                continue
            kana, bracket, rest = read_as
            x0, y0, _, y1 = first['bbox_pdf_pt']
            left = (x0 if first['raw_text'][:1] in KANA else x0 + (y1 - y0) / 2) - margin
            near = [(abs(x - left), i) for i, (x, b, _) in enumerate(last) if abs(x - left) <= COLUMN and b == bracket]
            column = min(near)[1] if near else None
            plain = first['raw_text'][:1] in KANA and (not rest or first['raw_text'][1 + len(bracket):][:1].isspace())
            if not plain:
                above = last[column][2] if column is not None else None
                if above is None or (KANA.find(kana) != KANA.find(above) + 1 and kana != KANA[0]):
                    continue
            again = f'{kana}{bracket} {rest}'
            if line['raw_text'].strip() == first['raw_text'].strip() and not rest:
                height = y1 - y0
                after = [(o, w) for o, w in lines if o is not line and w['bbox_pdf_pt'][0] > x0
                         and min(y1, w['bbox_pdf_pt'][3]) - max(y0, w['bbox_pdf_pt'][1]) >= height / 2]
                if after:
                    name, word = min(after, key=lambda pair: pair[1]['bbox_pdf_pt'][0])
                    if KANA_START.match(word['raw_text']) and word['bbox_pdf_pt'][0] - x0 <= 3 * height:
                        merged[name['id']] = merged[word['id']] = (f'{kana}{bracket} ', line['bbox_pdf_pt'][0])
                        dropped |= {line['id'], first['id']}
            if again != first['raw_text']:
                changed[first['id']] = (first['raw_text'], again)
                if line['raw_text'].startswith(first['raw_text']):
                    changed[line['id']] = (line['raw_text'], again + line['raw_text'][len(first['raw_text']):])
            if column is None:
                last.append((left, bracket, kana))
            else:
                last[column] = (left, bracket, kana)
        def reread(o: dict) -> dict:
            o = {**o, 'raw_text': changed[o['id']][1]} if o['id'] in changed else o
            if o['id'] in merged:
                kana, left = merged[o['id']]
                o = {**o, 'raw_text': kana + o['raw_text'], 'bbox_pdf_pt': [left, *o['bbox_pdf_pt'][1:]]}
            return o
        regions = [{**region, 'observations': [reread(o) for o in region['observations']
                                               if o['id'] not in dropped and o.get('parent_id') not in dropped]}
                   for region in page['regions']]
        pages.append({**page, 'regions': regions})
    return {**observation, 'pages': pages}
