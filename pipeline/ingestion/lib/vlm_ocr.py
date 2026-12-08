from __future__ import annotations

from pathlib import Path
import subprocess
import tempfile
import time

MODEL = 'codex/gpt-6-luna'
UNREADABLE = 'UNREADABLE'
ATTEMPTS = 5
SYSTEM = 'You read printed text in images and answer only with that text.'
TEXT_PROMPT = ('画像は日本の決算書の表の一部を切り出したものです。印字されている文字を原文のまま答えてください。'
               '横線1本だけの字や記号も文字として扱います。文字以外は書かないでください。'
               '読めない場合は UNREADABLE と答えてください。')


def read(pdf: Path, page: int, box: tuple[float, float, float, float], prompt: str = TEXT_PROMPT, *,
         model: str = MODEL, margin: float = 4.0, dpi: int = 300) -> str:
    x0, y0, x1, y1 = box
    scale = dpi / 72
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp) / 'crop'
        subprocess.run(['pdftoppm', '-cropbox', '-r', str(dpi), '-f', str(page), '-l', str(page),
                        '-x', str(int(max(0.0, x0 - margin) * scale)), '-y', str(int(max(0.0, y0 - margin) * scale)),
                        '-W', str(int((x1 - x0 + 2 * margin) * scale)), '-H', str(int((y1 - y0 + 2 * margin) * scale)),
                        '-png', '-singlefile', str(pdf), str(root)], check=True)
        image = root.with_suffix('.png')
        if model.startswith('codex/'):
            answer_file = Path(tmp) / 'answer.txt'
            command = ['codex', 'exec', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config',
                       '-s', 'read-only', '-m', model.removeprefix('codex/'), '-c', 'model_reasoning_effort=low',
                       '-i', str(image), '-o', str(answer_file), prompt]
        else:
            answer_file = None
            command = ['pi', '-p', '--no-session', '--no-tools', '--no-extensions', '--no-skills',
                       '--no-context-files', '--no-prompt-templates', '--system-prompt', SYSTEM,
                       '--model', model, '@' + str(image), prompt]
        error = ''
        for attempt in range(ATTEMPTS):
            try:
                run = subprocess.run(command, capture_output=True, text=True, timeout=60, stdin=subprocess.DEVNULL,
                                     cwd=tmp)
            except subprocess.TimeoutExpired:
                error = 'timed out'
            else:
                if not run.returncode:
                    return (answer_file.read_text() if answer_file else run.stdout).strip()
                error = run.stderr[-300:]
                if not any(word in error for word in ('429', 'navailable', 'rate')):
                    break
            time.sleep(10 * 2 ** attempt)
    raise RuntimeError(f'{command[0]} failed: {error}')
