from __future__ import annotations

from copy import deepcopy
import importlib.util
import json
from pathlib import Path

import duckdb

from ingestion.fiscal import conservation, manifest, unit_checks
from ingestion.fiscal.storage import fetch_ocr
from ingestion.generic.patterns import quirk
from ingestion.lib import (cut_name_checks, digit_recheck, mixed_name_checks, node_tables,
                           note_drop_checks, source_inconsistencies, tree_checks)


def inspect_table(path: Path, metadata: dict | None = None) -> int:
    with duckdb.connect() as con:
        count = con.execute('select count(*) from read_parquet(?, hive_partitioning=false)', [str(path)]).fetchone()[0]
        columns = con.execute('describe select * from read_parquet(?, hive_partitioning=false)', [str(path)]).fetchall()
    if len({row[0] for row in columns}) != len(columns):
        raise ValueError('Duplicate Parquet column')
    if metadata is not None:
        manifest.validate_metadata(metadata, [row[0] for row in columns])
    return count


def reference(path: Path, metadata: dict | None = None) -> dict:
    count = inspect_table(path, metadata)
    if count == 0:
        raise ValueError('Empty output is not supported')
    return {'object': {'file': path.name, 'sha256': manifest.sha_file(path), 'bytes': path.stat().st_size},
            'row_count': count}


def table_receipt(conversion: dict, table_id: str, path: Path, metadata: dict | None = None) -> dict:
    return {'table_id': table_id, 'conversion_id': conversion['id'], **reference(path, metadata),
            **({} if metadata is None else {'metadata': deepcopy(metadata)})}


def pdf_account(document: dict, conversion: dict, nodes: list[dict]) -> str:
    inputs = manifest.resolved_inputs(document, conversion)
    accounts = {scope['account'] for item in inputs for scope in item['scope']}
    account = conversion['options'].get('account')
    if account is None and len(accounts) == 1:
        account = next(iter(accounts))
    if account is None:
        pages = {node['physical_page'] for node in nodes if node['physical_page'] is not None}
        matches = {scope['account'] for item in inputs for scope in item['scope']
                   if pages and pages <= {p for first, last in scope.get('pages', [])
                                          for p in range(first, last + 1)}}
        if len(matches) == 1:
            account = next(iter(matches))
    if account not in accounts:
        raise ValueError('PDF table needs one account from selected input scopes')
    return account


def unit_gate(document: dict, conversion: dict, table_id: str, tables: node_tables.NodeTables,
              scope: dict | None = None) -> dict:
    result = unit_checks.check_table(
        tables.nodes, tables.amounts, document_kind=document['target']['document_kind'],
        account=pdf_account(document, conversion, tables.nodes),
        partial=bool(conversion['options'].get('partial')), scope=scope,
        statement_kind=conversion.get('statement_kind', 'ordinary'), direction=document['direction'],
        rounded=quirk(conversion['options'].get('workflow'), 'rounded_items'))
    if result['stopped']:
        raise ValueError(f'Unit check failed: {table_id}: {unit_checks.describe(result)}')
    return result


def complete_subject_rows(rows: list[dict], siblings: list[list[dict]]) -> list[dict]:
    columns = list(rows[0]) if rows else []
    additions = [{c: row.get(c) if c.startswith(('款_', '項_', '目_')) else None for c in columns}
                 for sibling in siblings for row in sibling]
    return [*rows, *additions]


def node_receipt(document: dict, conversion: dict, table_id: str, tables: node_tables.NodeTables,
                 output: Path, *, notes: list[str] | None = None, migrated: bool = True) -> tuple[dict, dict]:
    account = pdf_account(document, conversion, tables.nodes)
    paths = node_tables.write_tables(output, table_id, tables, document['target']['document_kind'],
                                     source_inconsistencies.declared_for(document, table_id))
    receipt = {'table_id': table_id, 'conversion_id': conversion['id'],
               'account': account, **({'division': conversion['options']['division']}
                                      if conversion['options'].get('division') else {}),
               'notes': [*(notes or []), *([node_tables.MIGRATION_NOTE] if migrated else [])],
               'unread_amount_count': tables.unread_amount_count,
               'unresolved_parent_count': tables.unresolved_parent_count}
    for kind, path in paths.items():
        receipt[kind] = reference(path)
    return receipt, paths


def recheck_store_path(document: dict) -> Path:
    path = manifest.manifest_path(document['target'], document['direction'])
    return path.with_name(path.stem + digit_recheck.STORE_SUFFIX)


