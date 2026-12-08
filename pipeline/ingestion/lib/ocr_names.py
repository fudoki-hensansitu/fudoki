from __future__ import annotations

import re
import hashlib
import json
import unicodedata
from dataclasses import dataclass
from pathlib import Path

from shared.amount import parse_amount


def _key(name: str) -> str:
    return "".join(unicodedata.normalize("NFKC", name).split())


@dataclass(frozen=True)
class NameRule:
    id: str
    observed_name: str
    corrected_name: str
    reason: str


@dataclass(frozen=True)
class NameDictionary:
    sha256: str
    rules: tuple[NameRule, ...]

    def __post_init__(self) -> None:
        keys: set[str] = set()
        ids: set[str] = set()
        for rule in self.rules:
            if not all(isinstance(value, str) and value.strip() for value in
                       (rule.id, rule.observed_name, rule.corrected_name, rule.reason)):
                raise ValueError("Name rules require nonempty id, names and reason")
            key = _key(rule.observed_name)
            if not any(char.isalpha() for char in key):
                raise ValueError("A name rule must contain a letter")
            if key in keys or rule.id in ids:
                raise ValueError("Duplicate rule id or normalized observed name")
            keys.add(key)
            ids.add(rule.id)


def load_name_dictionary(path: Path) -> NameDictionary:
    body = Path(path).read_bytes()
    data = json.loads(body)
    if data.get("schema_version") != 1 or data.get("normalization") != "NFKC_REMOVE_WHITESPACE":
        raise ValueError("Unsupported name dictionary schema or normalization")
    return NameDictionary(
        hashlib.sha256(body).hexdigest(),
        tuple(NameRule(**entry) for entry in data["rules"]),
    )


def correct_name(raw_name: str, dictionary: NameDictionary) -> dict:
    if not isinstance(raw_name, str):
        raise TypeError("raw_name must be a string")
    rule = next((rule for rule in dictionary.rules if _key(rule.observed_name) == _key(raw_name)), None)
    return {
        "raw_name": raw_name,
        "corrected_name": rule.corrected_name if rule else raw_name,
        "rule_id": rule.id if rule else None,
        "reason": rule.reason if rule else None,
        "dictionary_sha256": dictionary.sha256,
        "normalization": "NFKC_REMOVE_WHITESPACE",
    }


def correct_name_preserving_layout(raw_name: str, dictionary: NameDictionary) -> dict:
    result = correct_name(raw_name, dictionary)
    if result['rule_id'] is None:
        return {**result, 'layout_policy': 'unchanged'}
    corrected = _key(result['corrected_name'])
    characters = [char for char in raw_name if not char.isspace()]
    if (len(characters) != len(corrected)
            or any(len(unicodedata.normalize('NFKC', char)) != 1 for char in characters)):
        return {**result, 'layout_policy': 'declared-name-length-change'}
    replacements = iter(corrected)
    output = []
    for char in raw_name:
        if char.isspace():
            output.append(char)
        else:
            replacement = next(replacements)
            output.append(char if unicodedata.normalize('NFKC', char) == replacement else replacement)
    return {**result, 'corrected_name': ''.join(output), 'layout_policy': 'preserve-whitespace-and-unchanged-glyphs'}


@dataclass(frozen=True)
class AmountRule:
    id: str
    page: int
    observation_id: str
    observed_amount: str
    corrected_amount: str
    reason: str


RUN_TOGETHER = re.compile(r'(?:[△▲−-]?[0-9]{1,3}(?:,[0-9]{3})+|0(?=[1-9△▲−-])){2,}')


def _amount_key(amount: str, *, observed: bool = False) -> str:
    key = _key(amount)
    if observed and not any(char.isdigit() for char in key) and len(key) != 1:
        raise ValueError('A digitless amount observation must be one glyph in a declared amount column')
    if not observed and (not any(char.isdigit() for char in key) or any(char.isalpha() for char in key)):
        raise ValueError("An amount rule must contain a digit and no letter")
    if not observed and parse_amount(key) is None and not RUN_TOGETHER.fullmatch(key):
        raise ValueError('A corrected amount must be one numeric value')
    return key


@dataclass(frozen=True)
class AmountDictionary:
    sha256: str
    rules: tuple[AmountRule, ...]

    def __post_init__(self) -> None:
        ids: set[str] = set()
        locations: set[tuple[int, str]] = set()
        for rule in self.rules:
            if not all(isinstance(value, str) and value.strip() for value in
                       (rule.id, rule.observation_id, rule.observed_amount,
                        rule.corrected_amount, rule.reason)):
                raise ValueError("Amount rules require nonempty id, observation, amounts and reason")
            if type(rule.page) is not int or rule.page < 1:
                raise ValueError("An amount rule requires a positive physical page")
            _amount_key(rule.observed_amount, observed=True)
            _amount_key(rule.corrected_amount)
            location = (rule.page, rule.observation_id)
            if rule.id in ids:
                raise ValueError("Duplicate amount rule id")
            if location in locations:
                raise ValueError("Duplicate amount rule page and observation_id")
            ids.add(rule.id)
            locations.add(location)


def load_amount_dictionary(path: Path) -> AmountDictionary:
    body = Path(path).read_bytes()
    data = json.loads(body)
    if data.get("schema_version") != 1 or data.get("normalization") != "NFKC_REMOVE_WHITESPACE":
        raise ValueError("Unsupported amount dictionary schema or normalization")
    return AmountDictionary(
        hashlib.sha256(body).hexdigest(),
        tuple(AmountRule(**entry) for entry in data["rules"]),
    )


def correct_amount(observed_amount: str, *, page: int, observation_id: str,
                   dictionary: AmountDictionary) -> dict:
    if not isinstance(observed_amount, str):
        raise TypeError("observed_amount must be a string")
    if type(page) is not int or not isinstance(observation_id, str):
        raise TypeError("page must be an int and observation_id a string")
    rule = next((r for r in dictionary.rules
                 if r.page == page and r.observation_id == observation_id), None)
    if rule is not None and _amount_key(rule.observed_amount, observed=True) != _key(observed_amount):
        raise ValueError("Declared observed amount differs from the observation")
    return {
        "raw_amount": observed_amount,
        "corrected_amount": rule.corrected_amount if rule else observed_amount,
        "rule_id": rule.id if rule else None,
        "page": page,
        "observation_id": observation_id,
        "reason": rule.reason if rule else None,
        "dictionary_sha256": dictionary.sha256,
        "normalization": "NFKC_REMOVE_WHITESPACE",
    }


def load_variant_chars(path: Path | None = None) -> dict[str, str]:
    data = json.loads((path or Path(__file__).with_name("ocr_variant_chars.json")).read_text())
    if data.get("schema_version") != 1:
        raise ValueError("Unsupported variant character table")
    table: dict[str, str] = {}
    for rule in data["rules"]:
        observed, corrected = rule["observed_char"], rule["corrected_char"]
        if len(observed) != 1 or len(corrected) != 1 or observed == corrected or observed in table or not rule.get("reason"):
            raise ValueError(f"Invalid variant character rule: {rule.get('id')}")
        table[observed] = corrected
    if set(table) & set(table.values()):
        raise ValueError("A variant character table must not chain replacements")
    return table


def correct_variant_chars(text: str, table: dict[str, str]) -> tuple[str, list[tuple[str, str]]]:
    hits = [(char, table[char]) for char in text if char in table]
    return ("".join(table.get(char, char) for char in text), hits) if hits else (text, hits)
