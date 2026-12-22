with declared as (
    select t.source_table_key, t.document_kind,
        regexp_replace(regexp_replace(t.amount_column, '^[0-9]+', ''), '^合計 / ', '') as header
    from {{ source('fiscal_metadata', 'csv_tables') }} t
), phase_mismatch as (
    select d.source_table_key, 'amount_column_phase' as failure
    from declared d
    left join {{ ref('fiscal_amount_map') }} m
      on coalesce(m.document_kind, '') in ('', d.document_kind) and {{ trim_cell('m.header') }} = {{ trim_cell('d.header') }}
    qualify row_number() over (partition by d.source_table_key order by m.document_kind desc nulls last) = 1
       and coalesce(m.phase, '') <> case d.document_kind when 'settlement' then 'executed' when 'initial' then 'approved' else '' end
), shape as (
    select t.source_table_key,
        count(*) filter (where n.node_kind = '款') as kan,
        count(*) filter (where n.node_kind = '目' and n.is_subject) as moku,
        count(*) filter (where n.node_kind = '目' and n.is_subject and n.amount_yen is not null) as moku_with_amount
    from {{ source('fiscal_metadata', 'csv_tables') }} t
    join {{ ref('int_fiscal__csv_expenditure_nodes') }} n on n.origin_id = t.origin_id
        and n.jurisdiction_code = t.jurisdiction_code and n.fiscal_year = t.fiscal_year and n.document_kind = t.document_kind
    where t.direction = 'expenditure'
    group by 1
), revenue_printed as (
    select t.jurisdiction_code, t.fiscal_year, t.document_kind,
        (sum(s.amount) * case t.amount_unit when '千円' then 1000 else 1 end)::bigint as amount_yen
    from (
        select source_table_key, amount from {{ ref('stg_fiscal__csv_revenue') }}
        union all
        select source_table_key, amount from {{ ref('stg_fiscal__csv_named_revenue') }}
    ) s
    join {{ source('fiscal_metadata', 'csv_tables') }} t using (source_table_key)
    group by t.jurisdiction_code, t.fiscal_year, t.document_kind, t.amount_unit
), revenue_roots as (
    select r.*, (select sum(d.amount_yen) from {{ ref('revenue_detail') }} d where d.revenue_id = r.revenue_id and d.depth = 1) as detail_yen,
        (select sum(s.amount_yen) from {{ ref('expenditure') }} e join {{ ref('expenditure_subject') }} s using (expenditure_id)
         where s.level = 'kan' and e.jurisdiction_code = r.jurisdiction_code and e.fiscal_year = r.fiscal_year
            and e.document_kind = r.document_kind and e.account_name = r.account_name) as expenditure_yen
    from {{ ref('revenue') }} r
    where exists (
        select 1 from revenue_printed p
        where p.jurisdiction_code = r.jurisdiction_code and p.fiscal_year = r.fiscal_year and p.document_kind = r.document_kind)
)
select * from phase_mismatch
union all
select source_table_key, 'no_subject_axis' from shape where kan = 0
union all
select source_table_key, 'amount_on_minority_of_moku' from shape where moku_with_amount * 2 <= moku
union all
select p.jurisdiction_code || ':' || p.fiscal_year || ':' || p.document_kind, 'revenue_total'
from revenue_printed p
where p.amount_yen is distinct from (
    select sum(r.total_yen) from revenue_roots r
    where r.jurisdiction_code = p.jurisdiction_code and r.fiscal_year = p.fiscal_year and r.document_kind = p.document_kind)
union all
select revenue_id, 'revenue_detail_total' from revenue_roots where detail_yen is distinct from total_yen
union all
select revenue_id, 'initial_revenue_differs_from_expenditure' from revenue_roots
where document_kind = 'initial' and expenditure_yen <> total_yen
