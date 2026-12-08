import re
import subprocess
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
MAIN = re.compile(r'''^if\s+__name__\s*==\s*['"]__main__['"]\s*:''', re.MULTILINE)


def clis() -> list[Path]:
    listed = subprocess.run(['git', 'ls-files', '*.py'], cwd=REPO, check=True, capture_output=True, text=True)
    paths = (REPO / line for line in listed.stdout.split())
    return [path for path in paths
            if not path.match('*_test.py') and MAIN.search(path.read_text(encoding='utf-8'))]


def invocation(path: Path) -> tuple[list[str], Path]:
    if not (path.parent / '__init__.py').exists():
        return [sys.executable, str(path), '--help'], REPO
    top = path.parent
    while (top.parent / '__init__.py').exists():
        top = top.parent
    module = '.'.join(path.relative_to(top.parent).with_suffix('').parts)
    return [sys.executable, '-m', module, '--help'], top.parent


def run(path: Path) -> subprocess.CompletedProcess:
    command, cwd = invocation(path)
    return subprocess.run(command, cwd=cwd, capture_output=True, text=True, timeout=120)


class CliHelpTest(unittest.TestCase):
    def test_every_cli_starts_with_help(self):
        paths = clis()
        self.assertTrue(paths)
        with ThreadPoolExecutor() as pool:
            results = list(pool.map(run, paths))
        for path, result in zip(paths, results):
            with self.subTest(path=str(path.relative_to(REPO))):
                self.assertEqual(result.returncode, 0,
                                 f'{path.relative_to(REPO)} --help failed:\n{result.stderr[-2000:]}')


if __name__ == '__main__':
    unittest.main()
