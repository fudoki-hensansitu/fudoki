import json, sys
from pathlib import Path
from ingestion.fiscal import manifest, run, storage
from ingestion.generic import repair, runtime
from ingestion.generic.observe import observe
from ingestion.generic.patterns import building
out = []
listed = storage.read_receipts() or {}
for year, pages in ((2023, (146, 147)), (2025, (150, 151, 152, 153))):
    path = Path(f'ingestion/fiscal/jurisdictions/132136/{year}/settlement/expenditure.json')
    document = storage.attach(manifest.read(path), listed)
    c = next(c for c in document['conversions'] if c['id'] == 'general-settlement')
    source = manifest.resolved_inputs(document, c, manifest.selection_for(document))[0]
    pdf = Path(run.original_files(document, remote=True, conversion_ids={c['id']})[source['sha256']])
    for value in ((None, True) if year == 2023 else (None,)):
        workflow = json.loads(json.dumps(c['options']['workflow']))
        workflow['quirks'].pop('glyph_strokes', None)
        if value: workflow['quirks']['glyph_strokes'] = value
        with building(workflow):
            got, _ = repair.repair(pdf, observe(pdf, list(pages)), frozenset())
            for p in got[:2]:
                out.append(f'## {year} {value} p{p.number}') if 1 else ( ' '.join(f'{w.text}@{w.x0:.0f},{w.y0:.0f},{w.x1:.0f}' for w in p.words if w.y0 < 160 and w.x0 < 150))
                0 and out.append('RULES ' + ' '.join(f'{r.x0:.0f},{r.y0:.0f},{r.x1:.0f},{r.y1:.0f}' for r in p.rules if min(r.y0, r.y1) < 170 and r.x0 < 155))
            for logical in runtime.read_layout(got):
                for b in logical.bands:
                    out.append(f'BAND p{b.page} {b.x0:.0f}-{b.x1:.0f} {b.kind} {b.header} rows={[round(r) for r in b.rows][:6]} words={[w.text for w in b.words][:5]}')
Path(sys.argv[2]).write_text('\n'.join(out).encode()[:62000].decode(errors='ignore'))
