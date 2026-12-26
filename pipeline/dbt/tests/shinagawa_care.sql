with expected(node_id, expected_recipient) as (
    values ('855a6a544f297d5e8b73830c261899edfa1cb020f33b73ca84e5a3383bd4ec2c', '介護保険')
)
select e.node_id
from expected e left join (select * from {{ ref('int_fiscal__expenditure_nodes') }} where document_kind = 'settlement') n using (node_id)
where {{ only_jurisdictions("'131091'") }}
  and (n.node_id is null or not n.is_interfund_transfer or n.interfund_transfer_to is distinct from e.expected_recipient)
