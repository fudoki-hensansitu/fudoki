from __future__ import annotations

import ast
import hashlib
import re
from collections.abc import Callable, Iterable
from pathlib import Path

from ingestion.paths import PIPELINE

DATA_SUFFIXES = ('.json', '.toml', '.swift')

_DERIVED: dict[tuple[str, str, str], object] = {}


def derived(kind: str, path: Path, make):
    data = path.read_bytes()
    key = (kind, str(path), hashlib.sha256(data).hexdigest())
    if key not in _DERIVED:
        _DERIVED[key] = make(data)
    return _DERIVED[key]


def tree(path: Path) -> ast.Module:
    return derived('tree', path, lambda data: ast.parse(data.decode()))


def sha_code(path: Path) -> str:
    if path.suffix != '.py':
        with path.open('rb') as stream:
            return hashlib.file_digest(stream, 'sha256').hexdigest()
    return derived('sha_code', path, lambda data: _sha_tree(data.decode()))


def _sha_tree(text: str) -> str:
    parsed = ast.parse(text)
    for node in ast.walk(parsed):
        if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)) and node.body:
            first = node.body[0]
            if isinstance(first, ast.Expr) and isinstance(first.value, ast.Constant) and isinstance(first.value.value, str):
                node.body = node.body[1:] or [ast.Pass()]
    return hashlib.sha256(ast.dump(parsed, include_attributes=False).encode()).hexdigest()


def references(path: Path, *, root: Path = PIPELINE, top_level: bool = False) -> list[list[str] | str]:
    def make(data: bytes) -> list[list[str] | str]:
        package = path.relative_to(root).parent.parts
        found: list[list[str] | str] = []
        module_tree = tree(path)
        for node in module_tree.body if top_level else ast.walk(module_tree):
            modules = []
            if isinstance(node, ast.Import):
                modules = [alias.name for alias in node.names]
            elif isinstance(node, ast.ImportFrom):
                module = node.module or ''
                if node.level:
                    module = '.'.join([*package[:len(package) - node.level + 1], *([module] if module else [])])
                if module:
                    modules = [module, *(f'{module}.{alias.name}' for alias in node.names)]
            elif isinstance(node, ast.Constant) and isinstance(node.value, str):
                if node.value.startswith('ingestion.'):
                    modules = [node.value]
                if node.value.endswith(DATA_SUFFIXES):
                    found.append(node.value)
            if modules:
                found.append(modules)
        return found
    return derived(f'references:{root}:{top_level}', path, make)


def module_file(name: str, roots: tuple[Path, ...] = (PIPELINE,)) -> Path | None:
    for root in roots:
        target = root.joinpath(*name.split('.'))
        candidate = target / '__init__.py' if target.is_dir() else target.with_suffix('.py')
        if candidate.is_file():
            return candidate
    return None


def targets(path: Path, *, roots: tuple[Path, ...] = (PIPELINE,), top_level: bool = False) -> list[Path]:
    def make(data: bytes) -> list[Path]:
        found = [roots[0] / parent / '__init__.py' for parent in path.relative_to(roots[0]).parents]
        for reference in references(path, root=roots[0], top_level=top_level):
            if isinstance(reference, str):
                found.append(path.with_suffix(reference) if reference.startswith('.') else path.parent / reference)
            else:
                found.extend(file for module in reference if (file := module_file(module, roots)))
        return found
    return derived(f'targets:{roots}:{top_level}', path, make)


def closure(entries: Iterable[Path], *, roots: tuple[Path, ...] = (PIPELINE,),
            follow: Callable[[Path, Path], bool] = lambda importer, target: True,
            more: Callable[[Path], Iterable[Path]] = lambda path: (),
            top_level: Callable[[Path], bool] = lambda path: False) -> set[Path]:
    pending = list(entries)
    found: set[Path] = set()
    while pending:
        path = pending.pop()
        if path in found:
            continue
        found.add(path)
        pending.extend(more(path))
        if path.suffix == '.py':
            pending.extend(target for target in targets(path, roots=roots, top_level=top_level(path))
                           if target.is_file() and follow(path, target) and target not in found)
    return found


def packages(files: Iterable[Path]) -> list[str]:
    from importlib.metadata import packages_distributions, version

    distributions = packages_distributions()
    names = {re.sub(r'[-_.]+', '-', name).lower() for path in files if path.suffix == '.py' for reference in references(path)
             if not isinstance(reference, str) for name in distributions.get(reference[0].split('.')[0], [])}
    return sorted(f'{name} {version(name)}' for name in names)


def fingerprint(files: Iterable[Path], *salt: str) -> str:
    files = sorted(files)
    digest = hashlib.sha256('\n'.join([*salt, *packages(files)]).encode())
    for path in files:
        digest.update(f'{path.relative_to(PIPELINE)} {sha_code(path)}\n'.encode())
    return digest.hexdigest()[:16]
