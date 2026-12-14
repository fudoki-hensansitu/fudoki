from __future__ import annotations

import json
from pathlib import Path

from ingestion.minutes.chuo import Chuo
from ingestion.minutes.islands import Hachijo, Kozushima, ToshimaMura
from ingestion.minutes.kensaku import TENANTS, Kensaku
from ingestion.minutes.speakers import Speakers
from ingestion.minutes.voices import CGIS, Voices

JURISDICTIONS = Path(__file__).resolve().parent / 'jurisdictions'
CODES = sorted(p.stem for p in JURISDICTIONS.glob('*.json'))
FIXED = {'chuo': Chuo, 'kozushima': Kozushima, 'toshima_mura': ToshimaMura, 'hachijo': Hachijo}
READERS = ('kensakusystem', 'voices', *FIXED)
KEYS = {'reader', 'speakers', 'voices'}

Reader = Chuo | Kensaku | Voices | Kozushima | ToshimaMura | Hachijo


def reader(code: str) -> Reader:
    declared = json.loads((JURISDICTIONS / f'{code}.json').read_text(encoding='utf-8'))
    if unknown := set(declared) - KEYS:
        raise ValueError(f'{code}: 知らない項目: {", ".join(sorted(unknown))}')
    kind = declared['reader']
    if kind not in READERS:
        raise ValueError(f'{code}: 知らない reader: {kind}（{", ".join(READERS)}）')
    if (kind == 'voices') != ('voices' in declared):
        raise ValueError(f'{code}: voices の宣言は reader が voices のときだけ書く')
    speakers = Speakers(**{k: tuple(v) if isinstance(v, list) else v for k, v in declared['speakers'].items()})
    if kind == 'kensakusystem':
        source = Kensaku(code, TENANTS[code], speakers)
    elif kind == 'voices':
        source = Voices(code, CGIS[code], speakers, **declared['voices'])
    else:
        source = FIXED[kind](speakers)
    if source.code != code:
        raise ValueError(f'{code}: reader {kind} は {source.code} の読み方')
    return source
