select s.*, o.jurisdiction_code, o.fiscal_year,
    {{ content_id("case when s.position = 1 then [s.origin_id, s.page::varchar]
        else [s.origin_id, s.page::varchar, s.position::varchar] end") }} as sheet_id
from {{ source('project', 'project_evaluation_sheet') }} s
join {{ source('project', 'project_origin') }} o using (origin_id)
