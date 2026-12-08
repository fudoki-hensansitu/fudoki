import os
import subprocess
import sys
from pathlib import Path

root = Path(os.environ.get('MISE_TOOL_INSTALL_PATH') or sys.argv[1])
datadir = f'{root}/share/poppler'.encode()
libraries = [path for pattern in ('lib/libpoppler.so.*', 'lib/libpoppler.*.dylib')
             for path in root.glob(pattern) if not path.is_symlink()]
patched = fixed = 0
for library in libraries:
    data = bytearray(library.read_bytes())
    start = data.find(datadir + b'\0')
    if start < 0:
        fixed += datadir + b'/' in data
        continue
    end = start + len(datadir)
    while data[end] == 0:
        end += 1
    width = end - start - 1
    data[start:start + width] = datadir + b'/' * (width - len(datadir))
    library.write_bytes(bytes(data))
    if sys.platform == 'darwin':
        subprocess.run(['codesign', '--force', '--sign', '-', str(library)], check=True)
    patched += 1
if patched + fixed != 1:
    sys.exit(f'{root}: expected one libpoppler holding {datadir.decode()}, found {patched} to patch and {fixed} patched')
if not (root / 'share/poppler/cMap/Adobe-Japan1').is_dir():
    sys.exit(f'{root}: no Japanese CJK data (share/poppler/cMap/Adobe-Japan1)')
