select r.row_id as line_id,
    r.origin_id,
    r.source_page,
    r.source_x0, r.source_y0, r.source_x1, r.source_y1,
    r.amount_source_page,
    r.amount_source_x0, r.amount_source_y0, r.amount_source_x1, r.amount_source_y1,
    r.source_line, r.amount_source_line
from {{ ref('int_fiscal__revenue_rows') }} r
where r.row_id in (select subject_id from {{ ref('revenue_subject') }})
   or r.row_id in (select detail_id from {{ ref('revenue_detail') }})
