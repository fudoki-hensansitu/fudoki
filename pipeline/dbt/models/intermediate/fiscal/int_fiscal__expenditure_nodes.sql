with unioned as (
    select n.* exclude (direction) from {{ ref('int_fiscal__nodes') }} n
    where n.direction = 'expenditure' and n.document_kind in ('settlement', 'initial')
    union all
    select n.* from {{ ref('int_fiscal__csv_expenditure_nodes') }} n
    where n.document_kind in ('settlement', 'initial')
)
select u.*,
    c.cofog_status,
    c.cofog_code,
    t.account_kind,
    t.is_interfund_transfer,
    t.interfund_transfer_to,
    s.expenditure_setsu_id
from unioned u
left join {{ ref('int_fiscal__settlement_expenditure_cofog') }} c using (node_id, document_kind)
left join {{ ref('int_fiscal__expenditure_transfers') }} t using (node_id, document_kind)
left join {{ ref('int_fiscal__expenditure_setsu') }} s using (node_id, document_kind)
