"""一度だけ使う。R2 の物を種類に分け（inventory）、使っている物を新しい名前へ写す（copy）。"""
from __future__ import annotations

import base64
import collections
from concurrent.futures import ThreadPoolExecutor
import gzip
import hashlib
import json
from pathlib import Path
import re
import sys

from ingestion import archive
from ingestion.fiscal import manifest, tables
from ingestion.paths import PIPELINE
from ingestion.project import readings, run
from zz_r2 import s3
from zz_r2.references import every_reference

OUT = PIPELINE / '.build/zz-r2'
CUTOFF = '2026-12-18'
PRESS = re.compile(r'^fiscal/source-selection/\d{6}/\d{4}/(press-initial|project-list-initial)(-\d+)?\.pdf$')
ORIGIN = re.compile(r'^fiscal/source-selection/')
OCR = re.compile(r'^fiscal/ingestion/.+/ocr/[^/]+\.(json\.gz|run\.json)$|^project/ocr/')
TABLES, READINGS = 'fiscal/tables/', 'fiscal/project-readings/'
sha = lambda data: hashlib.sha256(data).hexdigest()


def ledger() -> dict[str, tuple[str, str]]:
    found = {}
    for path in sorted((PIPELINE / 'source_selection').glob('[0-9]*.json')):
        data = json.loads(path.read_text())
        for selection in [*data['selections'], *data.get('evaluation_selections', [])]:
            if selection['status'] == 'selected' and selection.get('archive'):
                for file, saved in zip(selection['files'], selection['archive']['files'], strict=True):
                    found[saved['key']] = file['sha256'], file['format']
    return found


def observations() -> dict[str, str]:
    found = {}
    for path in manifest.paths():
        document = json.loads(path.read_text())
        slot = manifest.object_key(document, 'x').rsplit('/', 1)[0]
        for _, item in manifest.ocr_inputs(document):
            if 'sha256' in item:
                found[f'{slot}/ocr/{item["id"]}.json.gz'] = item['sha256']
    for entry in run.origins()['sheets']:
        for source, pin in entry.get('ocr', {}).get('observations', {}).items():
            found[f'project/ocr/{source}.json.gz'] = pin['sha256']
    return found


def classify(objects: list[dict], used: dict) -> dict[str, list[dict]]:
    origins, ocr = ledger(), observations()
    groups = collections.defaultdict(list)
    held = {item['etag'] for item in objects if not item['key'].startswith('inputs/')}
    for item in objects:
        key = item['key']
        referenced = key in used['keys'] or any(part in used['shas'] for part in re.findall(r'[0-9a-f]{64}', key))
        if key.startswith(('origins/', 'ocr/', 'derived/')):
            kind = 'new'
        elif key in origins:
            kind = 'origin'
        elif key in ocr or key.removesuffix('.run.json') + '.json.gz' in ocr:
            kind = 'ocr'
        elif key.startswith((TABLES, READINGS)):
            kind = 'derived'
        elif referenced or item['modified'][:10] >= CUTOFF:
            kind = 'kept'
        elif PRESS.match(key):
            kind = 'unused-press'
        elif key.startswith('inputs/'):
            kind = 'inputs-copy' if item['etag'] in held else 'unused-inputs'
        elif ORIGIN.match(key):
            kind = 'origin-copy' if sum(other['etag'] == item['etag'] for other in objects) > 1 else 'unused-origin'
        elif OCR.match(key):
            kind = 'unused-ocr'
        elif key.startswith('population/'):
            kind = 'unused-population'
        else:
            kind = 'unknown'
        groups[kind].append(item)
    missing = [key for key in [*origins, *ocr] if key not in {item['key'] for item in objects}]
    print('宣言にあって R2 に無い:', len(missing), missing[:5])
    return groups


