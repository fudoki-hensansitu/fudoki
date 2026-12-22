"""Count the printed characters of every stored text-PDF table once, without converting, and report what was dropped."""
from __future__ import annotations

import argparse
from collections import Counter
import json
import re
from pathlib import Path

from ingestion.fiscal import manifest, run, storage
from ingestion.lib import node_tables, text_checks, zz_text_checks_main, zz_text_checks_old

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
    return (conversion['converter'] in run.TEXT_CONSERVATION_CONVERTERS and len(inputs) == 1
            and all(item['format'] == 'pdf' and item.get('pdf_type') == 'text' for item in inputs))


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


seen = Counter()
WANTED = {'131172', '131130', '134015', '281000', '131156', '133078', '133086', '131059', '133621'}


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
            versions = {}
            for label, module in (('main', zz_text_checks_main), ('old', zz_text_checks_old), ('new', text_checks)):
                chars, sizes, _ = module.printed_chars(source, conversion['options'], pages)
                versions[label] = (module, chars, sizes)
        except Exception as error:
            errors[conversion['id']] = f'{type(error).__name__}: {error}'
            continue
        plain = {label: [(c.page, c.x, c.y, c.char) for c in chars] for label, (_, chars, _) in versions.items()}
        seen['read'] += 1
        if plain['main'] == plain['old']:
            continue
        rules = conversion['options'].get('name_corrections', ())
        entry = {'same_chars_as_main': plain['main'] == plain['new']}
        runs = {'before_r5': (zz_text_checks_main, versions['old'][1], versions['old'][2]), 'after_r5': versions['old'],
                'before': versions['main'], 'after': versions['new']}
        for label, (module, chars, sizes) in runs.items():
            chars = [module.Char(c.page, c.x, c.y, c.height, c.char, *([c.width] if hasattr(c, 'width') and module is not zz_text_checks_main else [])) for c in chars]
            result = module.conserve(chars, pooled.nodes, pooled.amounts, page_sizes=sizes, corrections=rules, limit=10 ** 6)
            found = summarize(result, pooled)
            entry[label] = [found['text'], found['invented']]
            entry[label + '_lines'] = found['lines'][:3]
            entry[label + '_invented'] = [e['output'] + '<-' + str(e['printed']) for e in found['invented_examples'][:3]]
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
    report['read'] = seen['read']
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, ensure_ascii=False) + '\n')
    return {'counted': len(report['counted']), 'errors': len(report['errors'])}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--shard', default='0/1', help='index/total of the expenditure manifests to count')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    index, total = map(int, args.shard.split('/'))
    paths = [path for number, path in enumerate(sorted(p for p in manifest.paths() if p.stem == 'expenditure' and p.parents[2].name in WANTED))
             if number % total == index]
    print(json.dumps(count(paths, args.output), ensure_ascii=False))


if __name__ == '__main__':
    main()
