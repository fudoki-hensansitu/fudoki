select * from {{ ref('int_fiscal__nodes') }}
where direction = 'revenue'
union all by name
select * from {{ ref('int_fiscal__csv_revenue_nodes') }}
