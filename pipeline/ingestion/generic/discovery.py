from ingestion.generic.tree import DETAIL_PATTERNS, SUBJECT_PATTERNS, Built, build
from ingestion.generic.units import resolve as resolve_units
from ingestion.generic.headers import dictionary_header
from ingestion.lib.tree_checks import MATCHED, check_tree


def closure(built: Built, document_kind: str) -> dict:
    result = check(built, document_kind)
    subject_results = [r for r in result['results'] if r['axis_header'] == '科目']
    agree = sum(1 for r in subject_results if r['status'] in MATCHED)
    disagree = len(subject_results) - agree
    total_agree, total_disagree = sum(result['counts'].get(status, 0) for status in MATCHED), result['counts'].get('不一致', 0)
    subject = sum(1 for n in built.nodes if n['axis_header'] == '科目')
    named = sum(1 for n in built.nodes if n['axis_header'] == '科目' and n['name_text'])
    return {'subject_agree': agree, 'subject_disagree': disagree, 'agree': total_agree, 'disagree': total_disagree,
            'issues': len(result['issues']), 'subject_nodes': subject, 'named_subject_nodes': named,
            'score': (agree - 2 * disagree, named - (subject - named), total_agree - 2 * total_disagree)}


def choose_pattern(logicals, document_kind: str = 'settlement', judge=None, layout: dict | None = None,
                   codes_right: bool = False, patterns: tuple[str, ...] = SUBJECT_PATTERNS) -> tuple[Built, dict]:
    unit_sources = resolve_units(logicals, document_kind)
    trials = {}
    for pattern in patterns:
        built = build(logicals, judge, pattern, layout=layout, codes_right=codes_right)
        trials[pattern] = (built, closure(built, document_kind))
    eligible = [p for p in trials if trials[p][1]['subject_nodes']] or list(trials)
    best = max(eligible, key=lambda p: (*trials[p][1]['score'], -SUBJECT_PATTERNS.index(p)))
    per_axis = {}
    for detail in DETAIL_PATTERNS:
        built = trials[best][0] if detail == 'indent' else build(logicals, judge, best, detail, layout, codes_right)
        for result in check(built, document_kind)['results']:
            if result['axis_header'] != '科目':
                counts = per_axis.setdefault(result['axis_header'], {d: [0, 0] for d in DETAIL_PATTERNS})
                counts[detail][0 if result['status'] in MATCHED else 1] += 1
    share = lambda c: (c[0] / (c[0] + c[1]) if c[0] + c[1] else 0, c[0])
    chosen = {axis: max(DETAIL_PATTERNS, key=lambda d: (*share(counts[d]), -DETAIL_PATTERNS.index(d)))
              for axis, counts in per_axis.items()}
    built = trials[best][0] if all(d == 'indent' for d in chosen.values()) else build(logicals, judge, best, chosen, layout, codes_right)
    return built, {'chosen': best, 'detail': chosen, 'detail_scores': per_axis, 'units': unit_sources,
                   'trials': {p: c for p, (_, c) in trials.items()}}


def check(built: Built, document_kind: str = 'settlement') -> dict:
    amounts = [{**a, 'header_path': dictionary_header(a['header_path'], document_kind)} for a in built.amounts]
    return check_tree(built.nodes, amounts, document_kind)
