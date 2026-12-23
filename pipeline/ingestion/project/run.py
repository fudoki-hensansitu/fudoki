from __future__ import annotations

import dataclasses
import hashlib
import importlib
import json
import os
from concurrent.futures import ProcessPoolExecutor
from functools import cache
from itertools import repeat
from pathlib import Path

from ingestion.fiscal.storage import fetch, object_path
from ingestion.lib import imports, poppler
from ingestion.paths import CACHE, PIPELINE
from ingestion.project import sheet

HERE = Path(__file__).parent
JURISDICTIONS = HERE / 'jurisdictions'
SELECTIONS = HERE.parents[1] / 'source_selection'
READINGS = CACHE / 'project'
PAGE_TEXTS = CACHE / 'source-page-text'
SHEET = PIPELINE / 'ingestion/project/sheet/__init__.py'
OCR_WORDS = PIPELINE / 'ingestion/project/sheet/ocr_words.py'
PAGE_TEXT = PIPELINE / 'source_text/layout.py'
LAYOUTS = PIPELINE / 'ingestion/project/layouts'
READING_ONLY = frozenset({OCR_WORDS, PIPELINE / 'ingestion/project/sheet/ocr.py', PAGE_TEXT, *LAYOUTS.glob('*.py')})


def declaration(jurisdiction: str) -> Path:
    return JURISDICTIONS / f'{jurisdiction}.json'


def origins() -> dict:
    return {'sheets': [{'jurisdiction': path.stem, **entry} for path in sorted(JURISDICTIONS.glob('*.json'))
                       for entry in json.loads(path.read_text(encoding='utf-8'))]}


def sheet_sources(declared: list[dict], selections: Path = SELECTIONS) -> list[dict]:
    out = []
    for entry in declared:
        selection = json.loads((selections / f'{entry["jurisdiction"]}.json').read_text(encoding='utf-8'))
        for item in selection.get('evaluation_selections', []):
            archive = item.get('archive')
            year = item['target']['fiscal_year']
            if not archive or ('years' in entry and year not in entry['years']):
                continue
            candidate = next(c for c in item['candidates'] if c['id'] == archive['candidate_id'])
            for stored in archive['files']:
                url = stored.get('final_url') or next(
                    f['download_url'] for f in candidate['files'] if f['sha256'] == stored['sha256'])
                out.append({'jurisdiction': entry['jurisdiction'], 'fiscal_year': year,
                            **({'layout': entry['layout']} if 'layout' in entry else {}),
                            **({'workflow': entry['workflow']} if 'workflow' in entry else {}),
                            **({'ocr': entry['ocr'].get('observations', {}).get(stored['sha256'])} if 'ocr' in entry else {}),
                            'directions': entry.get('directions', {}),
                            'title': candidate['title'], 'landing_url': candidate['landing_url'], 'url': url,
                            'sha256': stored['sha256'], 'reference': {'key': stored['key'], 'sha256': stored['sha256']}})
    return out


def layout(name: str):
    return importlib.import_module(f'ingestion.project.layouts.{name}')


def reading_entries(origin: dict) -> tuple[Path, ...]:
    if 'workflow' not in origin:
        return (LAYOUTS / f'{origin["layout"]}.py',)
    return (SHEET, OCR_WORDS) if 'ocr' in origin else (SHEET,)


@cache
def code(entries: tuple[Path, ...]) -> str:
    return imports.fingerprint(imports.closure(entries), poppler.pinned())


def code_fingerprint(origin: dict) -> str:
    digest = hashlib.sha256(code(reading_entries(origin)).encode())
    if (workflow := origin.get('workflow')) is not None:
        digest.update(json.dumps(workflow, ensure_ascii=False, sort_keys=True).encode())
    if origin.get('ocr'):
        digest.update(origin['ocr']['sha256'].encode())
    return digest.hexdigest()[:16]


def reading_cache(origin: dict) -> Path:
    return READINGS / f'{origin["sha256"]}-{origin.get("layout", "sheet")}-{code_fingerprint(origin)}.json'


