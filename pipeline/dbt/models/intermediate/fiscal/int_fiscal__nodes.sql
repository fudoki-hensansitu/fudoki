with recursive ranked as (
    select r.*,
        count(*) filter (where r.division is null) over node as whole_rows,
        count(*) filter (where r.division is not null) over node as division_rows,
        count(r.amount_yen) filter (where r.division is not null) over node as division_printed,
        sum(r.amount_yen) filter (where r.division is not null) over node as division_amount
    from {{ ref('int_fiscal__rows') }} r
    where not r.is_amendment
    window node as (partition by r.document_kind, r.node_id)
), merged as (
    select * replace (
        case when whole_rows = 0 and division_rows > 1
             then case when division_printed = division_rows then division_amount::bigint end
             else amount_yen end as amount_yen,
        case when whole_rows = 0 and division_rows > 1 then null else amount_source_page end as amount_source_page,
        case when whole_rows = 0 and division_rows > 1 then null else amount_source_x0 end as amount_source_x0,
        case when whole_rows = 0 and division_rows > 1 then null else amount_source_y0 end as amount_source_y0,
        case when whole_rows = 0 and division_rows > 1 then null else amount_source_x1 end as amount_source_x1,
        case when whole_rows = 0 and division_rows > 1 then null else amount_source_y1 end as amount_source_y1)
    from ranked
    qualify row_number() over (partition by document_kind, node_id
        order by division is not null, amount_yen is null, origin_id, physical_page, y0, x0, source_table_key, node_key) = 1
), amended_lines as (
    select document_kind, node_id, amount_yen - proposed_yen as amendment_yen
    from {{ ref('int_fiscal__rows') }}
    where is_amendment and amount_yen is not null and proposed_yen is not null
), amended_path(document_kind, node_id, amendment_yen) as (
    select document_kind, node_id, amendment_yen from amended_lines
    union all
    select p.document_kind, m.parent_node_id, p.amendment_yen
    from amended_path p join merged m on m.document_kind = p.document_kind and m.node_id = p.node_id
    where m.parent_node_id is not null
), amendments as (
    select document_kind, node_id, sum(amendment_yen)::bigint as amendment_yen from amended_path group by all
), applied as (
    select m.* replace (
        m.amount_yen + coalesce(a.amendment_yen, 0) as amount_yen,
        case when a.node_id is null then m.amount_source_page end as amount_source_page,
        case when a.node_id is null then m.amount_source_x0 end as amount_source_x0,
        case when a.node_id is null then m.amount_source_y0 end as amount_source_y0,
        case when a.node_id is null then m.amount_source_x1 end as amount_source_x1,
        case when a.node_id is null then m.amount_source_y1 end as amount_source_y1),
        a.amendment_yen
    from merged m left join amendments a using (document_kind, node_id)
)
select n.node_id, n.parent_node_id, n.jurisdiction_code, n.fiscal_year, n.document_kind, n.direction, n.account_name,
    n.axis_header as axis, n.axis_header = n.subject_axis as is_subject, n.node_kind, n.code_text as code, n.name, n.amount_yen,
    not exists (select 1 from applied c where c.document_kind = n.document_kind and c.parent_node_id = n.node_id and c.axis_header = n.axis_header) as is_leaf,
    n.kan_code, n.kou_code, n.moku_code, n.origin_id, n.physical_page as source_page,
    n.x0 as source_x0, n.y0 as source_y0, n.x1 as source_x1, n.y1 as source_y1,
    n.amount_source_page,
    n.amount_source_x0, n.amount_source_y0, n.amount_source_x1, n.amount_source_y1, n.kan_name, n.kou_name,
    n.amendment_yen, n.department_text as department
from applied n
