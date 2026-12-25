from pathlib import Path
import re
from ingestion.generic import mixed
from ingestion.generic.layout import normalize
from ingestion.generic.observe import Page, Rule, cropped, observe, polyline_rules
from ingestion.generic.patterns import document_quirk
from ingestion.generic.repair import repair
from ingestion.generic.units import check as check_units
from ingestion.generic.workflow import build_reading, read_layout

DIRECTION_TITLES = {'歳入': 'revenue', '歳出': 'expenditure'}


def page_titles(pages) -> dict[int, str | None]:
    result, current = {}, None
    for page in sorted(pages, key=lambda p: p.number):
        top = sorted((w for w in page.words if w.y0 < page.height * 0.25), key=lambda w: (w.y0, w.x0))
        rows: list[list] = []
        for word in top:
            if rows and abs(rows[-1][0].y0 - word.y0) <= 2:
                rows[-1].append(word)
            else:
                rows.append([word])
        for row in rows:
            line = normalize(''.join(w.text for w in sorted(row, key=lambda w: w.x0)))
            title = DIRECTION_TITLES.get(re.sub(r'[()（）]|事項別明細書', '', line))
            if title:
                current = title
                break
        result[page.number] = current
    return result


def image_rules(pdf: Path, page: Page, staircase: bool = False, dark: int | None = None) -> Page:
    from ingestion.generic.scan_rules import short_rows
    from ingestion.lib import pdf_rules
    detected = short_rows(pdf, pdf_rules.detect(pdf, page.number, dark=dark or pdf_rules.DARK), staircase=staircase)
    rules = [Rule(r.position, r.start, r.position, r.end) for r in detected.vertical]
    rules += [Rule(r.start, r.position, r.end, r.position) for r in detected.horizontal]
    return Page(page.number, page.width, page.height, page.words, rules)


def drop_words(pages: list, dropped: list[dict] | None) -> list:
    if not dropped:
        return pages
    found = set()
    result = []
    for page in pages:
        kept = []
        for word in page.words:
            hit = next((index for index, entry in enumerate(dropped) if entry['page'] == page.number
                        and normalize(word.text) == normalize(entry['text'])
                        and entry['box'][0] <= (word.x0 + word.x1) / 2 <= entry['box'][2]
                        and entry['box'][1] <= (word.y0 + word.y1) / 2 <= entry['box'][3]), None)
            if hit is None:
                kept.append(word)
            else:
                found.add(hit)
        result.append(Page(page.number, page.width, page.height, kept, page.rules))
    if missing := [entry['id'] for index, entry in enumerate(dropped) if index not in found]:
        raise ValueError(f'Dropped words matched no word: {missing}')
    return result


def run_pages(pdf: Path, pages: list[int], cache: Path | None = None, judge=None,
              document_kind: str = 'settlement', account: str | None = None, stop: bool = True,
              partial: bool = False, direction: str | None = None, layout: dict | None = None,
              columns: dict | None = None, spread: dict | None = None, header: dict | None = None, repairs: frozenset = frozenset(),
              codes_right: bool = False, text_layer: dict | None = None, ocr: tuple | None = None, workflow: dict | None = None,
              row_gaps: bool = False, rule_dark: int | None = None):
    staircase = bool((header or {}).get('staircase'))
    numbers, read_ocr = ocr or ((), None)
    character_map = (text_layer or {}).get('character_map')
    printed = observe(pdf, [number for number in pages if number not in numbers], cache, character_map,
                      (text_layer or {}).get('stamped_notes'))
    if (text_layer or {}).get('crop_box'):
        printed = cropped(pdf, printed, (quirk := document_quirk('left_sheet_crop')) and quirk.module.sheet_of)
    if (text_layer or {}).get('polyline_rules'):
        printed = polyline_rules(pdf, printed)
    if (text_layer or {}).get('image_rules'):
        printed = [image_rules(pdf, page, staircase, rule_dark) if not page.rules else page for page in printed]
    unrepaired = [Page(page.number, page.width, page.height, list(page.words), page.rules) for page in printed]
    observed, report = repair(pdf, printed, repairs, bool((text_layer or {}).get('form_clips')), character_map)
    observed = drop_words(observed, (text_layer or {}).get('dropped_words'))
    read, observation, variants = read_ocr(mixed.completing(mixed.learn_frames(observed, spread, staircase), spread, staircase)) if read_ocr else ([], None, [])
    origins = mixed.learn_origins(observed, spread, staircase)
    shifts = {page.number: mixed.shift(page, origins, spread, staircase) for page in read}
    read = [mixed.moved(page, shifts[page.number]) for page in read]
    titles = page_titles(sorted([*unrepaired, *read], key=lambda page: page.number)) if direction else {}
    observed = sorted([*observed, *read], key=lambda page: page.number)
    if direction and not (header or {}).get('section'):
        report.skipped_pages = [number for number, title in titles.items() if title not in (None, direction)]
        observed = [page for page in observed if page.number not in report.skipped_pages]
    logicals = read_layout(observed, columns=columns, spread=spread, header=header,
                             split_text='split_at_rules' in repairs, ocr_pages=frozenset(numbers),
                             **({'row_gaps': True} if row_gaps else {}))
    built, choice = build_reading(logicals, document_kind, judge, layout, codes_right, workflow,
                                  staircase=staircase)
    report.pattern = choice
    if observation is not None:
        from ingestion.generic.scan import declared_unread
        read_logicals = mixed.gated(logicals)
        moved = mixed.moved_unread(observation, shifts)
        declared_unread(built, read_logicals, columns, moved)
        built.unowned.extend(mixed.unlearned_amounts(read_logicals, frozenset(numbers), moved))
        built.notes.extend({'kind': 'variant characters', 'text': text} for text in variants)
    unit = check_units(built, document_kind, account, partial, direction or 'expenditure',
                       document_quirk('rounded_items'))
    if unit['stopped'] and stop:
        raise ValueError(f'Unit check failed: {unit}')
    report.unit = unit
    return built, report, observed, logicals
