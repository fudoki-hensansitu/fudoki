from collections import defaultdict

SCOPE = 'document'
OPTIONS = {'const': True}


def take(nodes: list[dict], amounts: list[dict]) -> list:
    from ingestion.generic.tree import Glyph, normalize
    breakdown = {n['axis_header'] for n in nodes if n['axis_header'] != '科目'}
    if not breakdown:
        return []
    subject = {n['node_key'] for n in nodes if n['axis_header'] == '科目'}
    parents = {(n['parent_node_key'], n['axis_header']) for n in nodes if n['axis_header'] != '科目'}
    by_node: dict[str, list[dict]] = defaultdict(list)
    for amount in amounts:
        if amount['node_key'] in subject:
            by_node[amount['node_key']].append(amount)
    repeated = []
    for key, own in by_node.items():
        columns = [a for a in own if a['header_path'].split('／')[0] not in breakdown]
        for amount in list(own):
            axis = amount['header_path'].split('／')[0]
            if axis not in breakdown or (key, axis) in parents or amount['x0'] is None:
                continue
            if not any(normalize(a['amount_text']) == normalize(amount['amount_text']) for a in columns):
                continue
            amounts.remove(amount)
            repeated.append(Glyph(amount['amount_text'], amount['x0'], amount['y0'], amount['x1'], amount['y1'],
                                  amount['physical_page'], 0.0))
    return repeated
