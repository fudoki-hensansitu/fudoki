from __future__ import annotations

import json
from pathlib import Path

from ingestion.fiscal import manifest, unit_checks
from ingestion.fiscal.convert import coverage_peers, recheck_store_path
from ingestion.lib import (coverage_checks, digit_recheck, node_tables, note_drop_checks,
                           source_inconsistencies, tree_checks)

MATCH, MISMATCH, NOT_APPLICABLE = '一致', '不一致', '対象外'


def verify_sums(document: dict, locate, directory: Path | None = None) -> list[dict]:
    selection = manifest.selection_for(document)
    conversions = {conversion['id']: conversion for conversion in document['conversions']}
    formats = {conversion['id']: {item['format'] for item in manifest.resolved_inputs(document, conversion, selection)}
               for conversion in document['conversions']}
    results = []
    for table in document['tables']:
        if formats[table['conversion_id']] == {'csv'}:
            results.append({'table_id': table['table_id'], 'status': NOT_APPLICABLE,
                            'reason': 'CSVは変換時の全セル保持検査で確認する',
                            'counts': {}, 'checks': [], 'results': []})
            continue
        pair = locate(table)
        nodes, amounts = node_tables.read_rows(pair['nodes']), node_tables.read_rows(pair['amounts'])
        checked = tree_checks.check_tree(nodes, amounts, document['target']['document_kind'],
                                         source_inconsistencies.declared_for(document, table['table_id']))
        passed = (checked['passed'] and not table['unread_amount_count'] and not table['unresolved_parent_count'])
        unit = unit_checks.check_table(
            nodes, amounts, document_kind=document['target']['document_kind'], account=table.get('account'),
            partial=bool(conversions[table['conversion_id']]['options'].get('partial')),
            statement_kind=conversions[table['conversion_id']].get('statement_kind', 'ordinary'),
            direction=document['direction'],
            scope=unit_checks.find_scope(directory, table['table_id'], node_tables.COVERAGE_SIDECAR_SUFFIX))
        item = {'table_id': table['table_id'], 'status': MATCH if passed and not unit['stopped'] else MISMATCH,
                'counts': checked['counts'], 'issues': checked['issues'], 'checks': [],
                'results': checked['results'],
                'note_drop': note_drop_checks.check_note_drop(nodes, amounts, document['target']['document_kind']),
                'units': {key: unit.get(key) for key in ('status', 'kan_sum', 'printed_total', 'sum_matches', 'digits_ok',
                                                          'printed_totals', 'partial', 'subject_check')}}
        if unit['stopped']:
            item['reason'] = f'単位の確かめで止まった: {unit_checks.describe(unit)}'
        results.append(item)
    return results


def candidate_locator(directory: Path):
    by_sha = {manifest.sha_file(path): path for path in directory.rglob('*.parquet') if not path.is_symlink()}

    def locate(table: dict):
        found = {}
        for kind, reference in manifest.table_references(table).items():
            if reference['object']['sha256'] not in by_sha:
                raise FileNotFoundError(f'Candidate Parquet missing: {table["table_id"]}')
            found[kind] = by_sha[reference['object']['sha256']]
        return found if 'nodes' in table else found[None]
    return locate


def verify_coverage(document: dict, locate, directory, recheck=None) -> dict:
    outcome = {}
    adopted = {}
    for table in document['tables']:
        if 'nodes' in table and directory is not None:
            try:
                pair = locate(table)
                adopted[table['table_id']] = node_tables.NodeTables(
                    node_tables.read_rows(pair['nodes']), node_tables.read_rows(pair['amounts']))
            except Exception as error:
                outcome[table['table_id']] = {'status': MISMATCH, 'reason': str(error) or type(error).__name__}
    peers = coverage_peers(document, adopted)
    if recheck is None:
        recheck = digit_recheck.Recheck.from_store(recheck_store_path(document), ask_missing=False)
    conversions = {c['id']: c for c in document['conversions']}
    for table in document['tables']:
        if 'nodes' not in table or directory is None or table['table_id'] in outcome:
            continue
        sidecars = sorted(directory.rglob(table['table_id'] + node_tables.COVERAGE_SIDECAR_SUFFIX))
        if not sidecars:
            outcome[table['table_id']] = {'status': NOT_APPLICABLE, 'reason': '網羅検査の対象範囲がない'}
            continue
        try:
            scope = json.loads(sidecars[0].read_text())
            inputs = manifest.resolved_inputs(document, conversions[table['conversion_id']])
            text_only = all(item['format'] == 'pdf' and item.get('pdf_type') == 'text' for item in inputs)
            result = coverage_checks.check_digit_coverage(
                scope['words'], peers[table['table_id']], control_tables=[adopted[table['table_id']]],
                exclusions=scope.get('excluded_regions', ()),
                amount_columns=scope.get('amount_columns', ()), recheck=recheck if text_only else None)
            jev = {k: v for k, v in (result['jev'] or {}).items() if k != 'answers'}
            outcome[table['table_id']] = {'status': MATCH if result['passed'] else MISMATCH,
                                          'counts': result['counts'],
                                          'uncovered': result['uncovered'][:10],
                                          'reported': result['reported'][:10],
                                          'bands_from': result['bands_from'],
                                          'exclusions': result['exclusions'],
                                          'jev': jev,
                                          'elapsed': result['elapsed']}
        except Exception as error:
            outcome[table['table_id']] = {'status': MISMATCH, 'reason': str(error) or type(error).__name__}
    return outcome


def verify_report(path: Path, document: dict, results: list[dict], output: Path) -> dict:
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps({'manifest': str(path), 'target': document['target'], 'direction': document['direction'],
                                  'tables': results}, ensure_ascii=False, indent=1, default=str) + '\n')
    return {'manifest': str(path), 'output': str(output),
            'tables': {item['table_id']: {'status': item['status'], **item['counts'],
                                          **({'units': item['units']['status']} if item.get('units') else {})}
                       for item in results}}
