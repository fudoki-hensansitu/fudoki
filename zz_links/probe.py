import sys, json
from cmp import rows, run
data = [r for r in rows(sys.argv[1:]) if r[2] == '132012']
got = {v: run(v, data) for v in ('v_hamura', 'v_hachi2@staff', 'v_hachi3@staff', 'v_hachi4@staff')}
for r in sorted(data, key=lambda r: (r[5:9], r[4], r[3], r[11])):
    if '議員報酬' in r[10] or (r[10].startswith('職員費') and r[3] >= 2025):
        print(r[3], r[4], r[5], r[8], r[10], r[12], *(f'{got[v][r[0]][0][:6]}{got[v][r[0]][1][0]}' for v in got), sep=' | ')
