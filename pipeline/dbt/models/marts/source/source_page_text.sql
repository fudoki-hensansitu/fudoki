with origin as (
    select sha256, min(jurisdiction_code) as jurisdiction_code
    from {{ ref('evaluation_origin') }}
    group by sha256
)
select {{ content_id("['source_page', t.sha256, t.page::varchar]") }} as page_id,
    o.jurisdiction_code, t.sha256, t.page,
    left(t.text, 12000) as text,
    length(t.text) > 12000 as truncated
from {{ source('project', 'project_source_page_text') }} t
join origin o using (sha256)
