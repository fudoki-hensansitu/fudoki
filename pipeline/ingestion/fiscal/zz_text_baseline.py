"""Count the printed characters of every stored text-PDF table once, without converting, and report what was dropped."""
from __future__ import annotations

import argparse
from collections import Counter
import json
import re
from pathlib import Path

from ingestion.fiscal import manifest, run, storage
from ingestion.lib import node_tables, text_checks, zz_text_checks_old

NUMBER_LINE = re.compile(r'[0-9,.△▲\-−()（）計合%％]*')
FUNDING = ('国庫支出金', '都支出金', '道支出金', '府支出金', '県支出金', '国都支出金', '国支出金', '地方債', '特定財源',
           '一般財源', '財源内訳', '繰入金', '諸収入', '財産収入', '財産運用収入', '財産売払収入', '受託事業収入',
           '貸付金元利収入', '国庫負担金', '国庫補助金', '都負担金', '都補助金', '寄附金', '市債', '区債', '町債', '村債')
YEARS = re.compile(r'(令和|平成)?[0-9元]+年度?|[0-9]{4}')


def kind_of(line: str) -> str:
    if NUMBER_LINE.fullmatch(line):
        return 'numbers'
    if any(word in line for word in FUNDING):
        return 'funding'
    rest = YEARS.sub('', line)
    for word in sorted((*text_checks.HEADING_WORDS, '増', 'の'), key=len, reverse=True):
        rest = rest.replace(word, '')
    return 'text' if re.sub(r'[0-9,.△▲\-−()（）%％]', '', rest) else 'headings'


def eligible(document: dict, conversion: dict, selection) -> bool:
    inputs = manifest.resolved_inputs(document, conversion, selection)
    kind = 'scan' if conversion['converter'] == run.SCAN_CONSERVATION_CONVERTER else 'text'
    return ((kind == 'scan' or conversion['converter'] in run.TEXT_CONSERVATION_CONVERTERS) and len(inputs) == 1
            and all(item['format'] == 'pdf' and item.get('pdf_type') == kind for item in inputs))


def summarize(result: dict, tables: node_tables.NodeTables) -> dict:
    with_outputs = {row.get('physical_page') for row in [*tables.nodes, *tables.amounts]}
    text, sizes, empty = Counter(), Counter(), set()
    for item in result['dropped_examples']:
        if item['page'] not in with_outputs:
            empty.add(item['page'])
            continue
        kind = kind_of(item['text'])
        sizes[kind] += len(item['text'])
        if kind == 'text':
            text[item['text']] += 1
    return {'text': sizes['text'], 'numbers': sizes['numbers'], 'funding': sizes['funding'], 'headings': sizes['headings'],
            'empty_pages': len(empty), 'invented': result['totals']['invented'], 'chars': result['totals']['chars'],
            'lines': [[line, count] for line, count in sorted(text.items(), key=lambda item: -len(item[0]) * item[1])[:12]],
            'invented_examples': result['invented_examples'][:5]}


