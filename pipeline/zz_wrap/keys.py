import json, sys
from ingestion.fiscal import manifest, tables

if __name__ == '__main__':
    print(tables.__file__)
    with open(sys.argv[1], 'w') as stream:
        json.dump({p: n for p, n in tables.names(manifest.paths()).items() if n}, stream)
