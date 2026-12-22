from __future__ import annotations

import json
import sys
from pathlib import Path

from ingestion.fiscal import manifest, run, storage
from ingestion.generic.observe import observe
from ingestion.lib import node_tables, text_checks

ENDS = ('及び', '及', '負担金補助', '負担金、補助', '負担金,補助', '償還金利子', '職員手当', '負担金補助及び交', '使用料', '負担金')


def flat(value) -> str:
    return ''.join(str(value or '').split())


def boxes(page, keep) -> str:
    return ' '.join(f'{flat(w.text)}@{w.x0:.0f},{w.y0:.1f},{w.x1:.0f},{w.y1:.1f}'
                    for w in sorted(page.words, key=lambda w: (round(w.y0), w.x0)) if keep(w) and w.text.strip())


def probe(name: str, listed: dict, cut: list[str], pages: list[str]) -> None:
    path = Path('ingestion/fiscal/jurisdictions') / name / 'expenditure.json'
    document = storage.attach(manifest.read(path), listed)
    selection = manifest.selection_for(document)
    stored = {t['table_id']: node_tables.NodeTables(
        node_tables.read_rows(storage.fetch(t['nodes']['object'], remote=True)),
        node_tables.read_rows(storage.fetch(t['amounts']['object'], remote=True)))
        for t in document['tables'] if 'nodes' in t}
    wanted = [c for c in document['conversions'] if len(c['inputs']) == 1 and c['converter'] in run.TEXT_CONSERVATION_CONVERTERS]
    originals = run.original_files(document, remote=True, conversion_ids={c['id'] for c in wanted})
    for number, conversion in enumerate(wanted):
        source = manifest.resolved_inputs(document, conversion, selection)[0]
        if source['format'] != 'pdf' or source.get('pdf_type') != 'text':
            continue
        pdf = Path(originals[source['sha256']])
        source.update(path=pdf, target=document['target'], direction='expenditure', ocr=[])
        idents = [t['table_id'] for t in conversion['expected_tables'] if t['table_id'] in stored]
        nodes = [n for i in idents for n in stored[i].nodes]
        amounts = [a for i in idents for a in stored[i].amounts]
        for n in [n for n in nodes if '節' in str(n.get('axis_header')) and flat(n['name_text']).endswith(ENDS)][:4]:
            p = n['physical_page']
            for page in observe(pdf, [p, p + 1, p + 2]):
                near = lambda w: (n['x0'] - 25 <= (w.x0 + w.x1) / 2 <= n['x1'] + 60
                                  and (n['y0'] - 14 <= w.y0 if page.number == p else w.y0 < page.height * .3))
                cut.append(f"{name} {idents[0]} {flat(n['name_text'])} n({p},{n['x0']:.0f},{n['y0']:.1f},{n['x1']:.0f},{n['y1']:.1f}) "
                           f"p{page.number} h{page.height:.0f}: {boxes(page, near)[:900]}")
        if number > 1:
            continue
        read = sorted({r['physical_page'] for r in [*nodes, *amounts] if r.get('physical_page')})
        chars, sizes, _ = text_checks.printed_chars(source, conversion['options'], read)
        result = text_checks.conserve(chars, nodes, amounts, page_sizes=sizes,
                                      corrections=conversion['options'].get('name_corrections', ()), limit=10 ** 6)
        with_nodes = [p for p in read if any(n['physical_page'] == p for n in nodes)]
        ranked = sorted(with_nodes, key=lambda p: -result['pages'].get(p, {}).get('dropped', 0))
        pick = [ranked[len(ranked) // 20]] if number == 0 else []
        for page in observe(pdf, pick):
            p = page.number
            pages.append('\n'.join([
                f'## {name} {idents[0]} p{p} {page.width:.0f}x{page.height:.0f} {result["pages"][p]} totals {result["totals"]}',
                'WORDS ' + boxes(page, lambda w: True)[:16000],
                'NODES ' + ' '.join(f"{n['axis_header']}/{n.get('level_header') or ''}/{flat(n['code_text'])}/{flat(n['name_text'])}/{flat(n.get('department_text'))}"
                                    f"@{n['x0']:.0f},{n['y0']:.1f},{n['x1']:.0f},{n['y1']:.1f}" for n in nodes if n['physical_page'] == p and n['x0'] is not None)[:9000],
                'DROPPED ' + ' | '.join(f"{d['y']}:{d['text']}" for d in result['dropped_examples'] if d['page'] == p)[:3500],
                'INVENTED ' + ' | '.join(f"{d['output']}<-{d['printed']}" for d in result['invented_examples'] if d['page'] == p)[:1500]]))


def main() -> None:
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    listed = storage.read_receipts() or {}
    cut, pages = [], []
    for name in sys.argv[2].split():
        try:
            probe(name, listed, cut, pages)
        except Exception as error:
            pages.append(f'## {name}: {type(error).__name__}: {error}')
    for label, rows in (('cut', cut), ('page', pages)):
        chunk, number = '', 0
        for row in rows:
            if chunk and len((chunk + row).encode()) > 60000:
                (folder / f'{label}{number}.txt').write_text(chunk)
                chunk, number = '', number + 1
            chunk += row + '\n'
        if chunk:
            (folder / f'{label}{number}.txt').write_text(chunk.encode()[:64000].decode(errors='ignore'))


if __name__ == '__main__':
    main()
