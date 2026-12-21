import gzip
import re
import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'pipeline'))

from ingestion.fiscal import manifest
from ingestion.fiscal.run import convert, originals
from ingestion.fiscal.storage import fetch_ocr
from ingestion.lib import node_tables

manifest_path, conversion_id, pages_arg, work = sys.argv[1], sys.argv[2], sys.argv[3], Path(sys.argv[4])
pattern = re.compile(sys.argv[5]) if len(sys.argv) > 5 else None
CONTEXT = 5


def around(lines: list[str]) -> list[str]:
    if pattern is None:
        return lines
    keep = set()
    for i, line in enumerate(lines):
        if pattern.search(line.replace(' ', '')):
            keep.update(range(i - CONTEXT, i + CONTEXT + 1))
    return [lines[i] for i in sorted(keep) if 0 <= i < len(lines)]
pages = {int(p) for p in pages_arg.split(',')}
tag = f'{Path(manifest_path).parts[-4]}/{Path(manifest_path).parts[-3]}/{Path(manifest_path).parts[-2]} {conversion_id}'


def emit(title: str, lines: list[str]) -> None:
    body = '\n'.join(lines)
    for start in range(0, max(len(body), 1), 1200):
        part = body[start:start + 1200].replace('%', '%25').replace('\r', '').replace('\n', '%0A')
        print(f'::notice title={title}::{part}', flush=True)


work.mkdir(parents=True, exist_ok=True)
inputs = work / 'inputs.json'
originals(Path(manifest_path), inputs, remote=True)
files = json.loads(inputs.read_text())
document = manifest.read(Path(manifest_path))
conversion = next(c for c in document['conversions'] if c['id'] == conversion_id)
shas = [i['sha256'] for i in conversion.get('inputs', []) if i.get('sha256')]
for sha in shas:
    for page in sorted(pages):
        done = subprocess.run(['pdftotext', '-bbox-layout', '-f', str(page), '-l', str(page), files[sha], '-'],
                              capture_output=True, text=True)

        out = []
        for line in re.findall(r'<line xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)</line>', done.stdout, re.S):
            words = re.findall(r'<word xMin="([\d.]+)" yMin="[\d.]+" xMax="([\d.]+)" yMax="[\d.]+">(.*?)</word>', line[4])
            text = ''.join(w[2] for w in words)
            out.append(f'{float(line[1]):7.1f} {float(line[0]):6.1f}-{float(line[2]):6.1f} | {text}')
        out.sort(key=lambda s: (float(s.split()[0]), float(s.split()[1].split('-')[0])))
        if out:
            emit(f'pdf {tag} p{page}', around(out))
for item in conversion.get('ocr_inputs', []):
    try:
        data = json.loads(gzip.decompress(fetch_ocr(document, item, remote=True).read_bytes()))
    except Exception as error:
        emit(f'ocr {tag} error', [repr(error)])
        continue
    for page in data.get('pages', []):
        number = page.get('page') or page.get('page_number')
        if number not in pages:
            continue
        out = []
        for region in page.get('regions', []):
            for obs in region.get('observations', []):
                box = obs.get('bbox') or obs.get('box') or []
                text = obs.get('text') or obs.get('observed_text') or obs.get('observed_amount') or ''
                out.append(f"{box} | {text}")
        emit(f'ocr {tag} p{number}', around(out))
from ingestion.generic import tree as _tree
_logged = []
_original = _tree.entries_of


def _entries_of(*args, **kwargs):
    found = _original(*args, **kwargs)
    for label, money, code, name in found:
        anchor = label[0] if label else (money[0][0] if money else None)
        if anchor is None or anchor.page not in pages:
            continue
        shown = _tree.text(label) if label else ''
        _logged.append(f"p{anchor.page} {anchor.y0:.0f} {anchor.x0:.0f} code={code} name={name} label={shown} money={[_tree.text(r) for r in money]}")
    return found


_tree.entries_of = _entries_of
_ends = _tree.ends_transfer
_starts = _tree._printed_name_start


def _ends_transfer(name):
    if pattern is not None and pattern.search(name):
        _logged.append(f'reaches name={name}')
    return _ends(name)


def _printed(item):
    found = _starts(item)
    if pattern is not None and pattern.search(item.name):
        first = item.lines[0]
        _logged.append(f'printed name={item.name} start={found:.1f} indent={item.indent:.1f} glyphs={[(g.text, round(g.x0,1), round(g.x1,1), round(g.y1-g.y0,1)) for g in first]}')
    return found


_tree.ends_transfer = _ends_transfer
_tree._printed_name_start = _printed
candidate = work / 'candidate'
Path(manifest_path).write_text(json.dumps({**document, 'conversions': [conversion]}, ensure_ascii=False))
try:
    convert(Path(manifest_path), files, candidate, remote=True, record=False)
except Exception as error:
    emit(f'convert {tag} failed', [repr(error)[:4000]])
emit(f'entries {tag}', around(_logged))
nodes = list(candidate.rglob('*nodes*.parquet'))
amounts = list(candidate.rglob('*amounts*.parquet'))
for node_file in nodes:
    amount_file = next((a for a in amounts if a.parent == node_file.parent and a.name.replace('amounts', 'nodes') == node_file.name), None)
    rows = node_tables.read_rows(node_file)
    money = {}
    if amount_file:
        for a in node_tables.read_rows(amount_file):
            money.setdefault(a['node_key'], []).append(f"{a['header_path']}={a['amount_text']}")
    out = []
    for r in sorted((r for r in rows if r['physical_page'] in pages), key=lambda r: (r['physical_page'], r['y0'], r['x0'])):
        out.append(f"p{r['physical_page']} {r['y0']:.0f} {r['x0']:.0f} d{r['depth']} {r['axis_header']} [{r['code_text'] or ''}] {r['name_text']} {','.join(money.get(r['node_key'], []))}")
    if out:
        emit(f'nodes {tag} {node_file.name}', around(out))
