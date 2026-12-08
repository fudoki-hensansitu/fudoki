from __future__ import annotations

import ctypes
import fcntl
import hashlib
import json
import os
import time
from pathlib import Path
from typing import Callable, Iterable

HEAVY = frozenset({'convert', 'refresh', 'ocr'})
ENV = 'FUDOKI_HEAVY_LOCK'
MAX_CONCURRENT = 2
MAX_PRESSURE_LEVEL = 1


def default_path() -> Path:
    base = Path(os.environ.get('XDG_STATE_HOME') or Path.home() / '.local' / 'state')
    return base / 'fudoki' / 'heavy.lock'


def memory_pressure_level() -> int | None:
    try:
        value, size = ctypes.c_int(), ctypes.c_size_t(ctypes.sizeof(ctypes.c_int))
        libc = ctypes.CDLL(None, use_errno=True)
        if libc.sysctlbyname(b'kern.memorystatus_vm_pressure_level', ctypes.byref(value),
                             ctypes.byref(size), None, 0) != 0:
            return None
        return value.value
    except (OSError, AttributeError, TypeError):
        return linux_pressure_level()


def linux_pressure_level(path: Path = Path('/proc/pressure/memory')) -> int | None:
    try:
        for line in path.read_text().splitlines():
            if line.startswith('some '):
                stalled = float(dict(item.split('=') for item in line.split()[1:])['avg10'])
                return 1 if stalled < 10 else 2 if stalled < 40 else 4
    except (OSError, KeyError, ValueError):
        return None
    return None


class Holder:

    def __init__(self, stream, path: Path, extra=()):
        self.stream, self.path, self.extra = stream, path, list(extra)
        self.closed = False

    def close(self) -> None:
        if self.closed:
            return
        self.closed = True
        for stream in [self.stream, *self.extra]:
            try:
                stream.seek(0)
                stream.truncate()
            finally:
                stream.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


def _slot(path: Path, index: int) -> Path:
    return path.with_name(f'{path.name}.slot.{index}')


def _target(path: Path, manifest: Path) -> Path:
    digest = hashlib.sha256(str(Path(manifest).resolve()).encode()).hexdigest()[:16]
    return path.with_name(f'{path.name}.target.{digest}')


def _try_lock(target: Path):
    for attempt in range(3):
        stream = target.open('a+', encoding='utf-8')
        try:
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return stream
        except BlockingIOError:
            stream.close()
        if target.read_text(encoding='utf-8').strip():
            return None
        time.sleep(0.02)
    return None


def _holder_of(target: Path) -> str | None:
    if not target.exists():
        return None
    stream = _try_lock(target)
    if stream is not None:
        stream.close()
        return None
    try:
        return target.read_text(encoding='utf-8').strip() or 'another run'
    except OSError:
        return 'another run'


def _others(path: Path, mine: Path | None) -> list[str]:
    targets = [path] + [_slot(path, i) for i in range(MAX_CONCURRENT)]
    return [info for target in targets if target != mine and (info := _holder_of(target))]


def _refuse(reason: str, holders: list[str], target: Path) -> SystemExit:
    return SystemExit(
        f'Heavy run refused ({reason}). Holders [{target.parent}]: {"; ".join(holders) or "none"}. '
        'Wait for them to finish and run again; do not delete the lock files.')


def _write(stream, command: str) -> None:
    stream.seek(0)
    stream.truncate()
    stream.write(json.dumps({'pid': os.getpid(), 'command': command, 'cwd': str(Path.cwd())},
                            ensure_ascii=False))
    stream.flush()


def _lock_targets(base: Path, command: str, targets: Iterable[Path]) -> list:
    streams = []
    for manifest in targets:
        target = _target(base, manifest)
        stream = _try_lock(target)
        if stream is None:
            for held in streams:
                held.close()
            raise _refuse(f'same target: {manifest} is already in use',
                          [_holder_of(target) or 'another run'], base)
        _write(stream, command)
        streams.append(stream)
    return streams


def acquire(command: str, path: Path | None = None,
            pressure: Callable[[], int | None] = memory_pressure_level,
            targets: Iterable[Path] = ()) -> Holder | None:
    if command not in HEAVY:
        return None
    base = Path(path or os.environ.get(ENV) or default_path())
    base.parent.mkdir(parents=True, exist_ok=True)
    if command == 'ocr':
        stream = _try_lock(base)
        if stream is None:
            raise _refuse('OCR exclusion: another OCR is running', _others(base, None), base)
        running = _others(base, base)
        if running:
            stream.close()
            raise _refuse('OCR exclusion: convert/refresh is running', running, base)
        try:
            extra = _lock_targets(base, command, targets)
        except SystemExit:
            stream.close()
            raise
        _write(stream, command)
        return Holder(stream, base, extra)
    held = None
    for index in range(MAX_CONCURRENT):
        held = _slot(base, index)
        stream = _try_lock(held)
        if stream is not None:
            break
    else:
        raise _refuse(f'concurrency limit: {MAX_CONCURRENT} convert/refresh runs are already running',
                      _others(base, None), base)
    try:
        extra = _lock_targets(base, command, targets)
        others = _others(base, held)
        if others:
            level = pressure()
            if level is None or level > MAX_PRESSURE_LEVEL:
                shown = 'unreadable' if level is None else f'level {level} > {MAX_PRESSURE_LEVEL}'
                for stream_ in extra:
                    stream_.close()
                raise _refuse(f'memory pressure: {shown}', others, base)
    except SystemExit:
        stream.close()
        raise
    _write(stream, command)
    return Holder(stream, held, extra)
