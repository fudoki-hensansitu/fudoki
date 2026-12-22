import re

SCOPE = 'document'
OPTIONS = {'const': True}
RULES = (
    (re.compile(r'(?<=[ァ-ヴー])夕|夕(?=[ァ-ヴー])'), 'タ'),
    (re.compile(r'(?<=[ァ-ヴ])一(?=[ァ-ヴー])'), 'ー'),
    (re.compile(r'(?<=[ァ-ヴ])一(?=$|[()（）・、,，])'), 'ー'),
    (re.compile(r'センタ一'), 'センター'),
    (re.compile(r'(?<=[ァ-ヴー])べ(?=[ァ-ヴー])'), 'ベ'),
    (re.compile(r'(?<=[ァ-ヴー])へ(?=[ァ-ヴー])'), 'ヘ'),
    (re.compile(r'(?<=[ァ-ヴー])ぺ(?=[ァ-ヴー])'), 'ペ'),
    (re.compile(r'二(?=ー)'), 'ニ'),
)


def correct(nodes: list[dict]) -> list[str]:
    changed = []
    for node in nodes:
        name = node.get('name_text')
        if not name:
            continue
        fixed = name
        for pattern, replacement in RULES:
            fixed = pattern.sub(replacement, fixed)
        if fixed != name:
            changed.append(f'p{node.get("physical_page")} {name}→{fixed}')
            node['name_text'] = fixed
    return changed
