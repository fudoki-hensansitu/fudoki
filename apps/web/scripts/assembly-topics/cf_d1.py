"""`cf d1 raw` で D1 を読み書きする小さな部品（議会の論点の topics.py が使う）。

api の D1 の同期（pipeline/serving/sync_d1.py）と同じ流し方を、web の script 用に持ち直したもの（ADR 0059）。
1回の呼び出しで複数の文を batch（1つのトランザクション）として流す。
"""
from __future__ import annotations

import json
import os
import signal
import subprocess
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Iterator

# D1 の1文・1回の呼び出しの上限より小さく取る（sync_d1.py と同じ値）
MAX_BATCH_BYTES = 250_000
REMOTE_PAUSE_SECONDS = 1.0
CF = Path(__file__).resolve().parents[2] / 'node_modules' / '.bin' / 'cf'


def literal(value: Any) -> str:
    if value is None:
        return 'NULL'
    if isinstance(value, bool):
        return '1' if value else '0'
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        if value != value or value in (float('inf'), float('-inf')):
            raise ValueError(f'NaN・無限大は書けない: {value!r}')
        return repr(value)
    if isinstance(value, str):
        if '\x00' in value:
            raise ValueError('NUL を含む文字列は書けない')
        return "'" + value.replace("'", "''") + "'"
    raise TypeError(f'literal にできない値: {value!r}')


def pack(statements: Iterator[str]) -> Iterator[list[dict]]:
    batch: list[dict] = []
    size = 0
    for sql in statements:
        width = len(sql.encode())
        if batch and size + width > MAX_BATCH_BYTES:
            yield batch
            batch, size = [], 0
        batch.append({'sql': sql})
        size += width
    if batch:
        yield batch


def _kill_group(process: subprocess.Popen) -> None:
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass


def _run_until_json(command: list[str], timeout: float = 300) -> tuple[int | None, str, str]:
    """標準出力が JSON として閉じたら終了とみなす。`cf d1 raw --local` は応答のあともプロセスが残ることがある（sync_d1.py と同じ）。"""
    process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
    errors: list[bytes] = []
    watchdog = threading.Timer(timeout, lambda: _kill_group(process))
    watchdog.start()
    threading.Thread(target=lambda: errors.append(process.stderr.read()), daemon=True).start()
    data = b''
    while chunk := os.read(process.stdout.fileno(), 1 << 16):
        data += chunk
        if data.lstrip().startswith(b'['):
            try:
                json.loads(data)
            except ValueError:
                continue
            watchdog.cancel()
            _kill_group(process)
            process.wait()
            return None, data.decode(), ''
    watchdog.cancel()
    code = process.wait()
    return code, data.decode(), b''.join(errors).decode()


class D1:
    """1つの D1。local なら persist_to の miniflare の状態を読み書きする。"""

    def __init__(self, database_id: str, local: bool = False, persist_to: Path | None = None, name: str = ''):
        self.command = [str(CF), 'd1', 'raw', database_id]
        self.local = local
        if local:
            self.command += ['--local', '--persist-to', str(persist_to)]
        self.name = name or database_id
        self.calls = 0

    def batch(self, statements: list[dict], retries: int = 5) -> list[dict]:
        if not self.local and self.calls:
            time.sleep(REMOTE_PAUSE_SECONDS)
        self.calls += 1
        with tempfile.NamedTemporaryFile('w', suffix='.json', encoding='utf-8') as file:
            json.dump(statements, file, ensure_ascii=False)
            file.flush()
            for attempt in range(retries):
                code, stdout, stderr = _run_until_json([*self.command, '--batch', f'@{file.name}'])
                if code in (0, None):
                    break
                print(f'  cf 失敗 {attempt + 1} 回目: {stdout[-200:]}{stderr[-200:]}'.replace(chr(10), ' '), flush=True)
                if attempt == retries - 1:
                    raise RuntimeError(f'cf d1 raw が失敗した: {stdout[:2000]}{stderr[:2000]}')
                time.sleep(10 * (attempt + 1))  # overloaded は10秒の窓なので、窓をまたいで待つ
        results = json.loads(stdout)
        if len(results) != len(statements) or not all(r.get('success') for r in results):
            raise RuntimeError(f'cf d1 raw の結果が不正: {stdout[:2000]}')
        return results
