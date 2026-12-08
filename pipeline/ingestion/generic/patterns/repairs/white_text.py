from __future__ import annotations

from pathlib import Path

WHITE = 0.98
GAP = .3


def white(color) -> bool:
    if color is None:
        return False
    values = list(color) if isinstance(color, (list, tuple)) else [color]
    if len(values) == 4:
        return max(values) <= 1 - WHITE
    return bool(values) and min(values) >= WHITE


def drop(pdf_path: Path, pages, report) -> None:
    import pdfplumber
    from ingestion.generic.repair import words_from_glyphs
    with pdfplumber.open(pdf_path) as pdf:
        for page in pages:
            chars = [c for c in pdf.pages[page.number - 1].chars if c['text'].strip()]
            hidden = [c for c in chars if white(c.get('non_stroking_color'))]
            if not hidden:
                continue
            report.hidden_glyphs += len(hidden)
            page.words = words_from_glyphs([((c['x0'], c['top'], c['x1'], c['bottom']), c['text'])
                                            for c in chars if not white(c.get('non_stroking_color'))], report, page.rules,
                                            gap=GAP)
