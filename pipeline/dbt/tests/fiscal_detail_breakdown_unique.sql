select jurisdiction_code, fiscal_year, document_kind, source_heading, subject_name, count(*) as n
from {{ ref('fiscal_detail_breakdown') }}
group by all
having count(*) > 1