def inventory() -> None:
    used = every_reference()
    print({name: len(value) if isinstance(value, set) else value for name, value in used.items()})
    objects = s3.listing()
    groups = classify(objects, used)
    for kind, items in sorted(groups.items()):
        print(f'{kind}: {len(items)}個 {sum(i["size"] for i in items) / 1e6:.1f}MB 例 {items[0]["key"]} 最後 {max(i["modified"] for i in items)}')
    assert sum(map(len, groups.values())) == len(objects)
    unused = [{'kind': kind, **item} for kind, items in sorted(groups.items()) if kind.startswith('unused') for item in items]

    def hashed(item: dict) -> dict:
        body = s3.request('GET', item['key'])[0]
        content = sha(body)
        plain = sha(gzip.decompress(body)) if item['key'].endswith('.json.gz') else None
        return {**item, 'sha256': content, 'referenced': content in used['shas'] or plain in used['shas'],
                'md5_ok': hashlib.md5(body).hexdigest() == item['etag'], 'head': body[:8].decode('latin1')}

    with ThreadPoolExecutor(24) as pool:
        unused = list(pool.map(hashed, unused))
    again = [item for item in unused if item['referenced']]
    print('中身の sha256 が宣言のどこかにある（消さない）:', len(again), [i['key'] for i in again[:30]])
    print('MD5 が合わない:', sum(not item['md5_ok'] for item in unused))
    unused = [item for item in unused if not item['referenced']]
    totals = collections.Counter(), collections.Counter()
    for item in unused:
        totals[0][item['kind']] += 1
        totals[1][item['kind']] += item['size']
    print('消す候補', dict(totals[0]), {k: round(v / 1e6, 1) for k, v in totals[1].items()}, len(unused), sum(i['size'] for i in unused))
    text = '\n'.join(json.dumps({k: i[k] for k in ('kind', 'key', 'sha256', 'etag', 'size', 'modified')}, ensure_ascii=False) for i in unused) + '\n'
    (OUT / 'unused.jsonl').write_text(text)
    print('unused.jsonl sha256', sha(text.encode()))
    (OUT / 'objects.jsonl').write_text('\n'.join(json.dumps({'kind': kind, **i}) for kind, items in groups.items() for i in items) + '\n')


def copy() -> None:
    objects = {item['key']: item for item in s3.listing()}
    present = {key: item['etag'] for key, item in objects.items() if key.startswith(('origins/', 'ocr/', 'derived/'))}
    jobs: dict[str, tuple[str, str]] = {}
    for key, (content, extension) in ledger().items():
        jobs.setdefault(f'origins/{content}.{extension}', (key, content))
    records = {}
    pinned = set(observations().items())
    drafts = every_reference()['ocr'] - pinned
    drafts = {(key, content) for key, content in drafts if key in objects}
    print('main に無い OCR の宣言（開いている PR など）', len(drafts))
    optional = {f'ocr/{content}.json.gz' for _, content in drafts} - {f'ocr/{content}.json.gz' for _, content in pinned}
    for key, content in [*sorted(pinned), *sorted(drafts)]:
        jobs.setdefault(f'ocr/{content}.json.gz', (key, content))
        run_key = key.removesuffix('.json.gz') + '.run.json'
        if run_key in objects and (key, content) in pinned:
            records.setdefault(f'ocr/{content}.run.json', run_key)

    def verified(target: str, source: str, content: str) -> str | None:
        if target in present:
            return None
        try:
            body, headers = s3.request('GET', source)
            if sha(gzip.decompress(body) if target.startswith('ocr/') else body) != content:
                return f'中身が宣言と違う: {source}'
            s3.request('PUT', target, body=body, headers={'Content-Type': headers.get('Content-Type', 'application/octet-stream')})
        except Exception as error:
            return f'{source}: {type(error).__name__}: {error}'
        return None

    def plain(target: str, source: str) -> str | None:
        if target in present:
            return None
        s3.request('PUT', target, body=s3.request('GET', source)[0], headers={'Content-Type': 'application/json'})
        return None

    def derived(source: str, index: str, files) -> str | None:
        if source not in objects:
            return None if index in present else f'元が無い: {source}'
        data = files(s3.request('GET', source)[0])
        listed = json.dumps({'sha256': sha(data)}).encode()
        if f'derived/objects/{sha(data)}' not in present:
            s3.request('PUT', f'derived/objects/{sha(data)}', body=data)
        if present.get(index) != hashlib.md5(listed).hexdigest():
            s3.request('PUT', index, body=listed, headers={'Content-Type': 'application/json'})
        return None

    def placed(body: bytes, order: list[str]) -> bytes:
        return archive.pack({str(order.index(name)): data for name, data in archive.unpack(body).items()})

    found = tables.names(manifest.paths())
    sets = {f'{TABLES}{name}.tar': f'derived/index/tables/{name}.json' for name in found.values() if name}
    declared_sheets = readings.by_jurisdiction(run.sheet_sources(run.origins()['sheets']))
    sheets = {f'{READINGS}{(name := readings.key(jurisdiction, declared).rsplit("/", 1)[-1].removesuffix(".tar"))}.tar': (f'derived/index/project-readings/{name}.json', [path.name for path in readings.files(declared)])
              for jurisdiction, declared in declared_sheets.items()}
    with ThreadPoolExecutor(24) as pool:
        results = {
            '原本・OCR': list(pool.map(lambda job: verified(job[0], *job[1]), [i for i in jobs.items() if i[0] not in optional])),
            '開いている PR などの OCR': list(pool.map(lambda job: verified(job[0], *job[1]), [i for i in jobs.items() if i[0] in optional])),
            'OCR の記録': list(pool.map(lambda job: plain(*job), records.items())),
            '表': list(pool.map(lambda job: derived(*job, lambda body: body), sets.items())),
            '評価の読み取り': list(pool.map(lambda job: derived(job[0], job[1][0], lambda body: placed(body, job[1][1])), sheets.items())),
        }
    for name, reasons in results.items():
        failed = [reason for reason in reasons if reason]
        print(f'{name}: {len(reasons)}件、写せない {len(failed)}件', *failed[:20], sep='\n  ')
    after = [item for item in s3.listing() if item['key'].startswith(('origins/', 'ocr/', 'derived/'))]
    print('新しい名前', len(after), sum(i['size'] for i in after))
    for prefix in ('origins/', 'ocr/', 'derived/objects/', 'derived/index/'):
        group = [i for i in after if i['key'].startswith(prefix)]
        print(prefix, len(group), sum(i['size'] for i in group), '中身の種類', len({i['etag'] for i in group}))


