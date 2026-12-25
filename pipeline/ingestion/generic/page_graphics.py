from __future__ import annotations

import re
from collections.abc import Iterator
from types import SimpleNamespace
from typing import Any

from pdfminer.converter import PDFPageAggregator
from pdfminer.layout import LTChar, LTContainer, LTLine, LTRect
from pdfminer.pdfinterp import PDFPageInterpreter, PDFResourceManager
from pdfminer.pdftypes import stream_value
from pdfminer.psparser import LIT

SPACE = rb'\x00\s'
END = rb'(?=[\x00\s/\[\]()<>%]|\Z)'
def _nested(opening: bytes, closing: bytes, inside: bytes, depth: int) -> bytes:
    found = opening + rb'(?:' + inside + rb')*+' + closing
    for _ in range(depth):
        found = opening + rb'(?:' + inside + rb'|' + found + rb')*+' + closing
    return found


TEXT = _nested(rb'\(', rb'\)', rb'[^()\\]|\\.', 3)
CODES = rb'<[0-9A-Fa-f\s]*>'
ARRAY = rb'\[(?:[^\[\]()<>%]|' + CODES + rb'|' + TEXT + rb')*+\]'
PROPERTIES = _nested(rb'<<', rb'>>', rb'[^\[\]()<>%]|' + CODES + rb'|' + TEXT + rb'|' + ARRAY, 2)
TOKEN = re.compile(rb'[' + SPACE + rb']+|%[^\r\n]*'
                   rb'|([+-]?[0-9]+)' + END + rb'|([+-]?[0-9]*\.[0-9]*)' + END +
                   rb'|([A-Za-z][^#/%\[\]()<>{}\s\x00]*)' + END + rb'|/([^#/%\[\]()<>{}\s\x00]*)' + END +
                   rb'|(' + TEXT + rb'|' + CODES + rb'|' + ARRAY + rb'|' + PROPERTIES + rb')|([\'"])', re.DOTALL)
WRITES_TEXT = {b'Tj': 1, b'TJ': 1, b"'": 1, b'"': 3, b'Td': 2, b'TD': 2, b'Tm': 6, b'T*': 0, b'Tf': 2, b'Tc': 1, b'Tw': 1,
               b'Tz': 1, b'TL': 1, b'Tr': 1, b'Ts': 1, b'BT': 0, b'ET': 0, b'BMC': 1, b'BDC': 2, b'EMC': 0, b'MP': 1, b'DP': 2}
OPAQUE: list = []
ESCAPED = re.compile(rb'\\(?:([0-7]{1,3})|\r\n|(.))', re.DOTALL)
ESCAPES = {b'b': b'\b', b't': b'\t', b'n': b'\n', b'f': b'\f', b'r': b'\r', b'(': b'(', b')': b')', b'\\': b'\\'}
PIECE = re.compile(rb'([+-]?[0-9]+(?![0-9.]))|([+-]?[0-9]*\.[0-9]*)|(' + TEXT + rb'|' + CODES + rb')|[' + SPACE + rb']+')
NAMES = str.maketrans({'*': '_a', '"': '_w', "'": '_q'})
PAIR = re.compile(rb'..?', re.DOTALL)


class Fontless(PDFResourceManager):
    def get_font(self, objid, spec):
        return None


class Shapes(PDFPageInterpreter):
    reads_text = False

    def execute(self, streams) -> None:
        found = [stream_value(stream) for stream in streams]
        tokens = None if any(stream.objid is None or stream.objid in self.parent_stream_ids for stream in found) \
            else _tokens(b'\n'.join(stream.get_data() for stream in found), self.reads_text)
        if tokens is None:
            super().execute(streams)
            return
        self.stream_ids = {stream.objid for stream in found if stream.objid is not None}
        operators = {}
        for keyword, value in tokens:
            if not keyword:
                self.argstack.append(value)
                continue
            if value not in operators:
                method = getattr(self, 'do_' + value.decode('latin-1').translate(NAMES), None)
                operators[value] = (None, WRITES_TEXT[value]) if value in WRITES_TEXT and not self.reads_text else \
                    (method, method.__code__.co_argcount - 1) if method is not None else (None, 0)
            method, count = operators[value]
            taken = self.pop(count) if count else []
            if method is not None and len(taken) == count:
                method(*taken)


