from __future__ import annotations

from collections import Counter, defaultdict
import json
from pathlib import Path
import re
from types import SimpleNamespace

from ingestion.generic.headers import dictionary_header
from ingestion.generic.tree import STACKED_KIND
from ingestion.generic.units import _phase, check as check_units
from ingestion.fiscal.subject_checks import check_subject
from ingestion.lib.coverage_checks import TOTAL_LABELS
from ingestion.lib.node_tables import _coverage_word, _word_key, amount_phase
from shared.amount import number

DIRECTION_WORD = {'expenditure': '歳出', 'revenue': '歳入'}
AMOUNT_RUN = re.compile(r'[△▲\-－―—]?(?:0|[1-9][0-9]{0,2}(?:,[0-9]{3})+|[0-9]+)')
JOIN_GAP = 1.0
BASELINE = 2.0
SPREAD_BASELINE = 4.0
ALIGN = 2.0
BRACKET_GAP = 5.0
NUMERIC = re.compile(r'[0-9,.△▲\-－―—]*')


def printed_totals(scope: dict, nodes: list[dict], amounts: list[dict], direction: str = 'expenditure') -> list[dict]:
    roots = {node['node_key'] for node in nodes if node['parent_node_key'] is None and node.get('level_header') == '款'}
    cells: dict[int, list[tuple[float, str, str | None]]] = defaultdict(list)
    for amount in amounts:
        if amount['node_key'] in roots and amount.get('physical_page') is not None and amount.get('x1') is not None \
                and number(amount['amount_text']) is not None:
            cells[amount['physical_page']].append((amount['x1'], amount['header_path'], amount.get('unit_text')))
    if not cells:
        return []
    columns: dict[int, list[tuple[float, str, str | None]]] = defaultdict(list)
    for amount in amounts:
        if amount.get('physical_page') is not None and amount.get('x1') is not None \
                and number(amount['amount_text']) is not None:
            columns[amount['physical_page']].append((amount['x1'], amount['header_path'], amount.get('unit_text')))
    lines: dict[tuple, list] = {}
    anchor = None
    for page, box, text in sorted((_coverage_word(w) for w in scope.get('words', ())),
                                  key=lambda w: (w[0] if isinstance(w[0], int) else 0, w[1][1], w[1][0])):
        if anchor is None or page != anchor[0] or box[1] - anchor[1] > BASELINE:
            anchor = (page, box[1])
        lines.setdefault(anchor, []).append((box, _word_key(text)))
    for line in lines.values():
        line.sort(key=lambda item: item[0][0])
    found = []
    for (page, top), line in lines.items():
        label = next((label for label in TOTAL_LABELS if label.startswith(DIRECTION_WORD[direction])
                      and label in ''.join(text for _, text in line).replace('歲', '歳')), None)
        if label is None:
            continue
        rows = [(page, line)]
        for (other, other_top), other_line in lines.items():
            words = ''.join(text for _, text in other_line if not NUMERIC.fullmatch(text))
            if other == page + 1 and abs(other_top - top) <= SPREAD_BASELINE \
                    and any(NUMERIC.fullmatch(text) for _, text in other_line) \
                    and (not words or STACKED_KIND.fullmatch(words)):
                rows.append((other, other_line))
        for row_page, row in rows:
            runs: list[list] = []
            closed = True
            for part in row:
                if not NUMERIC.fullmatch(part[1]):
                    closed = True
                elif not closed and part[0][0] - runs[-1][-1][0][2] <= JOIN_GAP:
                    runs[-1].append(part)
                else:
                    runs.append([part])
                    closed = False
            for run in runs:
                text = ''.join(item[1] for item in run)
                right = max(box[2] for box, _ in run)
                if not AMOUNT_RUN.fullmatch(text) or number(text) is None:
                    continue
                if any(word.startswith((')', '）')) and 0 <= box[0] - right <= BRACKET_GAP for box, word in row):
                    continue
                placed = set()
                for candidates in (cells.get(row_page, ()), () if row_page in cells else columns.get(row_page, ()),
                                   [cell for each in cells.values() for cell in each]):
                    placed = {(header, unit) for x1, header, unit in candidates if abs(x1 - right) <= ALIGN}
                    if len({header for header, _ in placed}) == 1:
                        break
                if len({header for header, _ in placed}) != 1:
                    continue
                header, unit = next(iter(placed))
                found.append({'kind': 'total amount', 'page': row_page, 'text': text, 'header': header, 'unit': unit,
                              'label': label, 'box': [min(b[0] for b, _ in run), min(b[1] for b, _ in run),
                                                         right, max(b[3] for b, _ in run)]})
    return found


