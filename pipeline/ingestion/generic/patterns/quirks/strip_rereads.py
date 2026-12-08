import re

SCOPE = 'document'
OPTIONS = {'const': True}
SHARED = .5
ALIKE = .5
STRIP = re.compile(r':result(\d+):')


def _overlap(a, b) -> float:
    width = min(a[2], b[2]) - max(a[0], b[0])
    height = min(a[3], b[3]) - max(a[1], b[1])
    smaller = min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]))
    return width * height / smaller if width > 0 and height > 0 and smaller > 0 else 0.0


def _alike(a: str, b: str) -> bool:
    short, long = sorted((''.join(a.split()), ''.join(b.split())), key=len)
    return bool(short) and sum(1 for c in short if c in long) >= ALIKE * len(short)


def rereads(observation_page: dict, gone: set[str]) -> set[str]:
    spans = {a['id']: a.get('strips_px') for a in observation_page.get('attempts', ())}
    readings = []
    for region in observation_page['regions']:
        for o in region['observations']:
            found = STRIP.search(o['id'])
            strips = spans.get(o.get('attempt_id'))
            if o['kind'] == 'region' and o['id'] not in gone and o.get('bbox_px') and found and strips:
                k = int(found.group(1))
                if k < len(strips):
                    middle = (o['bbox_px'][0] + o['bbox_px'][2]) / 2
                    readings.append((o, o['attempt_id'], k, min(middle - strips[k][0], strips[k][1] - middle)))
    dropped = set()
    for a, attempt, k, margin_a in readings:
        for b, other, j, margin_b in readings:
            if other != attempt or j != k + 1 or a['id'] in dropped or b['id'] in dropped:
                continue
            if _overlap(a['bbox_px'], b['bbox_px']) >= SHARED and _alike(a['raw_text'], b['raw_text']):
                dropped.add(b['id'] if margin_a >= margin_b else a['id'])
    observations = [o for region in observation_page['regions'] for o in region['observations']]
    return dropped | {o['id'] for o in observations if o.get('parent_id') in dropped}