class Letters(Shapes):
    reads_text = True


def _string(printed: bytes) -> bytes:
    if printed[:1] == b'<':
        return bytes(int(pair, 16) for pair in PAIR.findall(re.sub(rb'\s', b'', printed[1:-1])))
    if b'\\' not in printed:
        return printed[1:-1]
    return ESCAPED.sub(lambda hit: bytes((int(hit[1], 8),)) if hit[1] else ESCAPES.get(hit[2], b''), printed[1:-1])


def _array(printed: bytes) -> list | None:
    found, at = [], 0
    for match in PIECE.finditer(inside := printed[1:-1]):
        if match.start() != at:
            return None
        at = match.end()
        if match.lastindex:
            found.append((int, float, _string)[match.lastindex - 1](match[match.lastindex]))
    return found if at == len(inside) else None


def _operand(printed: bytes) -> Any:
    if printed[:2] == b'<<':
        return {}
    return _array(printed) if printed[:1] == b'[' else _string(printed)


def _tokens(data: bytes, reads_text: bool = False) -> list[tuple[bool, Any]] | None:
    found, at = [], 0
    for match in TOKEN.finditer(data):
        if match.start() != at:
            return None
        at = match.end()
        kind = match.lastindex
        if kind == 1:
            found.append((False, int(match[1])))
        elif kind == 2:
            if match[2] in (b'.', b'+.', b'-.'):
                return None
            found.append((False, float(match[2])))
        elif kind == 3:
            if match[3] in (b'BI', b'ID', b'EI', b'true', b'false'):
                return None
            found.append((True, match[3]))
        elif kind == 4:
            try:
                found.append((False, LIT(match[4].decode())))
            except UnicodeDecodeError:
                return None
        elif kind == 5:
            try:
                value = _operand(match[5]) if reads_text else OPAQUE
            except ValueError:
                return None
            if value is None:
                return None
            found.append((False, value))
        elif kind == 6:
            found.append((True, match[6]))
    return found if at == len(data) else None


def _items(container) -> Iterator[Any]:
    for item in container:
        if isinstance(item, LTContainer):
            yield from _items(item)
        else:
            yield item


def _printed(page, interpreter: type[Shapes], resources: PDFResourceManager, kinds: tuple[type, ...]) -> Iterator[tuple[Any, dict]]:
    device = PDFPageAggregator(resources, pageno=page.page_number)
    interpreter(resources, device).process_page(page.page_obj)
    left, top = page.mediabox[:2]
    for item in _items(device.get_result()):
        if isinstance(item, kinds):
            yield item, {'x0': item.x0 + left, 'x1': item.x1 + left,
                         'top': page.height - item.y1 + top, 'bottom': page.height - item.y0 + top}


def drawn(page) -> SimpleNamespace:
    lines, rects = [], []
    for item, box in _printed(page, Shapes, Fontless(), (LTLine, LTRect)):
        (lines if isinstance(item, LTLine) else rects).append({
            **box, 'stroke': item.stroke, 'fill': item.fill,
            'stroking_color': item.stroking_color, 'non_stroking_color': item.non_stroking_color})
    return SimpleNamespace(lines=lines, rects=rects, width=page.width, height=page.height, cropbox=page.cropbox,
                           page_number=page.page_number)


def letters(page) -> list[dict]:
    return [{**box, 'text': item.get_text()} for item, box in _printed(page, Letters, page.pdf.rsrcmgr, (LTChar,))]
