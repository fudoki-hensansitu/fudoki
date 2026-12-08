from ingestion.generic.headers import dictionary_header
from ingestion.lib.node_tables import amount_phase
from shared.amount import number


def check_subject(nodes: list[dict], amounts: list[dict], document_kind: str,
                  statement_kind: str = 'ordinary', direction: str = 'expenditure', partial: bool = False) -> dict:
    if document_kind != 'settlement' or direction != 'expenditure' or statement_kind == 'public-enterprise':
        return {'passed': True, 'applicable': False, 'statement_kind': statement_kind}
    kan = [n for n in nodes if n.get('level_header') == '款' and n.get('parent_node_key') is None
           and n.get('axis_header') and n['axis_header'] != '注記']
    axes = {n['axis_header'] for n in kan}
    subjects = {n['node_key']: n for n in nodes if n.get('axis_header') in axes}
    moku = {key for key, n in subjects.items() if n.get('level_header') == '目'
            or (n.get('level_header') is None and n['depth'] == 3)}
    printed = {a['node_key'] for a in amounts if (n := subjects.get(a['node_key']))
               and number(a['amount_text']) is not None
               and amount_phase(dictionary_header(a['header_path'], document_kind), document_kind,
                                n['axis_header'], n.get('level_header') or {1: '款', 2: '項', 3: '目'}.get(n['depth'])) == 'executed'}
    by_heading: dict[str, dict[str, int]] = {}
    for a in amounts:
        if a['node_key'] in moku and (value := number(a['amount_text'])) is not None:
            heading = dictionary_header(a['header_path'], document_kind)
            phase = 'adjusted' if amount_phase(heading, document_kind, subjects[a['node_key']]['axis_header'], '目') == 'adjusted' \
                else heading
            found = by_heading.setdefault(a['node_key'], {})
            if phase != 'adjusted' or heading == '計' or phase not in found:
                found[phase] = value
    unspent = {key for key, found in by_heading.items()
               if found.get('不用額') is not None and found.get('不用額') == found.get('adjusted') and found['不用額'] != 0}
    kan_printed = len({n['node_key'] for n in kan} & printed)
    moku_printed = len(moku & (printed | unspent))
    unprinted_kan = partial and not {n['node_key'] for n in kan} & {a['node_key'] for a in amounts}
    passed = (bool(kan_printed) or (unprinted_kan and bool(moku))) and (not moku or moku_printed * 2 > len(moku))
    return {'passed': passed, 'applicable': True, 'kan': len(kan), 'executed_kan': kan_printed,
            'moku': len(moku), 'executed_moku': moku_printed}
