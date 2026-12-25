"""変わったところだけを marts に build して、D1 へ差分で写す。build と配信の入口はこれ1本（手元も CI も）。

    bun run --cwd pipeline publish -- --database-id <uuid> [--since <commit>] [--dry-run]
    ... --dry-run（D1 を指定しない）             # build して、D1 を読まずに表ごとの行数だけ出す（PR の check）
    ... --all                              # 全件を build して同期する
    ... --jurisdiction 131016 [...]        # その自治体を指定して流す
    ... --local                            # ローカルの D1 に写す
    ... --snapshot <file> [--verify-all]   # 前回の同期の写しと比べて D1 を全行は読まない（serving/sync_d1.py）
    ... --dry-run --snapshot <file> --report <md>   # 公開中の中身（前回の同期の写し）との差を Markdown に書く（PR の check）
    ... --queria                           # build の後に Queria 用の作業用カタログへ書き出す

build は自治体を組（表が約1300ずつ）に分けて、CPU とメモリの許す数だけ並べて流し、組ごとの warehouse を `.build/batches/<組>/` に置く。
全部の組の build と検査が通ってから、組の warehouse をまとめて1つの表として読み、D1 へ1回だけ差分で書く。

既定は `--since`（省略時は origin/main と HEAD の分岐点）から HEAD までの差分で範囲を決める。
- 取り込みの宣言（評価シートの読み方を含む）・出典の選定・自治体の列（1列目の jurisdiction_code か applies_to）を持つ seed の行・
  自治体の一覧（packages/jurisdictions/jurisdictions.json）の行だけが変わった → その自治体だけ
  （build と sync に同じ `--jurisdiction` を渡す。他の自治体の行は消さない。一覧の行を消した・財政の表の無い自治体の行・ほかの項目 → 全件）
- 評価シートの読み取りだけが使うコード（様式ごとの読み方・OCR の語・頁の文字）→ それで読む自治体だけ
- uv.lock・mise.toml → 表の中身を変えうる package（集計・PDF の読み取り・OCR と、取り込みの表の key に入るもの。`BUILD_PACKAGES`）と tool（`BUILD_TOOLS`）の版が変わったときだけ全件。
  Bun・dbt の間接の依存・build の道具などの版上げは見ない。pyproject.toml も、入る版は uv.lock が決めるので見ない
- それ以外の marts の入力（dbt のモデル・共通の辞書・build と D1 への同期のコードなど）が変わった → 全件
- この file は範囲を決めて順に呼ぶだけで行の中身を作らないので、変えても全件にしない（必要なら workflow_dispatch で全件を流す）
- pipeline の Python のうち build が import しないもの（変換器・保存の検査・OCR の取得など）と変換器の宣言 → 差分では見ず、変換した表の中身で見る。
  `--snapshot` の隣の `tables.json`（前回の同期に使った表の key と中身の hash）と比べ、中身の違う表を持つ自治体を範囲に足す。`tables.json` が無ければ全件
- 宣言の schema（`pipeline/ingestion/**/*.schema.json`）と pipeline の TS（出典の選定・検査の道具）・package.json → 見ない
- 会議録の宣言と台帳、dbt の外で作る D1 の表の宣言（`dbt/models/d1/`） → 見ない
- marts の入力が変わっていない（web・docs だけ、文書・テストだけなど） → 何もしない
変換した表が揃わない自治体は build と同期から外し（D1 の行はそのまま）、残りを流してから失敗で終わる。
自治体に絞れると分かるもの以外は全件に倒す（同期は D1 との差分しか書かないので、広く流しても書き込みは増えない）。
全件の build は CI だけで流す。CI の外では `--jurisdiction` を付けるか、差分が自治体に絞れるときだけ build する。
"""
import argparse
import csv
import importlib.util
import json
import math
import os
import re
import resource
import shutil
import subprocess
import time
import tomllib
from collections import Counter
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from ingestion.fiscal import manifest, tables
from ingestion.lib.imports import closure

ROOT = Path(__file__).resolve().parents[2]
PIPELINE = ROOT / 'pipeline'

