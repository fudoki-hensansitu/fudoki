with recursive business as (
    select d.detail_id, d.parent_detail_id, d.subject_id, d.name, d.amount_yen, coalesce(d.department, '') as department,
        e.jurisdiction_code, e.fiscal_year, e.document_kind, e.account_name,
        coalesce(sp.kan_name, '') as kan_name, coalesce(sp.kou_name, '') as kou_name, coalesce(sp.moku_name, '') as moku_name,
        row_number() over (
            partition by coalesce(d.parent_detail_id, d.subject_id), d.name
            order by l.origin_id, l.source_page, l.source_y0, l.source_line, d.detail_id
        ) as ordinal,
        row_number() over (
            partition by e.jurisdiction_code, e.fiscal_year, e.document_kind
            order by l.origin_id, l.source_page, l.source_y0, l.source_line, d.detail_id
        ) as print_order
    from {{ ref('expenditure_detail') }} d
    join {{ ref('expenditure') }} e using (expenditure_id)
    join {{ ref('int_fiscal__subject_path') }} sp on sp.subject_id = d.subject_id
    left join (
        select line_id, min(origin_id) as origin_id, min(source_page) as source_page, min(source_y0) as source_y0, min(source_line) as source_line
        from {{ ref('expenditure_location') }} group by line_id
    ) l on l.line_id = d.detail_id
    where d.breakdown = 'project' and e.amendment_number is null
),
labeled as (
    select *, name || case when ordinal > 1 then '#' || ordinal else '' end as label from business
),
paths as (
    select detail_id, [label] as path from labeled where parent_detail_id is null
    union all
    select c.detail_id, list_append(p.path, c.label)
    from labeled c join paths p on c.parent_detail_id = p.detail_id
)
select l.detail_id, l.parent_detail_id, l.subject_id, l.jurisdiction_code, l.fiscal_year, l.document_kind, l.account_name,
    l.kan_name, l.kou_name, l.moku_name, to_json(p.path)::varchar as path, len(p.path) as depth, l.name, l.amount_yen, l.print_order, l.department
from labeled l
join paths p using (detail_id)
