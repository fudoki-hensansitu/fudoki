import re

from ingestion.generic.layout import Glyph, normalize

SCOPE = 'axis'
OPTIONS = {'const': True}
GAP = 40
DOTS = '･・'
DEPARTMENT = re.compile(r'[^\[\]0-9]+(?:課|部|局|室|所|係|センター|委員会|館)')
BRACKETED = re.compile(r'\[([^\[\]0-9]+(?:課|部|局|室|所|係|センター|委員会|館))\]'
                       r'|〔([^〔〕0-9]+(?:課|部|局|室|所|係|担当|センター|委員会|館)(?:ほか)?)〕')


def _column(label: list) -> int | None:
    for index in range(1, len(label)):
        if label[index].x0 - label[index - 1].x1 > GAP:
            return index
    return None


def _below(tail: list, head) -> bool:
    return (abs(tail[0].x0 - head.x0) <= 3 and tail[0].page == head.page
            and 0 <= tail[0].y0 - head.y1 <= head.y1 - head.y0 + 4)


def join(entries: list) -> tuple[list, list[int]]:
    out = list(entries)
    origin = list(range(len(entries)))
    index = 0
    while index < len(out):
        label, money, code, name = out[index]
        start = _column(label) if label and money else None
        if start is None:
            index += 1
            continue
        head = label[start]
        first = normalize(''.join(g.text for g in label[start:]))
        tail, tail_money, tail_code, tail_name = out[index + 1] if index + 1 < len(out) else ([], [], None, None)
        taken = None
        if first.startswith('['):
            whole = first.endswith(']')
            if (whole and DEPARTMENT.fullmatch(first[1:-1])) or not tail:
                index += 1
                continue
            alone = not tail_money and tail_code is None
            rest = 0 if alone else _column(tail)
            end = tail[rest:] if rest is not None else []
            closing = normalize(''.join(g.text for g in end))
            if not end or not closing.endswith(']') or not _below(end, head) or closing.count('[') != (1 if whole else 0) \
                    or (whole and not closing.startswith('[')):
                index += 1
                continue
            text = (first[:-1] + closing[1:]) if whole else first + closing
            if not DEPARTMENT.fullmatch(text[1:-1]):
                index += 1
                continue
            taken = tail if alone else end
        elif first.endswith(tuple(DOTS)) and tail and not tail_money and tail_code is None and _below(tail, head):
            second = normalize(''.join(g.text for g in tail)).strip(DOTS).replace('・', '')
            text, taken = '[' + first.strip(DOTS) + '・' + second + ']', tail
        elif DEPARTMENT.fullmatch(first):
            text = '[' + first + ']'
        else:
            index += 1
            continue
        glyph = Glyph(text, head.x0, head.y0, max(g.x1 for g in label[start:] + (taken or [])), head.y1,
                      head.page, head.offset)
        out[index] = (label[:start] + [glyph], money, code, re.sub(re.escape(first) + '$', text, name) if name else name)
        if taken is tail:
            del out[index + 1]
            del origin[index + 1]
        elif taken is not None:
            kept = tail[:len(tail) - len(taken)]
            dropped = normalize(''.join(g.text for g in taken))
            out[index + 1] = (kept, tail_money, tail_code,
                              re.sub(re.escape(dropped) + '$', '', tail_name) if tail_name else tail_name)
        index += 1
    return out, origin


def split(item) -> tuple[str, str] | None:
    name = item.name.rstrip()
    for line in item.lines:
        start = _column(line)
        tails = [normalize(''.join(g.text for g in line[start:]))] if start is not None else []
        tails += [normalize(line[-1].text)] if line else []
        for tail in tails:
            if BRACKETED.fullmatch(tail) is None:
                continue
            whole = name if name.endswith(tail) else normalize(name)
            if whole.endswith(tail) and whole != tail:
                return whole[:-len(tail)].rstrip(), tail[1:-1]
    return None