INPUTS = (
    re.compile(r'^pipeline/'),
    re.compile(r'^packages/jurisdictions/'),
    re.compile(r'^(uv\.lock|mise\.toml)$'),
)
IGNORED = (
    re.compile(r'\.md$'),
    re.compile(r'(^|/)[^/]*_test\.py$'),
    re.compile(r'\.test\.ts$'),
    re.compile(r'\.digit-recheck\.jsonl$'),
    re.compile(r'^pipeline/.+\.ts$'),
    re.compile(r'^pipeline/(package\.json|pyproject\.toml)$'),
    re.compile(r'^pipeline/dbt/models/d1/'),
    re.compile(r'^pipeline/(ingestion|source_selection)/minutes/'),
)
BUILD_ENTRIES = ('dbt/scripts/prepare.py', 'dbt/scripts/fiscal_inputs.py', 'serving/sync_d1.py',
                 'serving/contract.py', 'staging/__init__.py')
TOP_LEVEL_ONLY = ('ingestion/fiscal/manifest.py', 'ingestion/fiscal/storage.py', 'ingestion/fiscal/tables.py')
MODULE_ROOTS = (PIPELINE, PIPELINE / 'dbt/scripts')
PYTHON = re.compile(r'^pipeline/.+\.py$')
REGISTRY = 'packages/jurisdictions/jurisdictions.json'
PACKAGE_VERSIONS = 'uv.lock'
TOOL_VERSIONS = 'mise.toml'
BUILD_PACKAGES = frozenset({
    'dbt-core', 'dbt-duckdb', 'duckdb', 'jsonschema', 'numpy', 'pyarrow',
    'pdfminer-six', 'pdfplumber', 'pillow', 'pypdfium2',
    'onnxruntime', 'paddleocr', 'paddlepaddle', 'paddlex',
})
BUILD_TOOLS = frozenset({'conda:poppler', 'python'})
CONVERTER_DATA = (
    re.compile(r'^pipeline/ingestion/fiscal/layouts/'),
    re.compile(r'^pipeline/ingestion/fiscal/jurisdictions/\d{6}/layouts/'),
    re.compile(r'^pipeline/ingestion/generic/patterns/'),
    re.compile(r'^pipeline/ingestion/.+\.schema\.json$'),
)
JURISDICTION_PATHS = (
    re.compile(r'^pipeline/ingestion/fiscal/jurisdictions/(\d{6})/\d{4}/.+\.json$'),
    re.compile(r'^pipeline/source_selection/(\d{6})\.json$'),
    re.compile(r'^pipeline/ingestion/project/jurisdictions/(\d{6})\.json$'),
)
SEEDS = re.compile(r'^pipeline/dbt/seeds/.+\.csv$')
CODE = re.compile(r'[0-9]{6}')


def build_modules() -> set[str]:
    from ingestion.project import run

    entries = [PIPELINE / e for e in BUILD_ENTRIES] + [p for p in (PIPELINE / 'dbt/models').rglob('*.py')
                                                       if not p.name.endswith('_test.py')]
    found = closure(entries, roots=MODULE_ROOTS, follow=lambda importer, target: target not in run.READING_ONLY,
                    top_level=lambda path: str(path.relative_to(PIPELINE)) in TOP_LEVEL_ONLY)
    return {str(p.relative_to(ROOT)) for p in found}


def reading_modules() -> dict[str, set[str]]:
    from ingestion.project import run

    found: dict[str, set[str]] = {}
    for entry in run.origins()['sheets']:
        for path in closure([*run.reading_entries(entry), run.PAGE_TEXT]):
            found.setdefault(str(path.relative_to(ROOT)), set()).add(entry['jurisdiction'])
    return found


def git(*args: str) -> str:
    return subprocess.run(['git', *args], cwd=ROOT, capture_output=True, text=True, check=True).stdout


def seed_codes(header: str, diff: list[str]) -> set[str] | None:
    columns = next(csv.reader([header]), [])
    if columns[:1] == ['jurisdiction_code']:
        index = 0
    elif 'applies_to' in columns:
        index = columns.index('applies_to')
    else:
        return None
    codes = set()
    for line in diff:
        if line[:1] in '+-' and not line.startswith(('+++', '---')):
            row = next(csv.reader([line[1:]]), [])
            if len(row) != len(columns):
                return None
            values = row[index].split('|')
            if not all(CODE.fullmatch(code) for code in values):
                return None
            codes.update(values)
    return codes


