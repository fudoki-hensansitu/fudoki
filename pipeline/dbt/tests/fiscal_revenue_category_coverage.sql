select distinct r.jurisdiction_code, r.fiscal_year, s.name as kan_name
from {{ ref('revenue_subject') }} s
join {{ ref('revenue') }} r using (revenue_id)
left join {{ ref('fiscal_revenue_category') }} c on c.kan_name = s.name
where s.level = 'kan' and r.account_kind = '一般会計' and substr(r.jurisdiction_code, 3, 3) <> '000'
  and c.kan_name is null
