from __future__ import annotations

import re

KANA = 'ァ-ヴ'
KANJI = '一-龥々'
MISPLACED = re.compile('|'.join((
    f'(?<![{KANJI}])[力工才了](?=[{KANA}ー])',
    f'(?<![{KANJI}])口(?=[{KANA}ー])(?!コミ)',
    f'(?<![{KANJI}])[一二八千](?=[{KANA}ー]{{2}})(?!ツ木)',
    f'(?<=[{KANA}ー])[力口工才](?=$|[^{KANJI}{KANA}ー])',
    f'(?<=[{KANJI}])[ロエタ](?=[{KANJI}])',
    f'[{KANJI}][ンァィゥェォッャュョ]',
    f'[{KANA}ー]["“”][{KANA}ー]',
    '(?<!エ)フ[アエオ]|コミユ|ジエ|テイア|[シチ]ヨ|[チジヒ]ヤ|シヤ(?!チハタ)|キヤ(?!ノン)|きよう|ちよう(?!ど)|橋りよう',
    '[于售托]|勤勉[^手]|購人|収人|[繰歳]人金|[搬投搭]人費',
)))


def foreign(char: str) -> bool:
    if not '\u3400' <= char <= '\u9fff':
        return False
    try:
        char.encode('euc_jis_2004')
    except UnicodeEncodeError:
        return True
    return False


def suspicious(name: str) -> bool:
    return bool(MISPLACED.search(name)) or any(map(foreign, name))


def check_names(nodes: list[dict], printed: list[dict]) -> None:
    declared = {rule['name'] for rule in printed}
    found = {(node.get('physical_page'), name) for node in nodes for field in ('name_text', 'department_text')
             if (name := node.get(field)) and suspicious(name)}
    if unread := sorted(((page or 0, name) for page, name in found if name not in declared)):
        raise ValueError(f'{len(unread)} names still hold characters OCR confuses; read the print, then declare '
                         f'name_corrections or printed_names: ' + '・'.join(f'{page}頁 {name}' for page, name in unread))
    if unused := sorted(declared - {name for _, name in found}):
        raise ValueError(f'printed_names match no suspicious name: {unused}')