def classify(paths: list[str], rows: Callable[[str], set[str] | None], build: set[str],
             reading: dict[str, set[str]]) -> dict:
    jurisdictions: set[str] = set()
    full = None
    for path in paths:
        if not any(p.match(path) for p in INPUTS) or any(p.search(path) for p in IGNORED):
            continue
        if PYTHON.match(path) and path not in build:
            jurisdictions |= reading.get(path, set())
            continue
        if not path.endswith('.py') and any(p.match(path) for p in CONVERTER_DATA):
            continue
        if match := next((m for p in JURISDICTION_PATHS if (m := p.match(path))), None):
            jurisdictions.add(match.group(1))
            continue
        codes = rows(path) if SEEDS.match(path) or path in (REGISTRY, PACKAGE_VERSIONS, TOOL_VERSIONS) else None
        if codes is None:
            full = full or path
            continue
        jurisdictions |= codes
    if full:
        return {'mode': 'full', 'jurisdictions': sorted(jurisdictions), 'reason': full}
    if not jurisdictions:
        return {'mode': 'none', 'jurisdictions': []}
    return {'mode': 'jurisdictions', 'jurisdictions': sorted(jurisdictions)}


def registry_codes(before: str, after: str) -> set[str] | None:
    old, new = (json.loads(text) if text else {} for text in (before, after))
    if {k: v for k, v in old.items() if k not in ('jurisdictions', 'generatedAt')} != \
            {k: v for k, v in new.items() if k not in ('jurisdictions', 'generatedAt')}:
        return None
    old, new = old.get('jurisdictions', {}), new.get('jurisdictions', {})
    if set(old) - set(new):
        return None
    return {code for code, entry in new.items() if old.get(code) != entry}


def build_versions(path: str, text: str) -> set[tuple[str, str]]:
    declared = tomllib.loads(text)
    if path == TOOL_VERSIONS:
        return {(name, tool['version'] if isinstance(tool, dict) else tool)
                for name, tool in declared.get('tools', {}).items() if name in BUILD_TOOLS}
    return {(package['name'], package['version']) for package in declared.get('package', []) if package['name'] in BUILD_PACKAGES}


def version_codes(path: str, before: str, after: str) -> set[str] | None:
    return set() if build_versions(path, before) == build_versions(path, after) else None


def path_exists(ref: str, path: str) -> bool:
    return subprocess.run(['git', 'cat-file', '-e', f'{ref}:{path}'], cwd=ROOT, capture_output=True).returncode == 0


def scope(base: str, head: str) -> dict:
    def show(ref: str, path: str) -> str:
        return git('show', f'{ref}:{path}') if path_exists(ref, path) else ''

    def rows(path: str) -> set[str] | None:
        if path == REGISTRY:
            codes = registry_codes(show(base, path), show(head, path))
            return codes if codes is None or set(declared_fiscal(sorted(codes))) == codes else None
        if path in (PACKAGE_VERSIONS, TOOL_VERSIONS):
            return version_codes(path, show(base, path), show(head, path))
        ref = head if path_exists(head, path) else base
        header = (git('show', f'{ref}:{path}').splitlines() or [''])[0]
        return seed_codes(header, git('diff', '--unified=0', base, head, '--', path).splitlines())
    return classify(git('diff', '--name-only', base, head).splitlines(), rows, build_modules(), reading_modules())


def fiscal_tables() -> Counter[str]:
    spec = importlib.util.spec_from_file_location('fiscal_inputs', PIPELINE / 'dbt/scripts/fiscal_inputs.py')
    assert spec is not None and spec.loader is not None
    fiscal_inputs = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(fiscal_inputs)
    return Counter(e['meta']['jurisdiction'] for e in fiscal_inputs.collect())


def declared_fiscal(codes: list[str]) -> list[str]:
    return sorted(set(fiscal_tables()) & set(codes))


TABLES_PER_BATCH = 1300
BATCH_MEMORY = 5 * 10 ** 9
BATCHES = PIPELINE / '.build/batches'


def batches(codes: list[str], weight: Counter[str]) -> list[list[str]]:
    count = max(1, math.ceil(sum(weight.get(c, 1) for c in codes) / TABLES_PER_BATCH))
    groups: list[tuple[int, list[str]]] = [(0, []) for _ in range(count)]
    for code in sorted(codes, key=lambda c: (-weight.get(c, 1), c)):
        i = min(range(count), key=lambda j: groups[j][0])
        groups[i] = (groups[i][0] + weight.get(code, 1), [*groups[i][1], code])
    return [sorted(group) for _, group in groups if group]


