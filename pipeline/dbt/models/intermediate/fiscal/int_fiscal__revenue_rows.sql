with recursive nodes as (
    select n.*,
        o.amendment_number,
        n.is_subject and n.node_kind in ('款', '項', '目') as is_subject_row,
        {{ content_id("[n.document_kind, o.amendment_number::varchar, n.node_id]") }} as row_id
    from {{ ref('int_fiscal__nodes') }} n
    left join {{ source('fiscal_metadata', 'origin') }} o using (origin_id)
    where n.direction = 'revenue'
), roots as (
    select c.node_id, c.document_kind, p.row_id as subject_row_id
    from nodes c
    join nodes p on p.node_id = c.parent_node_id and p.document_kind = c.document_kind and p.is_subject_row
    where not c.is_subject_row
), branch(node_id, document_kind, subject_row_id, depth) as (
    select node_id, document_kind, subject_row_id, 1 from roots
    union all
    select c.node_id, c.document_kind, b.subject_row_id, b.depth + 1
    from branch b
    join nodes c on c.parent_node_id = b.node_id and c.document_kind = b.document_kind
)
select n.*, b.subject_row_id, b.depth
from nodes n
left join branch b using (node_id, document_kind)
