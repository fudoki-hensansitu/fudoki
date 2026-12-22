with recursive nodes as (
    select n.*,
        o.amendment_number,
        case n.document_kind when 'settlement' then 'executed' when 'initial' then 'approved' end as amount_phase,
        n.is_subject and n.node_kind in ('款', '項', '目') as is_subject_row,
        {{ content_id("[n.document_kind, o.amendment_number::varchar, n.node_id]") }} as row_id
    from {{ ref('int_fiscal__expenditure_nodes') }} n
    left join {{ source('fiscal_metadata', 'origin') }} o using (origin_id)
), heading as (
    select *, case when is_subject then '科目' else axis end as source_heading from nodes
), declared as (
    select c.node_id, c.document_kind, c.source_heading, p.row_id as subject_row_id, p.name as subject_name, c.parent_node_id,
        c.jurisdiction_code, c.fiscal_year
    from heading c
    left join heading p on p.node_id = c.parent_node_id and p.document_kind = c.document_kind and p.is_subject_row
    where not c.is_subject_row
), branch(node_id, document_kind, subject_row_id, subject_name, breakdown, depth) as (
    select d.node_id, d.document_kind, d.subject_row_id, d.subject_name,
        coalesce(bs.breakdown, bn.breakdown, case when d.source_heading = '節' then '節' end), 1
    from declared d
    left join {{ ref('fiscal_detail_breakdown') }} bs
        on bs.jurisdiction_code = d.jurisdiction_code and bs.fiscal_year = d.fiscal_year and bs.document_kind = d.document_kind
        and bs.source_heading = d.source_heading and bs.subject_name = d.subject_name
    left join {{ ref('fiscal_detail_breakdown') }} bn
        on bn.jurisdiction_code = d.jurisdiction_code and bn.fiscal_year = d.fiscal_year and bn.document_kind = d.document_kind
        and bn.source_heading = d.source_heading and bn.subject_name is null
    where d.subject_row_id is not null
    union all
    select d.node_id, d.document_kind, b.subject_row_id, b.subject_name,
        case when b.breakdown = '除外' then b.breakdown
             else coalesce(nullif(coalesce(bs.breakdown, bn.breakdown), '除外'), case when d.source_heading = '節' then '節' end, b.breakdown) end,
        b.depth + 1
    from branch b
    join declared d on d.parent_node_id = b.node_id and d.document_kind = b.document_kind
    left join {{ ref('fiscal_detail_breakdown') }} bs
        on bs.jurisdiction_code = d.jurisdiction_code and bs.fiscal_year = d.fiscal_year and bs.document_kind = d.document_kind
        and bs.source_heading = d.source_heading and bs.subject_name = b.subject_name
    left join {{ ref('fiscal_detail_breakdown') }} bn
        on bn.jurisdiction_code = d.jurisdiction_code and bn.fiscal_year = d.fiscal_year and bn.document_kind = d.document_kind
        and bn.source_heading = d.source_heading and bn.subject_name is null
)
select h.*,
    b.subject_row_id,
    b.breakdown,
    b.depth
from heading h
left join branch b using (node_id, document_kind)
