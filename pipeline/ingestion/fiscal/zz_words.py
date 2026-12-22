from __future__ import annotations

import sys
from pathlib import Path

from ingestion.fiscal import manifest, run, storage
from ingestion.generic.observe import observe

WANT = [
    ('133621/2023/settlement', 'general-settlement', [118, 119, 120, 132, 133, 134, 138, 139, 140]),
    ('133621/2023/settlement', 'national-health-insurance-business-settlement', [178, 179, 180]),
    ('133621/2023/settlement', 'septic-settlement', [246, 247, 248]),
    ('133621/2024/settlement', 'general-settlement', [102, 103, 104]),
    ('133621/2024/settlement', 'long-term-care-business-settlement', [238, 239, 240, 241, 242]),
    ('133621/2025/settlement', 'general-settlement', [82, 83, 84, 120, 121, 122, 124, 125, 126]),
    ('134015/2023/settlement', 'general-settlement', [57, 58, 59, 74, 75, 76, 91, 92, 93]),
    ('134015/2025/settlement', 'general-settlement', [73, 74, 75, 113, 114, 115]),
    ('134015/2023/initial', 'general-initial', [115, 116]),
    ('134015/2024/initial', 'general-initial', [117, 118, 119]),
    ('132136/2026/initial', 'general-initial', [69, 70, 71]),
    ('132217/2025/settlement', 'general-settlement', [324, 325, 326, 327]),
]


def main():
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    out = []
    for name, ident, pages in WANT:
        path = Path('ingestion/fiscal/jurisdictions') / name / 'expenditure.json'
        document = storage.attach(manifest.read(path), storage.read_receipts() or {})
        conversion = next(c for c in document['conversions'] if c['id'] == ident)
        originals = run.original_files(document, remote=True, conversion_ids={ident})
        source = manifest.resolved_inputs(document, conversion, manifest.selection_for(document))[0]
        out.append(f'## {name} {ident}')
        for page in observe(Path(originals[source['sha256']]), pages):
            lines = {}
            for w in sorted(page.words, key=lambda w: (w.y0, w.x0)):
                if w.text.strip():
                    key = next((k for k in lines if abs(k - w.y0) < 3), w.y0)
                    lines.setdefault(key, []).append(w)
            keys = sorted(lines)
            shown = keys[:14] + [None] + keys[-9:]
            out.append(f'-- p{page.number} {page.width:.0f}x{page.height:.0f}')
            for k in shown:
                out.append('…' if k is None else f'{k:.0f}: ' + ' '.join(f'{"".join(w.text.split())}@{w.x0:.0f}-{w.x1:.0f}' for w in sorted(lines[k], key=lambda w: w.x0)))
    text = '\n'.join(out).encode()
    for i in range(0, len(text), 60000):
        (folder / f'w{i // 60000}.txt').write_text(text[i:i + 60000].decode(errors='ignore'))


if __name__ == '__main__':
    main()
