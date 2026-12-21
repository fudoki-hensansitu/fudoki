from ingestion.lib.parquet import ParquetColumn

NODE_COLUMNS = tuple(ParquetColumn(name, kind) for name, kind in (
    ('node_key', 'VARCHAR'), ('parent_node_key', 'VARCHAR'), ('axis_header', 'VARCHAR'),
    ('depth', 'BIGINT'), ('level_header', 'VARCHAR'), ('code_text', 'VARCHAR'),
    ('name_text', 'VARCHAR'), ('physical_page', 'BIGINT'),
    ('x0', 'DOUBLE'), ('y0', 'DOUBLE'), ('x1', 'DOUBLE'), ('y1', 'DOUBLE')))
DEPARTMENT_COLUMN = ParquetColumn('department_text', 'VARCHAR')


def node_columns(nodes) -> tuple:
    return NODE_COLUMNS + ((DEPARTMENT_COLUMN,) if any(node.get('department_text') for node in nodes) else ())


def node_rows(nodes) -> list[dict]:
    columns = node_columns(nodes)
    return [{column.name: node.get(column.name) for column in columns} for node in nodes]


AMOUNT_COLUMNS = tuple(ParquetColumn(name, kind) for name, kind in (
    ('node_key', 'VARCHAR'), ('header_path', 'VARCHAR'), ('amount_text', 'VARCHAR'),
    ('unit_text', 'VARCHAR'), ('physical_page', 'BIGINT'),
    ('x0', 'DOUBLE'), ('y0', 'DOUBLE'), ('x1', 'DOUBLE'), ('y1', 'DOUBLE')))
