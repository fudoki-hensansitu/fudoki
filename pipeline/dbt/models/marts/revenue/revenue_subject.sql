with rows as (select * from {{ ref('int_fiscal__revenue_rows') }}),
subjects as (select * from rows where is_subject_row),
leafs as (
    select s.* replace (case when not exists (
            select 1 from subjects c where c.parent_node_id = s.node_id and c.document_kind = s.document_kind
        ) then coalesce(s.amount_yen, 0) else s.amount_yen end as amount_yen)
    from subjects s
),
kou_filled as (
    select s.* replace (case when s.node_kind = '項' then coalesce(s.amount_yen, (
        select sum(c.amount_yen) from leafs c where c.parent_node_id = s.node_id and c.document_kind = s.document_kind
    ))::bigint else s.amount_yen end as amount_yen)
    from leafs s
),
filled as (
    select s.* replace (coalesce(s.amount_yen, (
        select sum(c.amount_yen) from kou_filled c where c.parent_node_id = s.node_id and c.document_kind = s.document_kind
    ))::bigint as amount_yen)
    from kou_filled s
)
select r.row_id as subject_id,
    {{ uuid5('r.node_id') }} as node_key,
    p.row_id as parent_subject_id,
    {{ revenue_id('r.') }} as revenue_id,
    {{ subject_level('r.node_kind') }} as level,
    r.code,
    r.name,
    r.amount_yen,
    r.origin_id
from filled r
left join rows p on p.node_id = r.parent_node_id and p.document_kind = r.document_kind