def all_jurisdictions(weight: Counter[str]) -> list[str]:
    from ingestion.project import run as project

    return sorted(set(weight) | {entry['jurisdiction'] for entry in project.origins()['sheets']})


STATE = 'tables.json'


def read_state(snapshot: str | None) -> dict[str, dict] | None:
    path = Path(snapshot).with_name(STATE) if snapshot else None
    return json.loads(path.read_text())['manifests'] if path and path.is_file() else None


def write_state(snapshot: Path, state: dict[str, dict]) -> None:
    snapshot.parent.mkdir(parents=True, exist_ok=True)
    written = snapshot.with_name(f'.{STATE}')
    written.write_text(json.dumps(
        {'snapshot': manifest.sha_file(snapshot) if snapshot.is_file() else None, 'manifests': state}, ensure_ascii=False, indent=1) + '\n')
    written.replace(snapshot.with_name(STATE))


def jurisdiction_of(path: str) -> str:
    return Path(path).relative_to('ingestion/fiscal/jurisdictions').parts[0]


def survey(names: dict[str, str | None], state: dict[str, dict], contents: dict[str, str], *, scoped: set[str],
           declared: set[str], dry_run: bool) -> dict[str, list[str]]:
    missing = {path for path in names if path not in contents}
    known = {path for path in missing if dry_run and jurisdiction_of(path) not in declared
             and 'missing' in state.get(path, {}) and state[path]['missing'] == names[path]}
    changed = {jurisdiction_of(path) for path, content in contents.items() if content != state.get(path, {}).get('content')}
    left_out = {jurisdiction_of(path) for path in missing}
    return {'jurisdictions': sorted((scoped | changed) - left_out), 'left_out': sorted(left_out),
            'missing': sorted(missing - known), 'known_missing': sorted(known)}


def forgotten(state: dict[str, dict], codes: set[str]) -> dict[str, dict]:
    return {path: entry for path, entry in state.items() if jurisdiction_of(path) not in codes}


def next_state(names: dict[str, str | None], state: dict[str, dict], contents: dict[str, str], synced: set[str]) -> dict[str, dict]:
    following = dict(state)
    for path, name in names.items():
        before = state.get(path, {})
        if path not in contents:
            following[path] = {**before, 'missing': name}
        elif jurisdiction_of(path) in synced or contents[path] == before.get('content'):
            following[path] = {'name': name, 'content': contents[path]}
    return {path: entry for path, entry in following.items() if (PIPELINE / path).is_file()}


