with recursive rows as (
    select * from {{ ref('int_fiscal__rows') }}
), units as (
    select r.document_kind, r.node_id,
        min(case a.unit_text when '千円' then 1000 else 1 end) as finest,
        max(case a.unit_text when '千円' then 1000 else 1 end) as coarsest
    from rows r join {{ ref('stg_fiscal__amounts') }} a using (source_table_key, node_key)
    group by all
), scoped as (
    select '' as scope, n.node_id, n.parent_node_id, n.document_kind, n.axis, n.amount_yen,
        n.jurisdiction_code, n.fiscal_year, n.account_name, n.source_page, n.code, n.name, n.amendment_yen,
        n.is_subject, n.node_kind
    from {{ ref('int_fiscal__nodes') }} n
    where not exists (
        select 1 from rows r where r.document_kind = n.document_kind and r.node_id = n.node_id
            and r.division is not null
    ) or exists (
        select 1 from rows r where r.document_kind = n.document_kind and r.node_id = n.node_id
            and r.division is null
    )
    union all
    select r.source_table_key, r.node_id, r.parent_node_id, r.document_kind, r.axis_header, r.amount_yen,
        r.jurisdiction_code, r.fiscal_year, r.account_name, r.physical_page, r.code_text, r.name, null::bigint,
        r.axis_header = r.subject_axis, r.node_kind
    from rows r where r.division is not null and not r.is_amendment
), nodes as (
    select s.*, exists (
        select 1 from scoped c where c.scope = s.scope and c.parent_node_id = s.node_id
            and c.axis = s.axis and c.document_kind = s.document_kind
    ) as has_axis_children
    from scoped s
), child_values as (
    select scope, parent_node_id as checked_node_id, document_kind, axis, node_id, amount_yen, has_axis_children
    from nodes where parent_node_id is not null
    union all
    select v.scope, v.checked_node_id, v.document_kind, v.axis, c.node_id, c.amount_yen, c.has_axis_children
    from child_values v join nodes c on c.scope = v.scope and c.parent_node_id = v.node_id
        and c.axis = v.axis and c.document_kind = v.document_kind
    where v.amount_yen is null
), children as (
    select v.scope, v.checked_node_id, v.document_kind, v.axis, sum(coalesce(v.amount_yen, 0)) as amount_yen,
        count(v.amount_yen) as counted, count(u.node_id) as unit_counted, min(u.finest) as finest, max(u.coarsest) as coarsest
    from child_values v
    left join units u on u.document_kind = v.document_kind and u.node_id = v.node_id and v.amount_yen is not null
    where v.amount_yen is not null or not v.has_axis_children
    group by 1,2,3,4
), printed_axes as (
    select distinct scope, checked_node_id, document_kind, axis from child_values where amount_yen is not null
)
select p.node_id, 'children_sum' as failure
from nodes p
join children c on c.scope = p.scope and c.checked_node_id = p.node_id and c.document_kind = p.document_kind
join printed_axes a on a.scope = c.scope and a.checked_node_id = c.checked_node_id
    and a.document_kind = c.document_kind and a.axis = c.axis
left join units pu on pu.document_kind = p.document_kind and pu.node_id = p.node_id
where p.amount_yen is not null and c.amount_yen <> p.amount_yen
    and not (c.unit_counted = c.counted and c.finest = c.coarsest and c.finest > coalesce(pu.coarsest, 1)
        and abs(c.amount_yen - p.amount_yen) * 2 <= c.counted * c.finest)
    and not (p.amendment_yen is not null and c.amount_yen = p.amount_yen - p.amendment_yen)
    and not exists (
        select 1 from {{ source('fiscal_metadata', 'source_inconsistencies') }} d
        where d.jurisdiction_code = p.jurisdiction_code and d.fiscal_year = p.fiscal_year
            and d.document_kind = p.document_kind and d.account_name = p.account_name
            and d.axis = c.axis and d.page = p.source_page
            and d.parent_code is not distinct from p.code and d.parent_name = p.name
            and d.printed_yen = p.amount_yen and d.children_sum_yen = c.amount_yen
    )
    and not exists (
        select 1 from {{ source('fiscal_metadata', 'source_inconsistencies') }} d
        where d.jurisdiction_code = p.jurisdiction_code and d.fiscal_year = p.fiscal_year
            and d.document_kind = p.document_kind and d.account_name = p.account_name
            and d.axis = c.axis and d.printed_yen is null and c.amount_yen < p.amount_yen
    )
    and not exists (
        select 1 from {{ ref('fiscal_subject_excerpt') }} x
        where x.jurisdiction_code = p.jurisdiction_code and x.fiscal_year = p.fiscal_year
            and x.document_kind = p.document_kind and x.account_name = p.account_name
            and p.is_subject and p.node_kind = '款' and c.axis = p.axis and c.amount_yen < p.amount_yen
    )
union all
select p.node_id, 'missing_child_amounts' as failure
from nodes p
where coalesce(p.amount_yen, 0) <> 0
    and not (p.document_kind = 'initial' and not p.is_subject)
    and p.has_axis_children
    and not exists (
        select 1 from printed_axes a
        where a.scope = p.scope and a.checked_node_id = p.node_id and a.document_kind = p.document_kind
            and a.axis = p.axis
    )
    and not exists (
        select 1 from nodes c
        where c.scope = p.scope and c.parent_node_id = p.node_id and c.axis = p.axis
            and c.document_kind = p.document_kind and c.amount_yen is null
            and (select count(*) from nodes s
                where s.scope = p.scope and s.parent_node_id = p.node_id and s.axis = p.axis
                    and s.document_kind = p.document_kind) = 1
    )
