"""変わったところだけを marts に build して、D1 へ差分で写す（serving:sync の入口。CI の sync-d1.yml もこれを呼ぶ）。

    bun run --cwd pipeline publish -- --database-id <uuid> [--since <commit>] [--dry-run]
    ... --dry-run（D1 を指定しない）             # build して、D1 を読まずに表ごとの行数だけ出す（PR の check）
    ... --all                              # 全件を build して同期する
    ... --jurisdiction 131016 [...]        # その自治体を指定して流す
    ... --local                            # ローカルの D1 に写す
    ... --snapshot <file> [--verify-all]   # 前回の同期の写しと比べて D1 を全行は読まない（serving/sync_d1.py）

既定は `--since`（省略時は origin/main と HEAD の分岐点）から HEAD までの差分で範囲を決める。
- 取り込みの宣言・出典の選定・自治体の列（1列目の jurisdiction_code か applies_to）を持つ seed の行・
  評価シートの読み方（ingestion/project/origins.json）の自治体ごとの項目だけが変わった → その自治体だけ
  （build と sync に同じ `--jurisdiction` を渡す。他の自治体の行は消さない）
- それ以外の marts の入力（dbt のモデル・共通の辞書・build と配信のコードなど）が変わった → 全件
- 取り込みのコードのうち build が import しないもの（変換器・保存の検査・refresh）と変換器の宣言 → 見ない。
  build は R2 に保存済みの表を読むので、変換器を変えても marts は変わらない。表が変わるときは管理 JSON の記録が変わる
- 宣言の schema（`pipeline/ingestion/**/*.schema.json`）と pipeline の TS（出典の選定・検査の道具）→ 見ない
- marts の入力が変わっていない（web・docs だけ、文書・テストだけなど） → 何もしない
自治体に絞れると分かるもの以外は全件に倒す（同期は D1 との差分しか書かないので、広く流しても書き込みは増えない）。
自治体で絞った build は生成 macro `fiscal_*_relations.sql` を書き換えるので、終わったら元に戻す。
"""
import argparse
import ast
import csv
import importlib.util
import json
import re
import subprocess
from collections.abc import Callable
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PIPELINE = ROOT / 'pipeline'

INPUTS = (
    re.compile(r'^pipeline/'),
    re.compile(r'^packages/(jurisdictions|fiscal)/'),
    re.compile(r'^(uv\.lock|pyproject\.toml|mise\.toml)$'),
)
IGNORED = (
    re.compile(r'\.md$'),
    re.compile(r'(^|/)[^/]*_test\.py$'),
    re.compile(r'\.test\.ts$'),
    re.compile(r'\.digit-recheck\.jsonl$'),
    re.compile(r'^pipeline/dbt/macros/fiscal_(csv|pdf)_relations\.sql$'),
    re.compile(r'^pipeline/.+\.ts$'),
)
BUILD_ENTRIES = ('dbt/scripts/prepare.py', 'dbt/scripts/fiscal_inputs.py', 'serving/publish.py', 'serving/sync_d1.py',
                 'serving/contract.py')
BUILD_PACKAGES = ('dbt/models', 'ingestion/project')
TOP_LEVEL_ONLY = ('ingestion/fiscal/manifest.py', 'ingestion/fiscal/storage.py', 'ingestion/project/sheet/ocr.py')
MODULE_ROOTS = (PIPELINE, PIPELINE / 'dbt/scripts')
INGESTION = re.compile(r'^pipeline/ingestion/.+\.py$')
CONVERTER_DATA = (
    re.compile(r'^pipeline/ingestion/fiscal/layouts/'),
    re.compile(r'^pipeline/ingestion/fiscal/jurisdictions/\d{6}/layouts/'),
    re.compile(r'^pipeline/ingestion/generic/patterns/'),
    re.compile(r'^pipeline/ingestion/.+\.schema\.json$'),
)
JURISDICTION_PATHS = (
    re.compile(r'^pipeline/ingestion/fiscal/jurisdictions/(\d{6})/\d{4}/.+\.json$'),
    re.compile(r'^pipeline/source_selection/(\d{6})\.json$'),
)
SEEDS = re.compile(r'^pipeline/dbt/seeds/.+\.csv$')
PROJECT_ORIGINS = 'pipeline/ingestion/project/origins.json'
CODE = re.compile(r'[0-9]{6}')


def module_file(name: str) -> Path | None:
    for root in MODULE_ROOTS:
        path = root.joinpath(*name.split('.'))
        for candidate in (path.with_suffix('.py'), path / '__init__.py'):
            if candidate.is_file():
                return candidate
    return None


def imported(path: Path) -> list[str]:
    tree = ast.parse(path.read_text(encoding='utf-8'))
    names = []
    top = str(path.relative_to(PIPELINE)) in TOP_LEVEL_ONLY
    for node in tree.body if top else ast.walk(tree):
        if isinstance(node, ast.Import):
            names += [alias.name for alias in node.names]
        elif isinstance(node, ast.ImportFrom):
            module = node.module or ''
            if node.level:
                package = path.relative_to(PIPELINE).with_suffix('').parts[:-1]
                base = package[:len(package) - (node.level - 1)]
                module = '.'.join([*base, *([module] if module else [])])
            if module:
                names += [module, *(f'{module}.{alias.name}' for alias in node.names)]
    return names


