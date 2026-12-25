SCOPE = 'document'
OPTIONS = {'oneOf': [{'const': True}, {
    'type': 'object', 'additionalProperties': False, 'required': ['glyph_order', 'reason'],
    'properties': {'glyph_order': {'const': 'ms_gothic'},
                   'glyphs': {'type': 'object', 'minProperties': 1, 'propertyNames': {'pattern': '^[1-9][0-9]*$'},
                              'additionalProperties': {'type': 'string', 'minLength': 1, 'maxLength': 1}},
                   'reason': {'type': 'string', 'minLength': 1}}}]}

from functools import cache
from html import unescape
from pathlib import Path
import re
import subprocess

TAG = re.compile(r'<(/?)(\w+)((?:\s+[\w-]+="[^"]*")*)\s*(/?)>?')
ATTRIBUTE = re.compile(r'([\w-]+)="([^"]*)"')
WHITE = 250 / 255
ASCENT, DESCENT = .88, -.12
CLIPS = ('clip_path', 'clip_stroke_path', 'clip_text', 'clip_stroke_text', 'clip_image_mask')
NOTHING = (float('inf'), float('inf'), float('-inf'), float('-inf'))
LOST = '\ufffd'
SKIPPED = {' ', '　', '\n', '\r', LOST}
RUNS = ((3, 97, 0x20), (1720, 1720, 0x25b2), (2057, 2058, 0x3000), (2101, 2183, 0x3041), (2195, 2288, 0x30a1), (15903, 15996, 0xff01))
IDEOGRAPHS = (2893, 14807)
FIGURE = set('0123456789,.△▲')
GAP = .15
CHARSETS = ('cp932', 'euc_jp', 'euc_jis_2004')


@cache
def _ideographs() -> str:
    def held(char: str) -> bool:
        for charset in CHARSETS:
            try:
                char.encode(charset)
                return True
            except UnicodeEncodeError:
                continue
        return False
    return ''.join(char for char in map(chr, range(0x4e00, 0xa000)) if held(char))


def ordered(glyph: int) -> str | None:
    for first, last, code in RUNS:
        if first <= glyph <= last:
            return chr(code + glyph - first)
    if IDEOGRAPHS[0] <= glyph <= IDEOGRAPHS[1]:
        return _ideographs()[glyph - IDEOGRAPHS[0]]
    return None


class Restorer:
    def __init__(self, declared: dict[str, str] | None = None):
        self.declared = {int(glyph): char for glyph, char in (declared or {}).items()}
        self.confirmed: set[str] = set()
        self.refuted: dict[str, str] = {}
        self.restored: set[str] = set()

    def __call__(self, font: str, glyph: int, char: str) -> str:
        family = font.partition('+')[2] or font
        expected = ordered(glyph)
        if char != LOST:
            if expected is not None and ord(char) > 0x7f:
                if char == expected:
                    self.confirmed.add(family)
                else:
                    self.refuted[family] = f'glyph {glyph} は {char}（並びでは {expected}）'
            return char
        found = self.declared.get(glyph, expected)
        if found is None:
            raise ValueError(f'traced_glyphs: {font} の glyph {glyph} の字を宣言していない')
        self.restored.add(family)
        return found

    def check(self) -> None:
        for family in sorted(self.restored):
            if family in self.refuted or family not in self.confirmed:
                raise ValueError(f'traced_glyphs: {family} は MS ゴシックの字形の並びと確かめられない: '
                                 f'{self.refuted.get(family, "対応の分かる字が無い")}')


def joins(left: str, right: str) -> float:
    return .8 if (left in FIGURE) == (right in FIGURE) else GAP


def restorer(value) -> Restorer | None:
    return Restorer(value.get('glyphs')) if isinstance(value, dict) else None


def _matrix(text: str | None) -> tuple:
    return tuple(float(v) for v in text.split()) if text else (1, 0, 0, 1, 0, 0)


def _apply(m: tuple, x: float, y: float) -> tuple[float, float]:
    return m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]


def _bounds(points: list[tuple[float, float]]) -> tuple:
    xs, ys = [p[0] for p in points], [p[1] for p in points]
    return (min(xs), min(ys), max(xs), max(ys)) if points else NOTHING


def _meet(a: tuple, b: tuple | None) -> tuple:
    if b is None:
        return a
    box = (max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3]))
    return box if box[0] < box[2] and box[1] < box[3] else NOTHING


