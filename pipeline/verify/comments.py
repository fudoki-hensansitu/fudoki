import argparse
import ast
import io
import re
import subprocess
import sys
import tokenize
from dataclasses import dataclass
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
SHEBANG_OR_ENCODING = re.compile(r'#!|#.*coding[:=]')


@dataclass(frozen=True)
class Prose:
    path: str
    line: int
    end_line: int
    column: int
    kind: str


def tracked_python() -> list[str]:
    listed = subprocess.run(['git', 'ls-files', '*.py'], cwd=REPO, check=True, capture_output=True, text=True)
    return listed.stdout.split()


def cli_help(tree: ast.Module) -> bool:
    return any(isinstance(node, ast.Name) and node.id == '__doc__' for node in ast.walk(tree))


def docstrings(path: str, tree: ast.Module) -> list[Prose]:
    keep = tree.body[0] if cli_help(tree) and tree.body else None
    return [
        Prose(path, node.lineno, node.end_lineno, node.col_offset, 'docstring')
        for node in ast.walk(tree)
        if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant)
        and isinstance(node.value.value, str) and node is not keep
    ]


def comments(path: str, source: str) -> list[Prose]:
    found = []
    for token in tokenize.generate_tokens(io.StringIO(source).readline):
        if token.type != tokenize.COMMENT:
            continue
        line, column = token.start
        if line <= 2 and SHEBANG_OR_ENCODING.match(token.string):
            continue
        found.append(Prose(path, line, line, column, 'comment'))
    return found


def prose(path: str) -> list[Prose]:
    source = (REPO / path).read_text(encoding='utf-8')
    return comments(path, source) + docstrings(path, ast.parse(source, path))


def blank(line: str) -> bool:
    return line.strip() == ''


def removed(source: str, found: list[Prose]) -> str:
    lines = source.splitlines(keepends=True)
    drop: set[int] = set()
    for item in found:
        first = lines[item.line - 1]
        if item.kind == 'comment' and not blank(first[: item.column]):
            ending = first[len(first.rstrip('\r\n')) :]
            lines[item.line - 1] = first[: item.column].rstrip() + ending
            continue
        drop.update(range(item.line - 1, item.end_line))
    kept: list[str] = []
    for index, line in enumerate(lines):
        if index in drop:
            continue
        if blank(line) and (not kept or blank(kept[-1])) and index - 1 in drop:
            continue
        kept.append(line)
    while kept and blank(kept[0]):
        kept.pop(0)
    return ''.join(kept)


def fix(path: str) -> None:
    file = REPO / path
    source = file.read_text(encoding='utf-8')
    found = prose(path)
    if not found:
        return
    text = removed(source, found)
    try:
        ast.parse(text)
    except SyntaxError:
        text = add_pass(text)
    file.write_text(text, encoding='utf-8')


def add_pass(text: str) -> str:
    lines = text.splitlines(keepends=True)
    for _ in range(len(lines)):
        try:
            ast.parse(''.join(lines))
            break
        except IndentationError as error:
            header = error.lineno - 2
            while header >= 0 and blank(lines[header]):
                header -= 1
            indent = len(lines[header]) - len(lines[header].lstrip())
            lines.insert(header + 1, ' ' * (indent + 4) + 'pass\n')
    return ''.join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description='Python のコメントと docstring を見つける。--fix で消す')
    parser.add_argument('--fix', action='store_true')
    args = parser.parse_args()
    paths = tracked_python()
    if args.fix:
        for path in paths:
            fix(path)
    found = [item for path in paths for item in prose(path)]
    for item in found:
        print(f'{item.path}:{item.line}:{item.column + 1}: {item.kind} を書かない。名前・型・構造で伝え、理由は PR 本文と commit message に残す')
    return 1 if found else 0


if __name__ == '__main__':
    sys.exit(main())
