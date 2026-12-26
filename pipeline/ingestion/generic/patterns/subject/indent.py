from collections import Counter, defaultdict
import re
from ingestion.generic.layout import SUBJECT_LEVELS, normalize
from ingestion.generic.patterns import document_quirk
from ingestion.generic.tree import ABOLISHED, subject_header, title_shift


def select(bands):
    labels = [b for b in bands if b.kind == "label"]
    subject_bands = []
    subject_band = lambda b: bool(b.header) and (subject_header(b.header) or b.axis_header == '科目')
    for band in labels:
        if subject_band(band):
            subject_bands = [band]
            index = bands.index(band)
            while index + 1 < len(bands) and bands[index + 1].kind == 'label' and (
                    bands[index + 1].header == band.header or subject_band(bands[index + 1])):
                index += 1
                subject_bands.append(bands[index])
            break
    if subject_bands:
        following = bands.index(subject_bands[-1]) + 1
        if (following < len(bands) and bands[following].kind == 'label'
                and bands[following].header and bands[following].header[-1] == '項目名'):
            subject_bands.append(bands[following])
    return subject_bands, "indent", None


def alignment(all_items, codes_right, glued=None):
    digits_of = glued.module.digits if glued is not None else (lambda glyph: glyph.text)
    digit_width = glued.module.digit_width if glued is not None else (lambda glyph: glyph.x1 - glyph.x0)
    code_starts: dict[int, list[float]] = defaultdict(list)
    digit_widths: dict[int, list[float]] = defaultdict(list)
    for _, ordered, found in all_items:
        for group in ordered:
            if group.subject and group.mode == 'indent':
                for item in found[id(group)]:
                    if item.code is not None and item.role == 'node' and item.glyphs:
                        code = next((g for g in item.glyphs if normalize(digits_of(g)).startswith(item.code)), item.glyphs[0])
                        code_starts[item.level].append(code.x0)
                        if len(code.text) == 1:
                            digit_widths[item.level].append(code.x1 - code.x0)
    ones = [item.glyphs[0] for _, ordered, found in all_items for group in ordered
            if group.subject and group.mode == 'indent' for item in found[id(group)]
            if item.code is not None and item.role == 'node' and item.glyphs and re.fullmatch(r'[0-9]', digits_of(item.glyphs[0]))
            and re.fullmatch(r'[0-9]', item.code)]
    twos = [item.glyphs[0] for _, ordered, found in all_items for group in ordered
            if group.subject and group.mode == 'indent' for item in found[id(group)]
            if item.code is not None and item.role == 'node' and item.glyphs and re.fullmatch(r'[0-9]{2}', item.code)
            and re.fullmatch(r'[0-9]{1,2}', digits_of(item.glyphs[0]))]
    one_width = sorted(digit_width(g) for g in ones)[len(ones) // 2] if ones else 0
    starts_of_ones = [g.x0 for g in ones]
    set_right = sum(any(abs(g.x0 + one_width - x) <= 1 for x in starts_of_ones) for g in twos)
    set_left = sum(any(abs(g.x0 - x) <= 1 for x in starts_of_ones) for g in twos)
    codes_set_right = codes_right and one_width > 0 and set_right >= 2 and set_right > 2 * set_left
    right_set = set()
    for level, xs in code_starts.items():
        common = [x for x, n in Counter(round(x) for x in xs).items() if n >= 3]
        digit = max(digit_widths[level], default=0)
        gap = max(common) - min(common) if common else 0
        if common and 3 < gap and (gap <= 6.5 or abs(gap - digit) <= .6):
            right_set.add(level)
    scan = all(logical.ocr for logical, _, _ in all_items)
    return one_width, codes_set_right, right_set, scan


def align(logical, group, kept, alignment):
    one_width, codes_set_right, right_set, scan = alignment
    run_into = document_quirk('code_run_into_name')
    across = document_quirk('codes_across_level_rules')
    marked = document_quirk('codes_before_marks')
    glued = document_quirk('glued_subject_codes')
    digits_of = glued.module.digits if glued is not None else (lambda glyph: glyph.text)
    for item in kept:
        coded = next((line[0] for line in item.lines if line and item.code is not None
                      and normalize(line[0].text).startswith(item.code)), None)
        item.indent = min(g.x0 for g in item.glyphs) if logical.ocr else (coded or item.glyphs[0]).x0
        lead = (coded or item.glyphs[0]) if glued is not None else item.glyphs[0]
        band = group.bands[item.level] if 0 <= item.level < len(group.bands) else None
        narrow = len(group.bands) >= 3 and all(b.x1 - b.x0 < 20 for b in group.bands[:-1])
        staircase = band is not None and item.code is not None and narrow and item.level in right_set and across is None
        if staircase and logical.ocr and scan:
            item.indent = band.x0
        elif across is None and run_into is not None and codes_set_right and item.code is not None and run_into.module.set_right(item):
            item.indent += one_width if len(item.code) == 2 else 0
        elif across is None and run_into is None and codes_set_right and item.code is not None and re.fullmatch(r'[0-9]{1,2}', digits_of(lead)):
            item.indent += one_width if 2 in (len(item.code), len(digits_of(lead))) else 0
        elif staircase:
            item.indent = band.x0
        if across is not None:
            across.module.align(item, across.value, group.bands)
        if marked is not None:
            marked.module.align(item, marked.value)


def learn_levels(all_items, codeless=None, stray=None):
    nodes_ = [i for _, ordered, found in all_items for g in ordered if g.subject and g.mode == 'indent'
              for i in found[id(g)] if i.role == 'node' and i.level != -1]
    coded_ = [i for i in nodes_ if i.code is not None]
    ocr_groups = {id(g) for logical, ordered, _ in all_items for g in ordered} if all(l.ocr for l, _, _ in all_items) else set()
    def cluster(edge):
        starts = sorted(edge(i) for i in (coded_ if len(coded_) >= max(3, len(nodes_) // 2) else nodes_))
        found_levels: list[list[float]] = []
        for value in starts:
            if found_levels and value - found_levels[-1][-1] <= 3:
                found_levels[-1].append(value)
            else:
                found_levels.append([value])
        kept_levels = [c for c in found_levels if len(c) >= max(2, len(starts) // 100)]
        outer = found_levels[:found_levels.index(kept_levels[0])] if kept_levels else []
        if outer and len(outer) + len(kept_levels) <= len(SUBJECT_LEVELS):
            kept_levels = outer + kept_levels
        return kept_levels or found_levels
    edge = lambda i: i.indent - (i.group.bands[0].x0 if id(i.group) in ocr_groups else 0)
    subject_levels = cluster(edge)
    if not ocr_groups:
        from_edge = lambda i: i.indent - i.group.bands[0].x0
        relative = cluster(from_edge)
        if len(relative) < len(subject_levels) and len(relative) <= len(SUBJECT_LEVELS):
            subject_levels, edge = relative, from_edge
    if stray is not None:
        subject_levels = stray.module.fold(subject_levels)
    centres = [sum(c) / len(c) for c in subject_levels]
    marked = document_quirk('abolished_level_marks')
    for _, ordered, found in all_items:
        for group in ordered:
            if group.subject and group.mode == 'indent':
                group.levels = len(centres) or 1
                above = 1 if title_shift(group) else 0
                for item in found[id(group)]:
                    if item.level == -1:
                        continue
                    item.level = min(range(len(centres)), key=lambda i: abs(centres[i] - edge(item))) if centres else 0
                    if item.code is None and (dropped := ABOLISHED.fullmatch(normalize(item.name or ''))) is not None \
                            and dropped.group(1) in SUBJECT_LEVELS and 0 <= SUBJECT_LEVELS.index(dropped.group(1)) - above < len(centres):
                        item.level = SUBJECT_LEVELS.index(dropped.group(1)) - above
                    if item.code is None and marked is not None and (split := marked.module.split(normalize(item.name or ''))) \
                            and 0 <= SUBJECT_LEVELS.index(split[0]) - above < len(centres):
                        item.level = SUBJECT_LEVELS.index(split[0]) - above
                        item.name = split[1]
                    item.level_name = SUBJECT_LEVELS[item.level + above] if item.level + above < len(SUBJECT_LEVELS) else None
    if codeless is not None:
        codeless.module.relevel(coded_, nodes_, centres, edge)