APPROVED = '3e908dc85017cef3bb0e7c6cd256bcf3ab6b735327811363821878ab16d1c317'


def approved() -> list[dict]:
    """12/25 に数えて本人の返事をもらった一覧（inventory の run の artifact）。"""
    text = (OUT / 'approved/unused.jsonl').read_bytes()
    assert sha(text) == APPROVED, '一覧が違う'
    return [json.loads(line) for line in text.decode().splitlines()]


def show() -> None:
    approved()
    data = base64.b64encode(gzip.compress((OUT / 'approved/unused.jsonl').read_bytes(), 9)).decode()
    for start in range(0, len(data), 4000):
        print('LIST', data[start:start + 4000])


def delete() -> None:
    used = every_reference()
    print({name: len(value) if isinstance(value, set) else value for name, value in used.items()})
    before = {item['key']: item for item in s3.listing()}
    origins, ocr = ledger(), observations()

    def remove(item: dict) -> str:
        key = item['key']
        if key not in before:
            return '既に無い'
        parts = set(re.findall(r'[0-9a-f]{64}', key))
        if key in origins or key in ocr or key.removesuffix('.run.json') + '.json.gz' in ocr or key in used['keys'] or parts & used['shas']:
            return '参照がある'
        body = s3.request('GET', key)[0]
        plain = sha(gzip.decompress(body)) if key.endswith('.json.gz') else None
        if sha(body) != item['sha256'] or before[key]['etag'] != item['etag']:
            return '数えた後に変わった'
        if item['sha256'] in used['shas'] or plain in used['shas']:
            return '参照がある'
        s3.request('DELETE', key)
        return '消した'

    items = approved()
    with ThreadPoolExecutor(24) as pool:
        results = list(pool.map(remove, items))
    print(dict(collections.Counter(results)), [i['key'] for i, r in zip(items, results) if r != '消した'][:20])
    after = {item['key']: item for item in s3.listing()}
    gone = {i['key'] for i, r in zip(items, results) if r == '消した'}
    print('消した', len(gone), sum(before[key]['size'] for key in gone), 'まだ有る', len(gone & after.keys()))
    print('一覧に無いのに消えた物', len(before.keys() - after.keys() - gone))
    print('残り', len(after), sum(i['size'] for i in after.values()))