def read_cached(path: Path, origin: dict, *, remote: bool = False) -> object:
    if 'ocr' in origin and origin['ocr'] is None:
        raise ValueError(f'{origin["jurisdiction"]} {origin["fiscal_year"]} {origin["sha256"][:12]}: OCR の観測が宣言に固定されていない'
                         '（python -m ingestion.project.sheet.ocr で読む）')
    saved = reading_cache(origin)
    if saved.exists():
        return json.loads(saved.read_text(encoding='utf-8'))
    if 'ocr' in origin:
        from ingestion.project.sheet import ocr, ocr_words

        result = sheet.read(path, origin['workflow'], ocr_words.pages(ocr.fetch(origin['sha256'], origin['ocr'], remote=remote)))
    elif 'workflow' in origin:
        result = sheet.read(path, origin['workflow'])
    else:
        result = layout(origin['layout']).read(path)
    data = [dataclasses.asdict(r) for r in result]
    saved.parent.mkdir(parents=True, exist_ok=True)
    temporary = saved.with_name(f'.{saved.name}.{os.getpid()}.tmp')
    temporary.write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')
    os.replace(temporary, saved)
    return data


def page_text_cache(origin: dict) -> Path:
    if 'ocr' in origin:
        return PAGE_TEXTS / f'{origin["sha256"]}-{origin["ocr"]["sha256"][:16]}-{code((PAGE_TEXT, OCR_WORDS))}.json'
    return PAGE_TEXTS / f'{origin["sha256"]}-{code((PAGE_TEXT,))}.json'


def ocr_page_texts(data: bytes) -> list[str]:
    from ingestion.project.sheet import ocr_words
    from source_text.layout import page_text

    pages = ocr_words.pages(data)
    if [p.number for p in pages] != list(range(1, len(pages) + 1)):
        raise ValueError('OCR の観測が全頁を順に持っていない')
    return [page_text(p.width, p.height, [(w.x0, w.y0, w.x1, w.y1, w.text) for w in ocr_words.seamless(p.words)]) for p in pages]


def page_texts_cached(origin: dict) -> list[str]:
    saved = page_text_cache(origin)
    if saved.exists():
        return json.loads(saved.read_text(encoding='utf-8'))
    if 'ocr' in origin:
        from ingestion.project.sheet import ocr

        texts = ocr_page_texts(ocr.fetch(origin['sha256'], origin['ocr']))
    else:
        from source_text.layout import page_texts

        texts = page_texts(object_path(origin['reference']))
    saved.parent.mkdir(parents=True, exist_ok=True)
    temporary = saved.with_suffix('.tmp')
    temporary.write_text(json.dumps(texts, ensure_ascii=False), encoding='utf-8')
    os.replace(temporary, saved)
    return texts


def has_pages(origin: dict) -> bool:
    return object_path(origin['reference']).suffix.lower() == '.pdf'


def page_text_rows(origins: dict[str, dict]) -> list[tuple]:
    items = sorted((sha256, origin) for sha256, origin in origins.items() if has_pages(origin))
    with ProcessPoolExecutor(max_workers=max(1, min(len(items), os.cpu_count() or 1))) as pool:
        read = list(pool.map(page_texts_cached, [origin for _, origin in items]))
    rows = []
    for (sha256, _), texts in zip(items, read):
        if any(texts):
            rows.extend((sha256, number, text) for number, text in enumerate(texts, start=1))
    return rows


def thousand(value: int | None) -> int | None:
    return None if value is None else value * 1000


def origin_id(origin: dict) -> str:
    return origin['sha256']


def read_origin(origin: dict, remote: bool, page_texts: bool) -> list:
    path = object_path(origin['reference'])
    sheets = read_cached(path if reading_cache(origin).exists() else fetch(origin['reference'], remote=remote),
                         origin, remote=remote)
    if sheets and page_texts and has_pages(origin) and not page_text_cache(origin).exists():
        if 'ocr' in origin:
            from ingestion.project.sheet import ocr

            ocr.fetch(origin['sha256'], origin['ocr'], remote=remote)
        else:
            fetch(origin['reference'], remote=remote)
    return sheets