def coverage_peers(document: dict, converted: dict) -> dict:
    groups, origins = {}, {}
    for conversion in document['conversions']:
        identifiers = [item['table_id'] for item in conversion['expected_tables']
                       if item['table_id'] in converted]
        if not identifiers:
            continue
        inputs = conversion['inputs']
        if len(inputs) != 1:
            raise ValueError('Coverage requires an unambiguous original for each table')
        origin = inputs[0]['sha256']
        for ident in identifiers:
            origins[ident] = origin
            groups.setdefault(origin, []).append(converted[ident])
    pooled = {origin: node_tables.combine_coverage_tables(items) for origin, items in groups.items()}
    return {ident: pooled[origin] for ident, origin in origins.items()}


def warn_note_drop(document: dict, ident: str, nodes: list[dict], amounts: list[dict]) -> None:
    target = document['target']
    name = f'{target.get("jurisdiction")}/{target.get("fiscal_year")} {ident}'
    for item in note_drop_checks.check_note_drop(nodes, amounts, target['document_kind']):
        conservation.warn('注記の検査', f'{name}: {note_drop_checks.describe(item)}')


def convert(path: Path, local_files: dict[str, str], output: Path, *, remote: bool = False,
            conversion_ids: list[str] | None = None, persist_answers: bool = True, ask_answers: bool = True) -> dict:
    declared = manifest.read(path)
    chosen = {conversion['id'] for conversion in declared['conversions']}
    if conversion_ids is not None:
        if not conversion_ids or not set(conversion_ids) <= chosen:
            raise ValueError('Unknown or empty conversion selection')
        chosen = set(conversion_ids)
    document = {**declared, 'conversions': [c for c in declared['conversions'] if c['id'] in chosen], 'tables': []}
    selection = manifest.selection_for(document)
    before = manifest.fingerprints(document)
    output.mkdir(parents=True, exist_ok=False)
    outputs = {}
    tables = []
    pending_pdf = []
    pending_direct = []
    coverage_failures = []
    sidecars = {}
    unit_failures = []
    name_failures = []
    unit_results = {}
    adopted = {}
    checked_pdf = []
    direct = {}
    direct_notes = {}
    sourced = {}
    for conversion in document['conversions']:
        inputs = manifest.resolved_inputs(document, conversion, selection)
        for item in inputs:
            source = Path(local_files[item['sha256']])
            if manifest.sha_file(source) != item['sha256']:
                raise ValueError('Supplied original differs from the selected byte identity')
            item['path'] = source
            item['target'] = document['target']
            item['direction'] = document['direction']
            item['ocr'] = [{'id': ocr['id'], 'request': ocr['request'], 'sha256': ocr.get('sha256'),
                            'path': fetch_ocr(document, ocr, remote=remote)}
                           for ocr in conversion.get('ocr_inputs', []) if ocr['origin_sha256'] == item['sha256']]
        sourced[conversion['id']] = inputs
        code = manifest.code_path(conversion['converter'])
        spec = importlib.util.spec_from_file_location('ingestion_converter_' + conversion['id'], code)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        destination = output
        if {item['format'] for item in inputs} == {'pdf'}:
            destination = output / conversion['id']
            destination.mkdir()
        generated = module.convert(inputs, destination, conversion['options'])
        expected = {item['table_id'] for item in conversion['expected_tables']}
        if not isinstance(generated, dict) or not expected <= set(generated):
            raise ValueError('Converter did not produce all its declared tables')
        generated = {ident: generated[ident] for ident in generated if ident in expected}
        prepared = {}
        descriptors = {ident: value for ident, value in generated.items()
                       if isinstance(value, dict) and 'node_tables' in value}
        for value in descriptors.values():
            if set(value) - {'node_tables', 'notes'} or not isinstance(value['node_tables'], node_tables.NodeTables):
                raise ValueError('Node converter descriptor requires node_tables and optional notes only')
        if descriptors:
            name_failures.extend(cut_name_checks.check_names(document, conversion, node_tables.combine_coverage_tables(
                [value['node_tables'] for value in descriptors.values()])))
        for ident, value in descriptors.items():
            mixed_name_checks.check_names(document, ident, value['node_tables'].nodes)
            unit_results[ident] = unit_gate(document, conversion, ident, value['node_tables'])
            receipt, pair = node_receipt(document, conversion, ident, value['node_tables'], destination,
                                         notes=list(value.get('notes', [])), migrated=False)
            warn_note_drop(document, ident, value['node_tables'].nodes, value['node_tables'].amounts)
            outputs[ident] = pair
            tables.append(receipt)
        generated = {ident: value for ident, value in generated.items() if ident not in descriptors}
        for ident, file in generated.items():
            metadata = None
            if isinstance(file, dict) and {'nodes', 'amounts'} <= set(file) <= {'nodes', 'amounts', 'notes'}:
                pair = {kind: Path(file[kind]) for kind in ('nodes', 'amounts')}
                direct_notes[ident] = [str(note) for note in file.get('notes', [])]
                for item in pair.values():
                    if not item.resolve().is_relative_to(output.resolve()) or item.is_symlink():
                        raise ValueError('Converter output is outside the candidate directory')
                direct[ident] = (pair, pair['nodes'].with_name(f'{ident}.parquet'))
                prepared[ident] = (direct[ident][1], None)
                continue
            if isinstance(file, dict):
                if 'path' not in file or set(file).difference({'path', 'metadata'}):
                    raise ValueError('Converter table descriptor requires path and optional metadata only')
                metadata = file.get('metadata')
                if 'metadata' in file and metadata is None:
                    raise ValueError('Converter metadata must be an object')
                file = file['path']
            file = Path(file)
            if not file.resolve().is_relative_to(output.resolve()) or file.is_symlink():
                raise ValueError('Converter output is outside the candidate directory')
            prepared[ident] = (file, metadata)
        if {item['format'] for item in inputs} == {'pdf'}:
            for ident, (file, metadata) in prepared.items():
                if ident in direct:
                    pair = direct[ident][0]
                    inspect_table(pair['nodes']), inspect_table(pair['amounts'])
                    built = node_tables.NodeTables(node_tables.read_rows(pair['nodes']),
                                                   node_tables.read_rows(pair['amounts']))
                    pending_direct.append((conversion, ident, built, file))
                    continue
                inspect_table(file, metadata)
                rows = node_tables.read_rows(file)
                account = pdf_account(document, conversion, node_tables.migrate_rows(rows, metadata or {}).nodes)
                pending_pdf.append((conversion, ident, rows, metadata, account, file))
        else:
            for ident, (file, metadata) in prepared.items():
                outputs[ident] = file
                tables.append(table_receipt(conversion, ident, file, metadata))
    completed_by_id = {}
    for conversion, ident, rows, metadata, account, file in pending_pdf:
        siblings = [other_rows for _, other_ident, other_rows, _, other_account, _ in pending_pdf
                    if other_ident != ident and other_account == account]
        rows = complete_subject_rows(rows, siblings)
        completed_by_id[ident] = rows
        sidecar = node_tables.coverage_sidecar(file)
        if sidecar.exists():
            scope = json.loads(sidecar.read_text())
            scope['excluded_regions'] = [*scope.get('excluded_regions', ()),
                                         *node_tables.quantity_regions(rows, metadata or {})]
            sidecar.write_text(json.dumps(scope, ensure_ascii=False) + '\n')
        migrated = node_tables.migrate_rows(rows, metadata or {})
        checked = tree_checks.check_tree(migrated.nodes, migrated.amounts, document['target']['document_kind'],
                                         source_inconsistencies.declared_for(document, ident))
        if (not migrated.nodes or not migrated.amounts or migrated.issues or migrated.unread_amount_count
                or migrated.unresolved_parent_count or not checked['passed']):
            raise ValueError(f'Table failed node migration or the tree check: {ident}: {migrated.issues[:5]}; '
                             f'unread={migrated.unread_amount_count}; unresolved={migrated.unresolved_parent_count}; '
                             f'{checked["counts"]}')
        adopted[ident] = migrated
        checked_pdf.append((conversion, ident, migrated, metadata, file))
    for conversion, ident, built, file in pending_direct:
        checked = tree_checks.check_tree(built.nodes, built.amounts, document['target']['document_kind'],
                                         source_inconsistencies.declared_for(document, ident))
        if not built.nodes or not built.amounts or not checked['passed']:
            mismatched = [{k: r[k] for k in ('parent_node_key', 'axis_header', 'header_path', 'parent_amount', 'child_sum')}
                          | {k: node.get(k) for k in ('physical_page', 'code_text', 'name_text')}
                          for r in checked.get('results', []) if r['status'] == '不一致'
                          for node in [next((n for n in built.nodes if n['node_key'] == r['parent_node_key']), {})]]
            raise ValueError(f'Table failed the tree check: {ident}: {checked["counts"]}; '
                             f'{len(checked["issues"])} issues: {checked["issues"][:5]}; mismatched: {mismatched[:5]}')
        completed_by_id[ident] = []
        adopted[ident] = built
        checked_pdf.append((conversion, ident, built, None, file))
    peers = coverage_peers(document, adopted)
    raw_by_id = completed_by_id
    for _, ident, migrated, _, file in checked_pdf:
        adopted[ident] = node_tables.with_annotations(file, migrated, raw_rows=raw_by_id[ident], adopted=peers[ident])
    for _, ident, *_ in checked_pdf:
        warn_note_drop(document, ident, adopted[ident].nodes, adopted[ident].amounts)
    peers = coverage_peers(document, adopted)
    for _, ident, *_ in checked_pdf:
        mixed_name_checks.check_names(document, ident, peers[ident].nodes)
    for conversion, ident, _, _, file in checked_pdf:
        dropped = []
        if all(item['format'] == 'pdf' for item in manifest.resolved_inputs(document, conversion, selection)):
            sidecar, dropped = conservation.write_text_conservation(
                file, sourced[conversion['id']], conversion, peers[ident], source_inconsistencies.declared_for(document, ident))
            if sidecar is not None:
                sidecars[ident] = sidecar
        name_failures.extend(cut_name_checks.check_names(document, conversion, peers[ident], dropped))
    if name_failures:
        raise ValueError('\n'.join(dict.fromkeys(name_failures)))
    store = recheck_store_path(document)
    recheck = digit_recheck.Recheck.from_store(store, ask_missing=ask_answers)
    jev_answers = {}

    def write_answers():
        if not persist_answers:
            return
        if jev_answers:
            rows = digit_recheck.read_store(store) if store.is_file() else []
            merged = digit_recheck.merged_rows(rows, jev_answers)
            if merged or store.is_file():
                digit_recheck.write_store(store, merged)
    for conversion, ident, migrated, metadata, file in checked_pdf:
        migrated = adopted[ident]
        inputs = manifest.resolved_inputs(document, conversion, selection)
        text_only = all(item['format'] == 'pdf' and item.get('pdf_type') == 'text' for item in inputs)
        try:
            node_tables.check_table_coverage(file, peers[ident], require=text_only,
                                             control_tables=[adopted[ident]],
                                             recheck=recheck if text_only else None)
            jev_answers[ident] = recheck.take_used()
        except ValueError as error:
            coverage_failures.append(f'{ident}: {error}')
            if used := recheck.take_used():
                jev_answers[ident] = used
            continue
        except BaseException:
            if used := recheck.take_used():
                jev_answers[ident] = used
            write_answers()
            raise
        scope = unit_checks.read_scope(node_tables.coverage_sidecar(file))
        try:
            unit_results[ident] = unit_gate(document, conversion, ident, migrated, scope)
        except ValueError as error:
            unit_failures.append(str(error))
            continue
        receipt, pair = node_receipt(document, conversion, ident, migrated, output,
                                     notes=direct_notes.get(ident) if ident in direct
                                     else [n['text'] for n in (metadata or {}).get('notes', [])],
                                     migrated=ident not in direct)
        outputs[ident] = pair
        tables.append(receipt)
    write_answers()
    if coverage_failures:
        raise ValueError('Digit coverage failed:\n' + '\n'.join(coverage_failures)
                         + '\nJev recheck: ' + json.dumps(recheck.summary(), ensure_ascii=False))
    if unit_failures:
        raise ValueError('\n'.join(unit_failures))
    result = deepcopy(document)
    result['tables'] = tables
    manifest.validate({key: value for key, value in result.items() if key != 'tables'})
    manifest.validate_tables(result, tables)
    used_originals = {item['sha256'] for conversion in document['conversions'] for item in conversion['inputs']}
    for sha in sorted(used_originals):
        if manifest.sha_file(Path(local_files[sha])) != sha:
            raise ValueError('Supplied original changed during conversion')
    if before != manifest.fingerprints(result):
        raise ValueError('Input conditions changed during conversion')
    candidate = output / 'manifest.json'
    candidate.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    files = {}
    for table in tables:
        for kind, stored in manifest.table_references(table).items():
            output_file = outputs[table['table_id']]
            files[stored['object']['file']] = str(output_file[kind] if kind is not None else output_file)
        if (sidecar := sidecars.get(table['table_id'])) is not None:
            files[f"{table['table_id']}.text-conservation.json"] = str(sidecar)
    return {'status': 'candidate', 'tables': len(tables), 'jev': recheck.summary(), 'files': files,
            'units': {'tables': {ident: item['status'] for ident, item in sorted(unit_results.items())},
                      'counts': unit_checks.summarize(unit_results)},
            'rows': sum(r['row_count'] for t in tables for r in manifest.table_references(t).values()), 'candidate': str(candidate)}