def check() -> None:
    """切り替えた後のコードで、新しい名前から全部読めるか。"""
    import subprocess

    from ingestion.fiscal import storage

    paths = manifest.paths()
    plan = tables.plan(None)
    print('表: 宣言', len(paths), '置き直しが要る', plan['missing'], str(plan['shards'])[:500])
    found = {path: name for path, name in tables.names(paths).items() if name}
    print('表: 読めた', len(tables.restore_all(found, remote=True)), '/', len(set(found.values())))
    sources = run.sheet_sources(run.origins()['sheets'])
    readings.restore(sources)
    wanted = [source for source in sources if not ('ocr' in source and source['ocr'] is None)]
    print('評価の読み取り: 読めた', sum(run.reading_cache(source).is_file() for source in wanted), '/', len(wanted))
    pins = {item['sha256']: item for path in paths for _, item in manifest.ocr_inputs(json.loads(path.read_text())) if 'sha256' in item}
    pins |= {pin['sha256']: pin for source in wanted if (pin := source.get('ocr'))}
    references = {source['sha256']: source['reference'] for source in sources[::50]}
    with ThreadPoolExecutor(16) as pool:
        print('OCR: 読めた', len(list(pool.map(lambda pin: storage.read_ocr(pin, remote=True), pins.values()))), '/', len(pins))
        print('原本（評価の一部）: 読めた', len(list(pool.map(lambda r: storage.fetch(r, remote=True), references.values()))), '/', len(references))
    print(subprocess.run(['bun', 'source_selection/archive.ts'], cwd=PIPELINE, check=True, capture_output=True, text=True).stdout[:3000])


def adopt() -> None:
    """選んでいない候補の原本と、作業中のセッションが古い名前で置いた OCR も、新しい名前に写す。"""
    objects = s3.listing()
    held = {item['etag'] for item in objects if item['key'].startswith(('origins/', 'ocr/'))}
    for item in objects:
        key = item['key']
        origin = key.startswith(('fiscal/source-selection/', 'inputs/origin/'))
        if item['etag'] in held or not (origin or OCR.match(key)) or key.startswith('ocr/'):
            continue
        body = s3.request('GET', key)[0]
        if origin:
            target = f'origins/{sha(body)}.{"pdf" if body[:1024].find(b"%PDF-") >= 0 else "csv"}'
        else:
            stem = key.removesuffix('.run.json').removesuffix('.json.gz')
            observation = sha(gzip.decompress(s3.request('GET', stem + '.json.gz')[0]))
            target = f'ocr/{observation}{".run.json" if key.endswith(".run.json") else ".json.gz"}'
        s3.request('PUT', target, body=body)
        print('写した', key, '→', target, len(body))


def leftover() -> None:
    """古い名前の物と、索引から引かれない中身。新しい側に同じ中身があるか（etag=MD5）で分ける。"""
    objects = s3.listing()
    new = [item for item in objects if item['key'].startswith(('origins/', 'ocr/', 'derived/'))]
    held = {item['etag']: item['key'] for item in new}
    with ThreadPoolExecutor(24) as pool:
        indexes = [item['key'] for item in new if item['key'].startswith('derived/index/')]
        def target(key: str) -> str:
            index = json.loads(s3.request('GET', key)[0])
            if set(index) == {'tables.tar'}:
                s3.request('PUT', key, body=json.dumps({'sha256': index['tables.tar']}).encode(), headers={'Content-Type': 'application/json'})
                rewritten.append(key)
                return 'derived/objects/' + index['tables.tar']
            return 'derived/objects/' + index['sha256']

        rewritten: list[str] = []
        listed = set(pool.map(target, indexes))
        print('最初の写しの形の索引を、今の形に書き直した', len(rewritten), rewritten[:3])
    assert listed <= {item['key'] for item in new}, '索引の指す中身が無い'
    rows = []
    for item in objects:
        key = item['key']
        if key.startswith(('origins/', 'ocr/', 'derived/index/')) or key in listed:
            continue
        if key.startswith('derived/objects/'):
            kind = 'derived/objects 索引なし'
        else:
            kind = next((name for name, prefix in {'表': TABLES, '評価の読み取り': READINGS, 'OCR': 'project/ocr/', '原本': 'fiscal/source-selection/',
                                                   'inputs': 'inputs/'}.items() if key.startswith(prefix)), 'OCR' if '/ocr/' in key else 'その他')
        rows.append({'kind': kind, 'same': held.get(item['etag'], '') if not key.startswith('derived/') else '', **item})
    counts = collections.defaultdict(lambda: [0, 0, ''])
    for row in rows:
        total = counts[row['kind'], '同じ中身が新しい側にある' if row['same'] else '新しい側に無い']
        total[0] += 1
        total[1] += row['size']
        total[2] = max(total[2], row['modified'])
    for (kind, state), (count, size, last) in sorted(counts.items()):
        print(f'{kind} / {state}: {count}個 {size / 1e6:.1f}MB 最後 {last}')
        if state == '新しい側に無い':
            print('   例', [(row['key'], row['modified'][:16]) for row in sorted(rows, key=lambda r: r['modified'], reverse=True) if row['kind'] == kind and not row['same']][:6])
    print('古い側の合計', len(rows), sum(row['size'] for row in rows), '残る側', len(objects) - len(rows), sum(i['size'] for i in objects) - sum(row['size'] for row in rows))
    text = '\n'.join(json.dumps(row, ensure_ascii=False) for row in rows) + '\n'
    (OUT / 'leftover.jsonl').write_text(text)
    print('leftover.jsonl sha256', sha(text.encode()))
    data = base64.b64encode(gzip.compress(text.encode(), 9)).decode()
    for start in range(0, len(data), 8000):
        print('LIST', data[start:start + 8000])


