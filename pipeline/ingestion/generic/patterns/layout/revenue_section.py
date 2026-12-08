from ingestion.generic import layout
from ingestion.generic.patterns.layout.purpose_section import section


def read(pages, **options):
    return layout.logical_pages([section(page, '歳入', whole=True) for page in pages], **options)