def trace(pdf_path: Path, number: int) -> str:
    from ingestion.generic.patterns.components.clipped_words import find_mutool
    return subprocess.run([find_mutool(None), 'trace', str(pdf_path), str(number)],
                          capture_output=True, check=True).stdout.decode('utf-8', 'replace')


def read(text: str, character_map: dict[str, str] | None = None, restore: Restorer | None = None) -> tuple[list, list]:
    clips: list[tuple | None] = []
    glyphs: list[tuple[int, tuple, str, tuple]] = []
    patches: list[tuple[int, tuple]] = []
    strokes: list[tuple[tuple, bool]] = []
    path: dict | None = None
    drawing: tuple | None = None
    span: tuple = (1, 0, 0, 1)
    font = ''
    order = 0
    for closing, name, attributes, empty in TAG.findall(text):
        attrs = {key: unescape(value) for key, value in ATTRIBUTE.findall(attributes)}
        order += 1
        if name in ('clip_path', 'clip_stroke_path', 'fill_path', 'stroke_path') and not closing:
            path = {'name': name, 'transform': _matrix(attrs.get('transform')), 'points': [], 'color': attrs.get('color', ''),
                    'alpha': float(attrs.get('alpha', 1))}
            if empty:
                closing = '/'
        if name in ('moveto', 'lineto') and path is not None:
            path['points'].append(_apply(path['transform'], float(attrs['x']), float(attrs['y'])))
        elif name == 'curveto' and path is not None:
            for x, y in (('x1', 'y1'), ('x2', 'y2'), ('x3', 'y3')):
                if x in attrs:
                    path['points'].append(_apply(path['transform'], float(attrs[x]), float(attrs[y])))
        if closing and path is not None and name == path['name']:
            box = _bounds(path['points'])
            if name in ('fill_path', 'stroke_path'):
                clip = _current(clips)
                strokes.append((box, clip is None or (box[0] <= clip[2] and box[2] >= clip[0] and box[1] <= clip[3] and box[3] >= clip[1])))
            if name == 'fill_path':
                colour = [float(v) for v in path['color'].split()]
                if colour and min(colour) >= WHITE and path['alpha'] >= 1 and len(colour) in (1, 3):
                    patches.append((order, _meet(box, _current(clips))))
            elif name != 'stroke_path':
                clips.append(box)
            path = None
            continue
        if name in CLIPS[2:] and not closing:
            clips.append(None)
            drawing = None
            if empty:
                continue
        elif name == 'pop_clip':
            if clips:
                clips.pop()
        elif name in ('fill_text', 'stroke_text') and not closing:
            drawing = _matrix(attrs.get('transform'))
        elif name in ('fill_text', 'stroke_text', 'clip_text', 'clip_stroke_text', 'ignore_text') and closing:
            drawing = None
        elif name == 'ignore_text' and not closing:
            drawing = None
        elif name == 'span' and not closing:
            span, font = _matrix(attrs.get('trm'))[:4], attrs.get('font', '')
        elif name == 'g' and drawing is not None:
            char = attrs.get('unicode', '')
            if restore is not None and char:
                char = restore(font, int(attrs['glyph']), char)
            char = (character_map or {}).get(char, char)
            if not char or char in SKIPPED:
                continue
            x, y, advance = float(attrs['x']), float(attrs['y']), float(attrs.get('adv', 1))
            corners = [_apply(drawing, x + span[0] * u + span[2] * v, y + span[1] * u + span[3] * v)
                       for u in (0, advance) for v in (DESCENT, ASCENT)]
            glyphs.append((order, _bounds(corners), char, _current(clips)))
    if restore is not None:
        restore.check()
    found = []
    for drawn, box, char, clip in glyphs:
        visible = clip is None or (box[0] < clip[2] and box[2] > clip[0] and box[1] < clip[3] and box[3] > clip[1])
        if visible:
            x, y = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
            visible = not any(index > drawn and patch[0] < x < patch[2] and patch[1] < y < patch[3] for index, patch in patches)
        found.append((box, char, visible))
    return found, strokes


def _current(clips: list[tuple | None]) -> tuple | None:
    current = None
    for clip in clips:
        if clip is not None:
            current = clip if current is None else _meet(current, clip)
    return current


def glyphs(pdf_path: Path, number: int, character_map: dict[str, str] | None = None, value=True) -> tuple[list, list]:
    return read(trace(pdf_path, number), character_map, restorer(value))
