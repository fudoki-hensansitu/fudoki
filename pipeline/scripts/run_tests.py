import argparse
import subprocess
import sys
import unittest
from pathlib import Path

PIPELINE = Path(__file__).resolve().parents[1]
ROOTS = (PIPELINE, PIPELINE / 'dbt/scripts', PIPELINE / 'scripts')
PATTERN = '*_test.py'


def tracked_tests() -> set[Path]:
    listed = subprocess.run(['git', 'ls-files', PATTERN, f'**/{PATTERN}'], cwd=PIPELINE,
                            check=True, capture_output=True, text=True)
    return {(PIPELINE / line).resolve() for line in listed.stdout.split()}


def modules(suite: unittest.TestSuite) -> set[str]:
    found = set()
    for item in suite:
        if isinstance(item, unittest.TestSuite):
            found |= modules(item)
        else:
            found.add(type(item).__module__)
    return found


def main() -> int:
    argparse.ArgumentParser(description='pipeline の Python の test を全部走らせる').parse_args()
    loader = unittest.TestLoader()
    suites = [loader.discover(str(root), pattern=PATTERN, top_level_dir=str(root)) for root in ROOTS]
    if loader.errors:
        print('\n'.join(loader.errors), file=sys.stderr)
        return 1
    loaded = {Path(sys.modules[name].__file__).resolve() for suite in suites for name in modules(suite)}
    missed = sorted(str(path.relative_to(PIPELINE)) for path in tracked_tests() - loaded)
    if missed:
        print('Not loaded by any test root: ' + ', '.join(missed), file=sys.stderr)
        return 1
    result = unittest.TextTestRunner(verbosity=1).run(unittest.TestSuite(suites))
    return 0 if result.wasSuccessful() else 1


if __name__ == '__main__':
    sys.exit(main())
