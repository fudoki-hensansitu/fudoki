from __future__ import annotations

import os
import tempfile
from dataclasses import dataclass
from itertools import islice
from pathlib import Path
from typing import Iterable, Mapping, Sequence


_PYTHON_TYPES = {"VARCHAR": (str,), "BIGINT": (int,), "INTEGER": (int,),
                 "DOUBLE": (int, float), "BOOLEAN": (bool,)}
_ARROW_TYPES = {"VARCHAR": "string", "BIGINT": "int64", "INTEGER": "int32",
                "DOUBLE": "float64", "BOOLEAN": "bool_"}


@dataclass(frozen=True)
class ParquetColumn:
    name: str
    type: str = "VARCHAR"
    nullable: bool = True

    def __post_init__(self) -> None:
        if not isinstance(self.name, str) or not self.name or "\0" in self.name:
            raise ValueError("Column name must be nonempty and contain no null byte")
        if self.type not in _PYTHON_TYPES or type(self.nullable) is not bool:
            raise ValueError("Choose an explicit supported column type and nullability")

    def validate(self, value: object) -> None:
        if value is None:
            if not self.nullable:
                raise ValueError(f"{self.name} does not allow NULL")
            return
        if type(value) not in _PYTHON_TYPES[self.type]:
            raise ValueError(f"{self.name} requires {self.type}; implicit coercion is disabled")


def _quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def write_parquet(path: Path, rows: Iterable[Mapping[str, object]], *,
                  columns: Sequence[ParquetColumn], batch_size: int = 1000) -> int:
    import duckdb
    import pyarrow

    names = tuple(column.name for column in columns)
    name_set = set(names)
    folded_names = {name.lower() for name in names}
    if not names or len(folded_names) != len(names):
        raise ValueError("Parquet columns must be nonempty and distinct")
    if type(batch_size) is not int or batch_size < 1:
        raise ValueError("batch_size must be a positive integer")
    path = Path(path)
    if path.exists() or path.is_symlink():
        raise FileExistsError(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    order_column = "_ingestion_order"
    while order_column.lower() in folded_names:
        order_column += "_"
    declarations = [f"{_quote(c.name)} {c.type}" + ("" if c.nullable else " NOT NULL") for c in columns]
    schema = pyarrow.schema([("order", pyarrow.int64()),
                             *[(f"c{index}", getattr(pyarrow, _ARROW_TYPES[column.type])())
                               for index, column in enumerate(columns)]])
    source = iter(rows)
    count = 0
    handle, temporary_name = tempfile.mkstemp(prefix=".parquet-", suffix=".parquet", dir=path.parent)
    os.close(handle)
    temporary = Path(temporary_name)
    try:
        with duckdb.connect() as connection:
            connection.execute(f"CREATE TABLE data ({_quote(order_column)} BIGINT, {', '.join(declarations)})")
            while batch := list(islice(source, batch_size)):
                if any(row.keys() != name_set for row in batch):
                    raise ValueError("Record columns differ from declared schema")
                values: list[list[object]] = [list(range(count, count + len(batch)))]
                for column in columns:
                    items = [row[column.name] for row in batch]
                    if not set(map(type, items)) <= set(_PYTHON_TYPES[column.type]):
                        for item in items:
                            column.validate(item)
                    values.append(items)
                count += len(batch)
                arrow = pyarrow.Table.from_arrays(
                    [pyarrow.array(items, type=field.type) for items, field in zip(values, schema)], schema=schema)
                connection.register("batch", arrow)
                connection.execute("INSERT INTO data SELECT * FROM batch")
                connection.unregister("batch")
            selection = ",".join(_quote(name) for name in names)
            connection.execute(
                f"COPY (SELECT {selection} FROM data ORDER BY {_quote(order_column)}) TO ? (FORMAT PARQUET, COMPRESSION ZSTD)",
                [str(temporary)])
        os.link(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)
    return count
