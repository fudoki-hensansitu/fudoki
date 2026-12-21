import os, subprocess, sys, threading, time, json
cmd = sys.argv[1:]
PAGE = os.sysconf('SC_PAGE_SIZE')
def tree(root):
    kids, rss, names = {}, {}, {}
    for p in filter(str.isdigit, os.listdir('/proc')):
        try:
            s = open(f'/proc/{p}/stat').read(); name = s[s.index('(')+1:s.rindex(')')]; f = s[s.rindex(')')+2:].split()
            kids.setdefault(int(f[1]), []).append(int(p)); rss[int(p)] = int(f[21]) * PAGE
            names[int(p)] = open(f'/proc/{p}/cmdline').read().replace('\0', ' ')[:120] or name
        except (OSError, ValueError): pass
    out, todo = {}, [root]
    while todo:
        p = todo.pop(); out[p] = rss.get(p, 0); todo += kids.get(p, [])
    top = max(out, key=out.get)
    return sum(out.values()), out[top], names.get(top, '')
def used():
    m = {l.split(':')[0]: int(l.split()[1]) * 1024 for l in open('/proc/meminfo')}
    return m['MemTotal'] - m['MemAvailable']
base = used(); t0 = time.time(); proc = subprocess.Popen(cmd)
peak = {'tree': (0,), 'one': (0,), 'system': (0,)}
while proc.poll() is None:
    total, one, name = tree(proc.pid); now = round(time.time() - t0)
    for k, v in (('tree', total), ('one', one), ('system', used())):
        if v > peak[k][0]: peak[k] = (v, now, name)
    time.sleep(0.3)
print('MEASURE', json.dumps({'seconds': round(time.time() - t0), 'exit': proc.returncode, 'system_base_gb': round(base/2**30, 2),
      **{k: {'gb': round(v[0]/2**30, 2), 'at': v[1], 'top': v[2]} for k, v in peak.items()}}))
sys.exit(proc.returncode)