def build_modules() -> set[str]:
    pending = [PIPELINE / e for e in BUILD_ENTRIES] + [p for d in BUILD_PACKAGES for p in (PIPELINE / d).rglob('*.py')
                                                       if not p.name.endswith('_test.py')]
    seen: set[Path] = set()
    while pending:
        path = pending.pop()
        if path in seen:
            continue
        seen.add(path)
        for name in imported(path):
            parts = name.split('.')
            pending += [f for i in range(1, len(parts) + 1) if (f := module_file('.'.join(parts[:i]))) and f not in seen]
    return {str(p.relative_to(ROOT)) for p in seen}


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


def origins_codes(before: dict | None, after: dict | None) -> set[str] | None:
    def entries(doc: dict | None) -> dict[str, list[str]] | None:
        doc = doc or {'sheets': []}
        if set(doc) != {'sheets'}:
            return None
        grouped: dict[str, list[str]] = {}
        for entry in doc['sheets']:
            code = entry.get('jurisdiction')
            if not isinstance(code, str) or not CODE.fullmatch(code):
                return None
            grouped.setdefault(code, []).append(json.dumps(entry, sort_keys=True, ensure_ascii=False))
        return grouped
    old, new = entries(before), entries(after)
    if old is None or new is None:
        return None
    return {code for code in old.keys() | new.keys() if old.get(code) != new.get(code)}


def classify(paths: list[str], seed: Callable[[str], set[str] | None], build: set[str]) -> dict:
    jurisdictions: set[str] = set()
    full = None
    for path in paths:
        if not any(p.match(path) for p in INPUTS) or any(p.search(path) for p in IGNORED):
            continue
        if INGESTION.match(path) and path not in build:
            continue
        if not path.endswith('.py') and any(p.match(path) for p in CONVERTER_DATA):
            continue
        if match := next((m for p in JURISDICTION_PATHS if (m := p.match(path))), None):
            jurisdictions.add(match.group(1))
            continue
        codes = seed(path) if SEEDS.match(path) or path == PROJECT_ORIGINS else None
        if codes is None:
            full = full or path
            continue
        jurisdictions |= codes
    if full:
        return {'mode': 'full', 'jurisdictions': sorted(jurisdictions), 'reason': full}
    if not jurisdictions:
        return {'mode': 'none', 'jurisdictions': []}
    return {'mode': 'jurisdictions', 'jurisdictions': sorted(jurisdictions)}


def path_exists(ref: str, path: str) -> bool:
    return subprocess.run(['git', 'cat-file', '-e', f'{ref}:{path}'], cwd=ROOT, capture_output=True).returncode == 0


def scope(base: str, head: str) -> dict:
    def seed(path: str) -> set[str] | None:
        if path == PROJECT_ORIGINS:
            return origins_codes(*(json.loads(git('show', f'{ref}:{path}')) if path_exists(ref, path) else None
                                   for ref in (base, head)))
        ref = head if path_exists(head, path) else base
        header = (git('show', f'{ref}:{path}').splitlines() or [''])[0]
        return seed_codes(header, git('diff', '--unified=0', base, head, '--', path).splitlines())
    return classify(git('diff', '--name-only', base, head).splitlines(), seed, build_modules())


def declared_fiscal(codes: list[str]) -> list[str]:
    spec = importlib.util.spec_from_file_location('fiscal_inputs', PIPELINE / 'dbt/scripts/fiscal_inputs.py')
    assert spec is not None and spec.loader is not None
    fiscal_inputs = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(fiscal_inputs)
    return sorted({e['meta']['jurisdiction'] for e in fiscal_inputs.collect()} & set(codes))


RELATIONS = ('pipeline/dbt/macros/fiscal_csv_relations.sql', 'pipeline/dbt/macros/fiscal_pdf_relations.sql')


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
    args = parser.parse_args()
    if not (args.database_id or args.local or args.dry_run):
        parser.error('--database-id か --local が要る（--dry-run なら省略できる）')

    if args.all:
        found = {'mode': 'full', 'jurisdictions': []}
    elif args.jurisdiction:
        if bad := [c for c in args.jurisdiction if not re.fullmatch(r'\d{6}', c)]:
            parser.error(f'not a jurisdiction code: {bad}')
        found = {'mode': 'jurisdictions', 'jurisdictions': sorted(set(args.jurisdiction))}
    else:
        base = args.since or git('merge-base', 'origin/main', 'HEAD').strip()
        found = scope(base, 'HEAD')
    print(json.dumps(found, ensure_ascii=False), flush=True)
    if found['mode'] == 'jurisdictions' and not declared_fiscal(found['jurisdictions']):
        print('財政の表を宣言した自治体が無いので build と同期を飛ばす', flush=True)
        return
    if found['mode'] == 'none':
        return
    scoped = [a for code in found['jurisdictions'] for a in ('--jurisdiction', code)] if found['mode'] == 'jurisdictions' else []
    dirty = bool(git('status', '--porcelain', '--', *RELATIONS).strip())
    try:
        run('uv', 'run', 'python', 'dbt/scripts/prepare.py', '--build', '--remote', *scoped)
        run('uv', 'run', 'python', '-m', 'serving.sync_d1',
            *(['--local'] if args.local else ['--database-id', args.database_id] if args.database_id else []),
            *scoped, *(['--dry-run'] if args.dry_run else []),
            *(['--snapshot', args.snapshot] if args.snapshot else []), *(['--verify-all'] if args.verify_all else []))
    finally:
        if scoped and not dirty:
            git('checkout', '--', *RELATIONS)


if __name__ == '__main__':
    main()
