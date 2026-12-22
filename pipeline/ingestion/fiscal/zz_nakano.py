import subprocess
from pathlib import Path

from ingestion.fiscal import manifest
from ingestion.fiscal.run import original_files

BASE = Path(__file__).parent / 'jurisdictions/131148'
WANTED = {
    '2026/initial': [9, 78, 79, 80, 82, 83, 188, 189, *range(190, 208)],
    '2025/settlement': [120, 121, *range(160, 190)],
}
for key, pages in WANTED.items():
    files = original_files(manifest.read(BASE / key / 'expenditure.json'), remote=True)
    for sha, path in files.items():
        for page in pages:
            text = subprocess.run(['pdftotext', '-layout', '-f', str(page), '-l', str(page), path, '-'],
                                  capture_output=True, text=True, check=True).stdout
            print(f'@@@ {key} {sha[:8]} p{page}')
            print(text)
