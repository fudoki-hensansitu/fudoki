from __future__ import annotations

import json
from pathlib import Path

from ingestion.minutes.chuo import Chuo
from ingestion.minutes.islands import Hachijo, Kozushima, ToshimaMura
from ingestion.minutes.kensaku import Kensaku
from ingestion.minutes.speakers import Speakers
from ingestion.minutes.voices import Voices

JURISDICTIONS = Path(__file__).resolve().parent / 'jurisdictions'
CODES = sorted(p.stem for p in JURISDICTIONS.glob('*.json'))
FIXED = {'chuo': Chuo, 'kozushima': Kozushima, 'toshima_mura': ToshimaMura, 'hachijo': Hachijo}
CONFIGURED = {'kensakusystem': Kensaku, 'voices': Voices}
READERS = (*CONFIGURED, *FIXED)
KEYS = {'reader', 'speakers', *CONFIGURED}
SPEAKER_KEYS = {'plenary', 'committee', 'roles', 'head', 'surname_only', 'misprints'}

Reader = Chuo | Kensaku | Voices | Kozushima | ToshimaMura | Hachijo


def reader(code: str) -> Reader:
    declared = json.loads((JURISDICTIONS / f'{code}.json').read_text(encoding='utf-8'))
    if unknown := set(declared) - KEYS:
        raise ValueError(f'{code}: 知らない項目: {", ".join(sorted(unknown))}')
    kind = declared['reader']
    if kind not in READERS:
        raise ValueError(f'{code}: 知らない reader: {kind}（{", ".join(READERS)}）')
    if kind in CONFIGURED and kind not in declared:
        raise ValueError(f'{code}: reader {kind} の宣言（{kind}）が無い')
    if extra := [other for other in CONFIGURED if other != kind and other in declared]:
        raise ValueError(f'{code}: {", ".join(extra)} の宣言は reader が {kind} のときは書かない')
    if not isinstance(declared.get('speakers'), dict):
        raise ValueError(f'{code}: speakers が無い')
    if unknown := set(declared['speakers']) - SPEAKER_KEYS:
        raise ValueError(f'{code}: speakers の知らない項目: {", ".join(sorted(unknown))}（{", ".join(sorted(SPEAKER_KEYS))}）')
    for key in ('head', 'surname_only'):
        if not isinstance(declared['speakers'].get(key, False), bool):
            raise ValueError(f'{code}: speakers.{key} は true か false で書く')
    speakers = Speakers(**{k: tuple(v) if isinstance(v, list) else v for k, v in declared['speakers'].items()})
    try:
        source = CONFIGURED[kind](code, speakers=speakers, **declared[kind]) if kind in CONFIGURED else FIXED[kind](speakers)
    except TypeError as e:
        raise ValueError(f'{code}: {kind} の宣言が読めない: {e}') from e
    if source.code != code:
        raise ValueError(f'{code}: reader {kind} は {source.code} の読み方')
    return source
