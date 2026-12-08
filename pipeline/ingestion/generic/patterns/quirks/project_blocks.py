import re

SCOPE = 'document'
OPTIONS = {'const': True}

HEADING = re.compile(r'^[(（][0-9]+[)）]\S')
SUBJECT = re.compile(r'^[0-9]+\s*\D')
TOTAL = re.compile(r'^合\s*計')
AMOUNT = re.compile(r'^[△▲]?[0-9]{1,3}(?:,[0-9]{3})*$')
TOLERANCE = 4.0


def _role(band) -> str | None:
    head = band.header[-1] if band.header else ''
    if head == '目':
        return 'subject'
    if head == '説明':
        return 'explain'
    if band.header and band.header[0] == '節':
        return 'setsu'
    if band.excluded or band.ignored:
        return 'excluded'
    if band.kind == 'amount':
        return 'amount'
    return None


def join_subject(pages: list) -> list:
    from dataclasses import replace
    result = []
    for page in pages:
        verticals = [r for r in page.rules if r.vertical]
        heads = [w for w in page.words if re.match(r'^目\s*[(（]', w.text)]
        drop = set()
        for word in heads:
            middle = (word.y0 + word.y1) / 2
            crossing = [r for r in verticals if r.y0 - 1 <= middle <= r.y1 + 1]
            left = max((r.x0 for r in crossing if r.x0 <= word.x0 + 1), default=None)
            right = min((r.x0 for r in crossing if r.x0 >= word.x1 - 1), default=None)
            if left is None or right is None:
                continue
            drop |= {id(r) for r in verticals if left + 2 < r.x0 < right - 2 and r.y0 > word.y1}
        result.append(replace(page, rules=[r for r in page.rules if id(r) not in drop]) if drop else page)
    return result


def _merged_subject(logical) -> None:
    subjects = [b for b in logical.bands if _role(b) == 'subject']
    if len(subjects) < 2:
        return
    first = subjects[0]
    for other in subjects[1:]:
        first.x1 = max(first.x1, other.x1)
        first.words = sorted(first.words + other.words, key=lambda g: (g.y0, g.x0))
        first.rows = sorted(set(first.rows) | set(other.rows))
    logical.bands = [b for b in logical.bands if b not in subjects[1:]]


def _lines(logical) -> list[list[tuple]]:
    placed = sorted(((band, g) for band in logical.bands for g in band.words),
                    key=lambda item: ((item[1].y0 + item[1].y1) / 2, item[1].x0))
    result: list[list[tuple]] = []
    for band, glyph in placed:
        middle = (glyph.y0 + glyph.y1) / 2
        if result and glyph.page == result[-1][0][1].page and abs(
                middle - sum((g.y0 + g.y1) / 2 for _, g in result[-1]) / len(result[-1])) <= TOLERANCE:
            result[-1].append((band, glyph))
        else:
            result.append([(band, glyph)])
    return result


SUMMARY = ('総括', '目の行の説明に並べた事業の一覧と金額。事業ごとの欄の見出しと本年度予算額で取り込む。')
TOTAL_ROW = ('総括', '項の終わりの合計の行。項の目の金額を足したもの。')
BLOCK = ('経費内訳', '事業ごとの欄の前年度予算額・比較と節の内訳。目の金額と節は目の行で取り込み、事業は説明の内訳として本年度予算額だけ取り込む。')
FUNDS = ('財源内訳', '事業ごとの欄の金額の上に印字した財源の名前。')


def arrange(logicals: list) -> tuple[list, list[tuple]]:
    from ingestion.generic.layout import normalize, text
    from ingestion.generic.patterns.layout.running_titles import Carried
    left_out: dict[int, tuple] = {}
    moved: list[tuple] = []
    summary: list = []
    in_block = pending = False
    heading = None

    def leave(glyphs, why):
        for g in glyphs:
            left_out.setdefault(id(g), (g, *why))

    for logical in logicals:
        _merged_subject(logical)
        explain = next((b for b in logical.bands if _role(b) == 'explain'), None)
        for line in _lines(logical):
            roles = {}
            for band, glyph in line:
                roles.setdefault(_role(band), []).append(glyph)
            subject = normalize(text(sorted(roles.get('subject', []), key=lambda g: g.x0)))
            others = [g for role, gs in roles.items() if role not in ('subject', 'excluded') for g in gs]
            if subject and HEADING.match(subject) and not roles.get('explain') and not roles.get('setsu') \
                    and not any(AMOUNT.match(normalize(g.text)) for g in others):
                if not in_block:
                    leave(summary, SUMMARY)
                summary, in_block, pending = [], True, True
                heading = sorted(roles['subject'] + others, key=lambda g: g.x0)
                leave(heading, ('', ''))
                continue
            if subject and TOTAL.match(subject):
                in_block = pending = False
                summary = []
                leave([g for _, g in line], TOTAL_ROW)
                continue
            if subject and SUBJECT.match(subject):
                in_block = pending = False
                summary = list(roles.get('explain', []))
                continue
            if not in_block:
                summary += roles.get('explain', [])
                continue
            amounts = sorted((g for g in roles.get('amount', []) if AMOUNT.match(normalize(g.text))), key=lambda g: g.x0)
            if pending and explain is not None and amounts:
                top, bottom = min(g.y0 for g in heading), max(g.y1 for g in heading)
                first = amounts[0]
                width = first.x1 - first.x0
                carried = Carried(first.text, explain.x1 - width - 1, top, explain.x1 - 1, bottom, first.page, first.offset,
                                  printed=first.original)
                moved.append((explain, heading + [carried]))
                leave([first], ('', ''))
                pending = False
            leave(roles.get('setsu', []) + [g for g in roles.get('amount', []) if AMOUNT.match(normalize(g.text))], BLOCK)
            leave(roles.get('subject', []) + [g for g in roles.get('amount', []) if not AMOUNT.match(normalize(g.text))], FUNDS)
    for logical in logicals:
        for band in logical.bands:
            band.words = [g for g in band.words if id(g) not in left_out]
    for band, glyphs in moved:
        band.words = sorted(band.words + glyphs, key=lambda g: (g.y0, g.x0))
    return logicals, [entry for entry in left_out.values() if entry[1]]