def check_table(nodes: list[dict], amounts: list[dict], *, document_kind: str, account: str | None,
                partial: bool = False, scope: dict | None = None, statement_kind: str = 'ordinary',
                direction: str = 'expenditure', rounded=None) -> dict:
    shaped = [{**node, 'axis_header': '科目'} if node['parent_node_key'] is None and node.get('level_header') == '款'
              else node for node in nodes]
    notes = printed_totals(scope, shaped, amounts, direction) if scope else []
    phase = _phase(document_kind)
    ofphase = [note for note in notes if amount_phase(dictionary_header(note['header'], document_kind),
                                                       document_kind, '科目', '款') == phase]
    ambiguous = len({note['text'] for note in ofphase}) > 1
    if ambiguous:
        notes = [note for note in notes if note not in ofphase]
    result = check_units(SimpleNamespace(nodes=shaped, amounts=amounts, notes=notes), document_kind, account, partial, direction,
                         rounded)
    result['subject_check'] = check_subject(nodes, amounts, document_kind, statement_kind, direction, partial)
    result['stopped'] = result['stopped'] or not result['subject_check']['passed']
    result['printed_totals'] = len(notes)
    result['ambiguous_totals'] = ambiguous
    if result['stopped']:
        status = 'stopped'
    elif partial:
        status = 'partial'
    elif result.get('printed_total') is not None and result.get('sum_matches'):
        status = 'matched'
    elif result.get('digits_ok'):
        status = 'digits'
    else:
        status = 'unchecked'
    result['status'] = status
    return result


def describe(result: dict) -> str:
    parts = [f'款の和 {result["kan_sum"]:,}']
    if result.get('printed_total') is not None:
        parts.append(f'印字の{result.get("total_label") or "合計"} {result["printed_total"]:,}')
    if result.get('digits_ok') is False:
        low, high = result['digits']
        parts.append(f'桁が単位に合わない（{low:,}以上{high:,}未満のはず）')
    if result.get('conflicts'):
        parts.append(f'款の金額が二通りに印字されている: {len(result["conflicts"])}件')
    subject = result.get('subject_check', {})
    if subject.get('applicable') and not subject['passed']:
        if not subject['kan']:
            parts.append('款の科目軸がない')
        elif not subject['executed_kan']:
            parts.append('款の支出済額がない')
        if subject['moku'] and subject['executed_moku'] * 2 <= subject['moku']:
            parts.append(f'目の支出済額が過半に満たない（{subject["executed_moku"]}/{subject["moku"]}）')
    return '、'.join(parts)


def read_scope(sidecar: Path) -> dict | None:
    return json.loads(sidecar.read_text()) if sidecar.is_file() else None


def find_scope(directory: Path | None, table_id: str, suffix: str = '.coverage.json') -> dict | None:
    found = sorted(directory.rglob(table_id + suffix)) if directory else []
    if len(found) > 1:
        raise ValueError(f'Several coverage scopes for {table_id}: {[str(path) for path in found]}')
    return read_scope(found[0]) if found else None


def summarize(results: dict[str, dict]) -> dict[str, int]:
    return dict(Counter(item['status'] for item in results.values()))