def count_manifest(path: Path, listed: dict[str, dict]) -> dict:
    document = storage.attach(manifest.read(path), listed)
    selection = manifest.selection_for(document)
    tables = {table['table_id']: table for table in document['tables'] if 'nodes' in table}
    counted, errors = {}, {}
    wanted = [conversion for conversion in document['conversions'] if eligible(document, conversion, selection)
              and any(item['table_id'] in tables for item in conversion['expected_tables'])]
    if not wanted:
        return {'counted': counted, 'errors': errors}
    stored = {ident: node_tables.NodeTables(
        node_tables.read_rows(storage.fetch(table['nodes']['object'], remote=True)),
        node_tables.read_rows(storage.fetch(table['amounts']['object'], remote=True)))
        for ident, table in tables.items()}
    single = {**document, 'conversions': [c for c in document['conversions'] if len(c['inputs']) == 1]}
    peers = run.coverage_peers(single, stored)
    originals = run.original_files(document, remote=True, conversion_ids={c['id'] for c in wanted})
    for conversion in wanted:
        identifiers = [item['table_id'] for item in conversion['expected_tables'] if item['table_id'] in tables]
        try:
            source = manifest.resolved_inputs(document, conversion, selection)[0]
            source.update(path=Path(originals[source['sha256']]), target=document['target'],
                          direction=document['direction'], ocr=[{'id': ocr['id'], 'request': ocr['request'], 'sha256': ocr.get('sha256'),
                                'path': run.fetch_ocr(document, ocr, remote=True) if source.get('pdf_type') == 'scan' else None} for ocr in conversion.get('ocr_inputs', [])
                                                                if ocr['origin_sha256'] == source['sha256']])
            pooled = peers[identifiers[0]]
            pages = sorted({row.get('physical_page') for ident in identifiers
                            for row in [*stored[ident].nodes, *stored[ident].amounts]} - {None})
            chars, sizes, _ = text_checks.printed_chars(source, conversion['options'], pages)
        except Exception as error:
            errors[conversion['id']] = f'{type(error).__name__}: {error}'
            continue
        rules = [r for r in conversion['options'].get('name_corrections', ())
                 if source.get('pdf_type') != 'scan' or 'observation_id' not in r]
        result = text_checks.conserve(chars, pooled.nodes, pooled.amounts, page_sizes=sizes,
                                      corrections=rules, limit=10 ** 6)
        entry = summarize(result, pooled)
        before = zz_text_checks_old.conserve(
            [zz_text_checks_old.Char(c.page, c.x, c.y, c.height, c.char) for c in chars], pooled.nodes, pooled.amounts,
            page_sizes=sizes, corrections=rules, limit=10 ** 6)
        old = summarize(before, pooled)
        kept = Counter(item['text'] for item in result['dropped_examples'])
        gone = Counter(item['text'] for item in before['dropped_examples'] if kind_of(item['text']) == 'text')
        gone.subtract(kept)
        fresh = Counter(item['text'] for item in result['dropped_examples'] if kind_of(item['text']) == 'text')
        fresh.subtract(Counter(item['text'] for item in before['dropped_examples']))
        top = lambda counter: [[line, count] for line, count in sorted(
            counter.items(), key=lambda item: -len(item[0]) * item[1])[:14] if count > 0]
        entry.update(old_text=old['text'], old_invented=old['invented'], rules=result['totals']['rules'],
                     by_kind=result['totals']['by_kind'], gone=top(gone), fresh=top(fresh))
        cells, by_page, prose = Counter(), {}, set()
        original = text_checks._funding_chars

        def spy(line, column):
            found = original(line, column)
            run = []
            for char in [*line, None]:
                if char in found and (not run or char.x - run[-1].x <= 2 * max(char.height, 4.)):
                    run.append(char)
                    continue
                text = ''.join(c.char for c in run)
                if text and kind_of(text) == 'text':
                    by_page.setdefault(run[0].page, Counter())[text] += 1
                run = [char] if char in found else []
            prose.update(c.page for c in found if c.char in '、。')
            return found
        text_checks._funding_chars = spy
        try:
            text_checks.conserve(chars, pooled.nodes, pooled.amounts, page_sizes=sizes, corrections=rules, limit=10 ** 6)
        finally:
            text_checks._funding_chars = original
        for page, texts in by_page.items():
            if page not in prose:
                cells.update(texts)
        audit = {'_funding_columns': [[line, count] for line, count in sorted(cells.items(), key=lambda i: -len(i[0]) * i[1])[:40]]}
        entry['audit'] = audit
        entry['scan'] = source.get('pdf_type') == 'scan'
        counted[storage.receipt_id(document, ','.join(identifiers))] = entry
    return {'counted': counted, 'errors': errors}


def count(paths: list[Path], output: Path) -> dict:
    listed = storage.read_receipts() or {}
    report = {'counted': {}, 'errors': {}}
    for path in paths:
        try:
            found = count_manifest(path, listed)
        except Exception as error:
            report['errors'][str(path)] = f'{type(error).__name__}: {error}'
            continue
        report['counted'].update(found['counted'])
        report['errors'].update({f'{path}#{ident}': reason for ident, reason in found['errors'].items()})
        print(json.dumps({'manifest': str(path), 'counted': len(found['counted']), 'errors': len(found['errors'])},
                         ensure_ascii=False), flush=True)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, ensure_ascii=False) + '\n')
    return {'counted': len(report['counted']), 'errors': len(report['errors'])}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--shard', default='0/1', help='index/total of the expenditure manifests to count')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    index, total = map(int, args.shard.split('/'))
    paths = [path for number, path in enumerate(sorted(p for p in manifest.paths() if p.stem == 'expenditure'))
             if number % total == index]
    print(json.dumps(count(paths, args.output), ensure_ascii=False))


if __name__ == '__main__':
    main()
