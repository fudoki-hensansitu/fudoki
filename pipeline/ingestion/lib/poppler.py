from __future__ import annotations

import re
import shutil
import subprocess
import tomllib
from pathlib import Path

MISE = Path(__file__).resolve().parents[3] / 'mise.toml'
TOOL = 'conda:poppler'
INSTALL = 'Run `mise install` and convert with mise on PATH (`mise activate`, or `mise exec -- ...`).'


def pinned(tool: str = TOOL) -> str:
    spec = tomllib.loads(MISE.read_text())['tools'][tool]
    return spec['version'] if isinstance(spec, dict) else spec


def installed() -> str | None:
    try:
        result = subprocess.run(['pdftotext', '-v'], capture_output=True, text=True, check=False)
    except FileNotFoundError:
        return None
    found = re.search(r'pdftotext version (\S+)', result.stdout + result.stderr)
    return found.group(1) if found else None


def unfixed_library() -> Path | None:
    found = shutil.which('pdftotext')
    if not found:
        return None
    if '/mise/shims/' in found:
        found = subprocess.run(['mise', 'which', 'pdftotext'], capture_output=True, text=True, check=False).stdout.strip()
    prefix = Path(found).resolve().parent.parent
    padded = f'{prefix}/share/poppler'.encode() + b'\0' * 32
    if not (prefix / 'conda-meta').is_dir():
        return None
    for library in [*prefix.glob('lib/libpoppler.so.*'), *prefix.glob('lib/libpoppler.*.dylib')]:
        if not library.is_symlink() and padded in library.read_bytes():
            return library
    return None


def require() -> None:
    want, have = pinned(), installed()
    if have != want:
        raise SystemExit(f'pdftotext {have or "not found"} is not the pinned Poppler {want} ({TOOL} in mise.toml). {INSTALL}')
    if library := unfixed_library():
        raise SystemExit(f'{library} cannot find its CJK data. Run `mise install -f {TOOL}@{want}` so that '
                         'pipeline/scripts/fix_poppler_datadir.py runs.')
