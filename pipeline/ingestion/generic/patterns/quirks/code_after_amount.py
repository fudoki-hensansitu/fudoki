import re

SCOPE = 'document'
OPTIONS = {'oneOf': [{'const': True}, {
    'type': 'object', 'additionalProperties': False,
    'properties': {'code_digits': {'type': 'integer', 'minimum': 1}, 'cut_after_group': {'const': True}}}]}

AMOUNT_THEN_CODE = re.compile(r'(△?[0-9]{1,3}(?:,[0-9]{3})+)([0-9]{1,3})')


def pieces(text: str, value: object = True) -> tuple[str, str] | None:
    found = AMOUNT_THEN_CODE.fullmatch(text)
    if found:
        return found.group(1), found.group(2)
    digits = value.get('code_digits') if isinstance(value, dict) else None
    run = re.match(r'(△?)([0-9]+)', text)
    if digits and run and 0 < len(run.group(2)) - digits <= 3:
        return text[:len(run.group()) - digits], text[len(run.group()) - digits:]
    return None


def overrun(text: str, sliver: float, width: float) -> bool:
    return re.fullmatch(r'[0-9]{2}', text) is not None and sliver < width


def read_twice(readings: list[dict], cuts: list[float], keep_grouped: bool = False) -> dict[str, tuple[str, list[float]]]:
    trimmed = {}
    for o in readings:
        raw, (x0, y0, x1, y1) = o['raw_text'].strip(), o['bbox_pdf_pt']
        inside = [x for x in cuts if x0 + 1 < x < x1 - 1]
        if len(inside) != 1 or not re.fullmatch(r'△?[0-9][0-9,]*', raw):
            continue
        if keep_grouped and re.fullmatch(r'△?[0-9]{1,3}(,[0-9]{3})+', raw):
            continue
        rule, width = inside[0], (x1 - x0) / len(raw)
        past = round((x1 - rule) / width)
        if not 0 < past < len(raw):
            continue
        tail = raw[-past:]
        if any(n is not o and abs(n['bbox_pdf_pt'][0] - rule) <= 2 and n['raw_text'].strip().startswith(tail)
               and min(y1, n['bbox_pdf_pt'][3]) - max(y0, n['bbox_pdf_pt'][1]) >= .6 * (y1 - y0) for n in readings):
            trimmed[o['id']] = (raw[:-past], [x0, y0, rule, y1])
    return trimmed


def cuts_after_group(value: object) -> bool:
    return isinstance(value, dict) and bool(value.get('cut_after_group'))
