{{ config(materialized='view') }}
with s as (select subject_id, parent_subject_id, level, code, name from {{ ref('expenditure_subject') }})
select s.subject_id,
    case when s.level = 'kan' then s.code when p.level = 'kan' then p.code else g.code end as kan_code,
    case when s.level = 'kan' then s.name when p.level = 'kan' then p.name else g.name end as kan_name,
    case when s.level = 'kou' then s.code when p.level = 'kou' then p.code end as kou_code,
    case when s.level = 'kou' then s.name when p.level = 'kou' then p.name end as kou_name,
    case when s.level = 'moku' then s.code end as moku_code,
    case when s.level = 'moku' then s.name end as moku_name,
    not exists (select 1 from s c where c.parent_subject_id = s.subject_id) as is_leaf
from s
left join s p on p.subject_id = s.parent_subject_id
left join s g on g.subject_id = p.parent_subject_id
