from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

from ingestion.generic.patterns import load as load_pattern
from ingestion.lib import node_tables, ocr_lookalikes, text_checks

OCR_READING_CONVERTERS = frozenset({'fiscal/layouts/generic_scan/convert.py'})
STATEMENT_READING_CONVERTERS = frozenset({'fiscal/layouts/settlement_statement/convert.py'})


def conservation_reading(converter: str, source: dict) -> str:
    if converter in STATEMENT_READING_CONVERTERS:
        return 'statement'
    if converter in OCR_READING_CONVERTERS or source.get('pdf_type') == 'scan':
        return 'ocr'
    return 'text'


TEXT_CONSERVATION_SUFFIX = '.text-conservation.json'


def write_text_conservation(file: Path, inputs: list[dict], conversion: dict, tables, declared: list[dict] = ()) -> tuple[Path | None, list[dict]]:
    target = node_tables.coverage_sidecar(file).with_name(Path(file).stem + TEXT_CONSERVATION_SUFFIX)
    if len(inputs) != 1:
        return None, []
    started = time.perf_counter()
    try:
        sidecar = node_tables.coverage_sidecar(file)
        scope = json.loads(sidecar.read_text()) if sidecar.exists() else {}
        read_pages = {row.get('physical_page') for row in [*tables.nodes, *tables.amounts]} - {None}
        read_pages |= {word['page'] for word in scope.get('words', ()) if word.get('page') is not None}
        reading = conservation_reading(conversion['converter'], inputs[0])
        chars, sizes, ocr_pages = text_checks.printed_chars(inputs[0], conversion['options'], sorted(read_pages), reading)
        workflow = conversion['options'].get('workflow') or {}
        staff = load_pattern('quirks', 'staff_counts') if any(
            'staff_counts' in ((axis or {}).get('quirks') or {})
            for axis in (workflow.get('hierarchy') or {}).get('breakdown', {}).values()) else None
        result = text_checks.conserve(
            chars, tables.nodes, tables.amounts, page_sizes=sizes, regions=scope.get('excluded_regions', ()),
            corrections=[rule for rule in conversion['options'].get('name_corrections', ())
                         if reading == 'text' or 'observation_id' not in rule]
                        + (staff.as_corrections(workflow) if staff is not None else []),
            headings=[entry.get('header') or '' for entry in scope.get('amount_columns', ())],
            agreed={kind for entry in declared for kind in entry.get('unread_text', ())},
            respell=lambda page, text: ocr_lookalikes.read_as_printed(text) if page in ocr_pages else text)
        result['ocr_pages'] = ocr_pages
        result['reading'] = reading
    except Exception as error:
        result = {'error': f'{type(error).__name__}: {error}'}
    result['seconds'] = time.perf_counter() - started
    dropped_lines = result.pop('dropped_lines', [])
    try:
        target.write_text(json.dumps(result, ensure_ascii=False, default=str) + '\n')
    except OSError as error:
        print(f'文字の検査の結果を書けなかった: {target}: {error}', file=sys.stderr)
    warn_text_conservation(inputs[0].get('target', {}), Path(file).stem, result)
    return (target if target.is_file() else None), dropped_lines


def warn_text_conservation(target: dict, table_id: str, result: dict) -> None:
    name = f'{target.get("jurisdiction")}/{target.get("fiscal_year")} {table_id}'
    if 'error' in result:
        line = f'{name}: 数えられなかった（{result["error"][:200]}）'
    else:
        dropped, invented = result['totals']['dropped'], result['totals']['invented']
        if not dropped and not invented:
            return
        examples = '、'.join(item['text'][:20] for item in result['dropped_examples'][:5])
        line = f'{name}: 取りこぼし {dropped} 文字・作った {invented} 文字' + (f'（例: {examples}）' if examples else '')
    warn('文字の検査', line)


def warn(title: str, line: str) -> None:
    if os.environ.get('GITHUB_ACTIONS') == 'true':
        print(f'::warning title={title}::{line}', file=sys.stderr, flush=True)
        if summary := os.environ.get('GITHUB_STEP_SUMMARY'):
            try:
                with open(summary, 'a') as stream:
                    stream.write(f'- {title} {line}\n')
            except OSError:
                pass
    else:
        print(f'{title} {line}', file=sys.stderr, flush=True)