def run(*command: str) -> None:
    print('$', ' '.join(command), flush=True)
    subprocess.run(command, cwd=ROOT / 'pipeline', check=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    target = parser.add_mutually_exclusive_group()
    target.add_argument('--database-id', help='D1 の database id')
    target.add_argument('--local', action='store_true', help='ローカルの D1（miniflare）に写す')
    which = parser.add_mutually_exclusive_group()
    which.add_argument('--since', help='この commit から HEAD までの差分で範囲を決める（既定: origin/main との分岐点）')
    which.add_argument('--all', action='store_true', help='全件を build して同期する')
    which.add_argument('--jurisdiction', action='append', metavar='CODE', help='その自治体を流す（複数指定可）')
    parser.add_argument('--dry-run', action='store_true',
                        help='D1 に書かない（build はする）。D1 を指定すれば D1 を読んで書く予定の行数を出し、指定しなければ D1 を読まない')
    parser.add_argument('--snapshot', help='前回の同期の写し（serving.sync_d1 の --snapshot）')
    parser.add_argument('--verify-all', action='store_true', help='写しがあっても D1 を全行読んで比べる')
    parser.add_argument('--report', help='--snapshot の写しとの差を書く Markdown（serving.published_diff）')
    parser.add_argument('--queria', action='store_true', help='build の後に Queria 用の marts を作業用カタログへ書き出す')
    args = parser.parse_args()
    if not (args.database_id or args.local or args.dry_run):
        parser.error('--database-id か --local が要る（--dry-run なら省略できる）')

    if args.report and not (args.dry_run and args.snapshot):
        parser.error('--report には --dry-run と --snapshot が要る（書くと写しも新しくなり、差が残らない）')

    if args.all:
        found = {'mode': 'full', 'jurisdictions': []}
    elif args.jurisdiction:
        if bad := [c for c in args.jurisdiction if not re.fullmatch(r'\d{6}', c)]:
            parser.error(f'not a jurisdiction code: {bad}')
        found = {'mode': 'jurisdictions', 'jurisdictions': sorted(set(args.jurisdiction))}
    else:
        base = args.since or git('merge-base', 'origin/main', 'HEAD').strip()
        found = scope(base, 'HEAD')
    state = read_state(args.snapshot)
    only_scoped = bool(args.jurisdiction) or not args.snapshot
    if state is None and not only_scoped and found['mode'] != 'full':
        found = {**found, 'mode': 'full', 'reason': f'前回の同期の {STATE} が無い'}
    print(json.dumps(found, ensure_ascii=False), flush=True)
    full = found['mode'] == 'full'
    if full and os.environ.get('CI') != 'true':
        raise SystemExit('全件の build は CI だけで流す（手元ではメモリが足りない）。手元では --jurisdiction <自治体コード> を付ける')
    weight = fiscal_tables()
    declared = set(found['jurisdictions'])
    scoped = set(all_jurisdictions(weight)) if full else declared
    names = tables.names([path for path in manifest.paths()
                          if not only_scoped or jurisdiction_of(tables.relative(path)) in scoped])
    state = state or {}
    unchanged = {path for path, name in names.items() if name is not None and name == state.get(path, {}).get('name')
                 and jurisdiction_of(path) not in scoped}
    restored = tables.restore_all({path: name for path, name in names.items() if name is not None and path not in unchanged}, remote=True)
    contents = {path: state[path]['content'] if path in unchanged else tables.content(name)
                for path, name in names.items() if path in unchanged or name in restored}
    plan = survey(names, state, contents, scoped=scoped, declared=declared, dry_run=args.dry_run)
    print(json.dumps(plan, ensure_ascii=False), flush=True)
    codes = plan['jurisdictions']
    if declared_fiscal(codes):
        warehouses = build(batches(codes, weight))
        only = [a for code in codes for a in ('--jurisdiction', code)] if not full or plan['left_out'] else []
        if args.snapshot and not args.dry_run:
            write_state(Path(args.snapshot), forgotten(state, set(codes)))
        run('uv', 'run', 'python', '-m', 'serving.sync_d1', *warehouses,
            *(['--local'] if args.local else ['--database-id', args.database_id] if args.database_id else []),
            *only, *(['--dry-run'] if args.dry_run else []),
            *(['--snapshot', args.snapshot] if args.snapshot else []), *(['--verify-all'] if args.verify_all else []))
        if args.report:
            run('uv', 'run', 'python', '-m', 'serving.published_diff', *warehouses, *only, '--snapshot', args.snapshot, '--output', args.report)
        if args.queria:
            run('uv', 'run', 'python', '-m', 'serving.queria', *warehouses, *only)
    else:
        print('財政の表を宣言した自治体が範囲に無いので build と同期を飛ばす', flush=True)
    if args.snapshot and not args.dry_run:
        write_state(Path(args.snapshot), next_state(names, state, contents, set(codes)))
    if plan['missing']:
        raise SystemExit('変換した表が無いので、次の管理 JSON の自治体を外した:\n' + '\n'.join(plan['missing']))


def build(groups: list[list[str]]) -> list[str]:
    shutil.rmtree(BATCHES, ignore_errors=True)
    BATCHES.mkdir(parents=True)
    with ThreadPoolExecutor(tables.jobs(BATCH_MEMORY)) as pool:
        directories = pool.map(build_batch, (BATCHES / f'{i:02}' for i in range(len(groups))), groups)
        return [arg for directory in directories for arg in ('--warehouse', str(directory / 'warehouse.duckdb'))]


def build_batch(directory: Path, codes: list[str]) -> Path:
    started = time.monotonic()
    command = ['uv', 'run', 'python', 'dbt/scripts/prepare.py', '--build', '--remote', '--build-dir', str(directory),
               *[a for code in codes for a in ('--jurisdiction', code)]]
    done = subprocess.run(command, cwd=PIPELINE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, check=False)
    peak = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss / 2 ** 20
    print(f'$ {" ".join(command)}\n{done.stdout}組 {directory.name}: {len(codes)} 自治体 {time.monotonic() - started:.0f} 秒（ここまでの最大メモリ {peak:.1f} GB）', flush=True)
    done.check_returncode()
    return directory


if __name__ == '__main__':
    main()
