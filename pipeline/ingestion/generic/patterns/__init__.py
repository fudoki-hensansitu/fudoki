from contextlib import contextmanager
from contextvars import ContextVar
from functools import lru_cache
import importlib
import json
from pathlib import Path
from typing import Any, NamedTuple


def catalog() -> dict:
    return json.loads(Path(__file__).with_name('catalog.json').read_text())


def entry(kind: str, name: str, *, entries: dict | None = None) -> str:
    try:
        return (catalog() if entries is None else entries)[kind][name]
    except KeyError:
        raise ValueError(f'Unknown PDF pattern: {kind}/{name}') from None


@lru_cache(maxsize=None)
def load(kind: str, name: str):
    return importlib.import_module(entry(kind, name))


class Quirk(NamedTuple):
    module: Any
    value: Any


def quirk(settings: dict | None, name: str) -> Quirk | None:
    value = (settings or {}).get('quirks', {}).get(name)
    return None if value is None else Quirk(load('quirks', name), value)


WORKFLOW: ContextVar[dict | None] = ContextVar('workflow', default=None)


def document_quirk(name: str) -> Quirk | None:
    return quirk(WORKFLOW.get(), name)


@contextmanager
def building(workflow: dict | None):
    token = WORKFLOW.set(workflow)
    try:
        yield
    finally:
        WORKFLOW.reset(token)