def load(*, remote: bool = False, jurisdictions: set[str] | None = None, page_texts: bool = True) -> dict[str, list[tuple]]:
    declared = origins()
    if jurisdictions:
        declared = {kind: [o for o in entries if o['jurisdiction'] in jurisdictions] for kind, entries in declared.items()}
    tables: dict[str, list[tuple]] = {name: [] for name in (
        'project_origin', 'project_evaluation_sheet', 'project_evaluation_indicator', 'project_evaluation_indicator_value',
        'project_source_page_text')}
    read_origins: dict[str, dict] = {}
    sources = sheet_sources(declared['sheets'])
    with ProcessPoolExecutor(max_workers=max(1, min(len(sources), os.cpu_count() or 1))) as pool:
        read = list(pool.map(read_origin, sources, repeat(remote), repeat(page_texts)))
    for origin, sheets in zip(sources, read):
        if not sheets:
            continue
        read_origins[origin['sha256']] = origin
        tables['project_origin'].append((origin_id(origin), origin['jurisdiction'], origin['fiscal_year'],
                                            origin['title'], origin['url'], origin['landing_url'], origin['sha256']))
        for item in sheets:
            if 'fiscal_year' in item and item['fiscal_year'] != origin['fiscal_year']:
                raise ValueError(f'評価シートの実施年度が選定と違う: p{item["page"]} {item["fiscal_year"]}')
            budget = item['budget_yen'] if 'budget_yen' in item else thousand(item['budget_thousand'])
            settled = item['settled_yen'] if 'settled_yen' in item else thousand(item['settled_thousand'])
            tables['project_evaluation_sheet'].append((
                origin_id(origin), item['page'], item.get('position', 1), item.get('evaluation_year'), item['name'], item['account'],
                item['kan'], item['kou'], item['moku'], item['jigyo'],
                item.get('kan_code'), item.get('kou_code'), item.get('moku_code'), item.get('jigyo_code'),
                item['department'], item['division'], budget, settled,
                item['grade_label'], item['direction'],
                sheet.direction_code(item['direction'] or item['grade_label'], origin['directions'])))
            for indicator in item['indicators']:
                tables['project_evaluation_indicator'].append((
                    origin_id(origin), item['page'], indicator['position'], indicator['name'], indicator['unit'],
                    indicator['definition'], indicator['targets'].get('target'), indicator['target_year_text']))
                years = sorted({k for k in (*indicator['targets'], *indicator['actuals']) if k != 'target'})
                for year in years:
                    tables['project_evaluation_indicator_value'].append((
                        origin_id(origin), item['page'], indicator['position'], int(year),
                        indicator['targets'].get(year), indicator['actuals'].get(year)))
    if page_texts:
        tables['project_source_page_text'] = page_text_rows(read_origins)
    return tables


SCHEMAS = {
    'project_origin': 'origin_id varchar, jurisdiction_code varchar, fiscal_year integer, '
                         'title varchar, url varchar, landing_url varchar, sha256 varchar',
    'project_evaluation_sheet': 'origin_id varchar, page integer, position integer, evaluation_year integer, name varchar, account_name varchar, '
                        'kan varchar, kou varchar, moku varchar, jigyo varchar, '
                        'kan_code varchar, kou_code varchar, moku_code varchar, jigyo_code varchar, '
                        'department varchar, division varchar, budget_yen bigint, settled_yen bigint, '
                        'grade_label varchar, direction varchar, direction_code varchar',
    'project_evaluation_indicator': 'origin_id varchar, page integer, position integer, name varchar, unit varchar, '
                            'definition varchar, final_target_text varchar, final_target_year_text varchar',
    'project_evaluation_indicator_value': 'origin_id varchar, page integer, position integer, fiscal_year integer, '
                                  'target_text varchar, actual_text varchar',
    'project_source_page_text': 'sha256 varchar, page integer, text varchar',
}


def write(con, tables: dict[str, list[tuple]]) -> None:
    for name, schema in SCHEMAS.items():
        con.execute(f'create or replace table ingestion.{name} ({schema})')
        rows = tables[name]
        if rows:
            con.executemany(f'insert into ingestion.{name} values ({",".join("?" * len(rows[0]))})', rows)