OLD_SIDE = 'c251b9b39db109f2806cf15b40c72c77a973fca8ed97e6b26b2ced1ea45dfc0a'


def remove() -> None:
    """12/25 18:43 に返事をもらった古い側の一覧だけを消す。原本と OCR は、新しい側に同じ中身があるときだけ。"""
    text = (OUT / 'approved/leftover.jsonl').read_bytes()
    assert sha(text) == OLD_SIDE, '一覧が違う'
    rows = [json.loads(line) for line in text.decode().splitlines()]
    plan = tables.plan(None)
    assert plan['missing'] == 0, f'新しい側に無い表がある: {plan["missing"]}'
    before = {item['key']: item for item in s3.listing()}
    for jurisdiction, declared in readings.by_jurisdiction(run.sheet_sources(run.origins()['sheets'])).items():
        assert archive.index_key(readings.key(jurisdiction, declared)) in before, f'新しい側に無い読み取り: {jurisdiction}'
    indexes = [key for key in before if key.startswith(archive.INDEX)]
    with ThreadPoolExecutor(24) as pool:
        listed = {archive.OBJECTS + json.loads(body[0])['sha256'] for body in pool.map(lambda key: s3.request('GET', key), indexes)}
    assert listed <= before.keys(), '索引の指す中身が無い'

    def reason(row: dict) -> str:
        key = row['key']
        if key not in before:
            return '既に無い'
        if key.startswith(('origins/', 'ocr/', archive.INDEX)) or key in listed:
            return '使っている'
        if (before[key]['etag'], before[key]['size']) != (row['etag'], row['size']):
            return '数えた後に変わった'
        if row['kind'] in ('原本', 'OCR', 'inputs'):
            copy = before.get(row['same'])
            if copy is None or not row['same'].startswith(('origins/', 'ocr/')) or (copy['etag'], copy['size']) != (row['etag'], row['size']):
                return '新しい側に同じ中身が無い'
        return '消す'

    decided = [(row, reason(row)) for row in rows]
    print(dict(collections.Counter(state for _, state in decided)), [(row['key'], state) for row, state in decided if state != '消す'][:10])
    targets = [row['key'] for row, state in decided if state == '消す']
    with ThreadPoolExecutor(32) as pool:
        list(pool.map(lambda key: s3.request('DELETE', key), targets))
    after = {item['key']: item for item in s3.listing()}
    print('消した', len(targets), sum(before[key]['size'] for key in targets), 'まだ有る', len(after.keys() & set(targets)))
    print('一覧に無いのに消えた物', len(before.keys() - after.keys() - set(targets)))
    others = [key for key in after if not key.startswith(('origins/', 'ocr/', 'derived/'))]
    print('古い名前で残った物', len(others), others[:20])
    print('残り', len(after), sum(item['size'] for item in after.values()))


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    for name in sys.argv[1:]:
        {'inventory': inventory, 'copy': copy, 'show': show, 'delete': delete, 'check': check, 'leftover': leftover, 'adopt': adopt, 'remove': remove}[name]()
