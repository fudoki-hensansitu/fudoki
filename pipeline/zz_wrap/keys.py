import json, sys
from ingestion.fiscal import manifest, tables
print(json.dumps({p: n for p, n in tables.names(manifest.paths()).items() if n}), file=open(sys.argv[1], 'w'))
