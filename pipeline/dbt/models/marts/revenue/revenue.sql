with roots as (
    select distinct {{ revenue_id('r.') }} as revenue_id, r.jurisdiction_code, r.fiscal_year, r.document_kind,
        r.amendment_number, r.account_name, a.account_kind
    from {{ ref('int_fiscal__revenue_rows') }} r
    left join {{ ref('int_fiscal__accounts') }} a using (jurisdiction_code, fiscal_year, account_name)
    where r.row_id in (select subject_id from {{ ref('revenue_subject') }})
       or r.row_id in (select detail_id from {{ ref('revenue_detail') }})
)
select r.*,
    (select sum(s.amount_yen) from {{ ref('revenue_subject') }} s
     where s.revenue_id = r.revenue_id and s.level = 'kan')::bigint as total_yen
from roots r
