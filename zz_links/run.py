import subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'pipeline'))
from serving.publish import batches, fiscal_tables
if __name__ == '__main__':
    weight = fiscal_tables()
    groups = batches(sorted(weight), weight)
    def one(i):
        return subprocess.run([sys.executable, str(HERE / 'lines.py'), str(HERE / f'out/{i:02}'), *groups[i]], cwd=HERE.parent / 'pipeline', capture_output=True, text=True)
    with ThreadPoolExecutor(3) as pool:
        done = list(pool.map(one, range(len(groups))))
    for d in done: print(d.stdout[-1500:], d.stderr[-1500:] if d.returncode else '')
    sys.exit(any(d.returncode for d in done))
