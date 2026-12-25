with accounts as (
    select r.jurisdiction_code, r.fiscal_year, r.document_kind, r.account_name,
        r.total_yen as revenue_yen, e.total_yen as expenditure_yen
    from {{ ref('revenue') }} r
    join {{ ref('expenditure') }} e
      on e.jurisdiction_code = r.jurisdiction_code and e.fiscal_year = r.fiscal_year
     and e.document_kind = r.document_kind and e.account_name = r.account_name
     and e.amendment_number is not distinct from r.amendment_number
    where r.amendment_number is null
), declared as (
    select * from {{ ref('fiscal_account_imbalance') }} where {{ only_jurisdictions('jurisdiction_code') }}
), carried as (
    select r.jurisdiction_code, r.fiscal_year, r.account_name, sum(s.amount_yen) as amount_yen
    from {{ ref('revenue') }} r
    join {{ ref('revenue_subject') }} s using (revenue_id)
    where r.document_kind = 'settlement' and r.amendment_number is null
      and s.level = 'kan' and s.name like '%繰越金%'
    group by all
)
select a.jurisdiction_code, a.fiscal_year, a.account_name, 'initial_revenue_expenditure_differ' as failure,
    a.revenue_yen, a.expenditure_yen
from accounts a
left join declared d using (jurisdiction_code, fiscal_year, account_name)
where a.document_kind = 'initial' and a.revenue_yen is distinct from a.expenditure_yen
  and (d.revenue_yen is distinct from a.revenue_yen or d.expenditure_yen is distinct from a.expenditure_yen)
union all
select d.jurisdiction_code, d.fiscal_year, d.account_name, 'declared_imbalance_not_found', a.revenue_yen, a.expenditure_yen
from declared d
left join accounts a on a.document_kind = 'initial' and a.jurisdiction_code = d.jurisdiction_code
 and a.fiscal_year = d.fiscal_year and a.account_name = d.account_name
where a.revenue_yen is distinct from d.revenue_yen or a.expenditure_yen is distinct from d.expenditure_yen
union all
select s.jurisdiction_code, s.fiscal_year, s.account_name, 'next_year_carryover_exceeds_surplus',
    s.revenue_yen - s.expenditure_yen, c.amount_yen
from accounts s
join carried c on c.jurisdiction_code = s.jurisdiction_code and c.account_name = s.account_name
 and c.fiscal_year = s.fiscal_year + 1
where s.document_kind = 'settlement' and c.amount_yen > s.revenue_yen - s.expenditure_yen
