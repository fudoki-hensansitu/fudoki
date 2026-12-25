with account_sums as (
    select jurisdiction_code, fiscal_year, account_name,
        sum(amount_yen) filter (where node_kind = '款') as kan_sum,
        sum(amount_yen) filter (where node_kind = '項') as kou_sum,
        sum(amount_yen) filter (where node_kind = '目') as moku_sum,
        count(*) filter (where node_kind = '目') as moku_count
    from (select * from {{ ref('int_fiscal__expenditure_nodes') }} where document_kind = 'initial')
    where is_subject
    group by 1, 2, 3
)
select jurisdiction_code, fiscal_year, account_name, 'account_level_sums' as failure,
    kan_sum, kou_sum, moku_sum
from account_sums a
where case when moku_count > 0 then moku_sum else kou_sum end is distinct from kan_sum
  and kan_sum is not null
  and (moku_count > 0 or kou_sum is not null)
  and not exists (
    select 1 from {{ ref('fiscal_subject_excerpt') }} x
    where x.document_kind = 'initial' and x.jurisdiction_code = a.jurisdiction_code and x.fiscal_year = a.fiscal_year
      and x.account_name = a.account_name and x.printed_yen = a.kan_sum and x.listed_yen = a.moku_sum
  )
union all
select x.jurisdiction_code, x.fiscal_year, x.account_name, 'declared_excerpt_not_found', a.kan_sum, a.kou_sum, a.moku_sum
from {{ ref('fiscal_subject_excerpt') }} x
left join account_sums a using (jurisdiction_code, fiscal_year, account_name)
where x.document_kind = 'initial' and {{ only_jurisdictions('x.jurisdiction_code') }}
  and (a.kan_sum is distinct from x.printed_yen or a.moku_sum is distinct from x.listed_yen)
