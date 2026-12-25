from dataclasses import replace
from pathlib import Path

from ingestion.generic.convert import OCR_GATES, build_table, write_files
from ingestion.lib.ocr_lookalikes import read_as_printed, settle


def respell_numbered(page):
    return replace(page, words=[replace(word, text=read_as_printed(word.text)) if any(map(str.isdigit, word.text)) else word
                                for word in page.words])


def convert(inputs: list[dict], destination: Path, options: dict) -> dict:
    if len(inputs) != 1:
        raise ValueError('The generic builder converts one original per table')
    table = build_table(inputs[0], options)
    unread = [(issue['kind'], issue['page'], issue['box']) for issue in table.built.unowned if issue['kind'] in OCR_GATES]
    if unread:
        raise ValueError(f'OCR pages have amounts left unread: {unread}')
    notes = settle([node for node in table.nodes if node['physical_page'] in table.ocr_pages],
                   options.get('printed_names', ()))
    table.observed[:] = [respell_numbered(page) if page.number in table.ocr_pages else page for page in table.observed]
    written = write_files(destination, options['table_id'], table)
    written[options['table_id']]['notes'].extend(notes)
    return written
