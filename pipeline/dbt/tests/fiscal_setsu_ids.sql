select node_id from (select * from {{ ref('int_fiscal__expenditure_nodes') }} where document_kind = 'settlement')
where (axis = '節') <> (expenditure_setsu_id is not null)
union all
select node_id from (select * from {{ ref('int_fiscal__expenditure_nodes') }} where document_kind = 'initial')
where (axis = '節') <> (expenditure_setsu_id is not null)
