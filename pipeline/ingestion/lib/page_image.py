from __future__ import annotations

from functools import lru_cache
from pathlib import Path
import subprocess

import numpy as np

DPI = 144


def render(pdf: Path, page: int, dpi: int = DPI, cropped: bool = True) -> np.ndarray:
    file = Path(pdf).stat()
    return _rendered(str(pdf), (file.st_mtime_ns, file.st_size), page, dpi, cropped)


@lru_cache(maxsize=1)
def _rendered(pdf: str, version: tuple[int, int], page: int, dpi: int, cropped: bool) -> np.ndarray:
    data = subprocess.check_output(['pdftoppm', *(['-cropbox'] if cropped else []), '-gray', '-r', str(dpi),
                                    '-f', str(page), '-l', str(page), pdf])
    magic, size, depth, pixels = data.split(b'\n', 3)
    if magic != b'P5' or depth != b'255':
        raise ValueError('Unexpected pdftoppm output; expected 8-bit PGM')
    width, height = map(int, size.split())
    return np.frombuffer(pixels, np.uint8, count=width * height).reshape(height, width)
