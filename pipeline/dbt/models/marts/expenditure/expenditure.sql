with roots as (
    select distinct {{ expenditure_id('r.') }} as expenditure_id, r.jurisdiction_code, r.fiscal_year, r.document_kind, r.amendment_number, r.account_name, r.account_kind
    from {{ ref('int_fiscal__expenditure_rows') }} r
    where r.row_id in (select subject_id from {{ ref('expenditure_subject') }})
       or r.row_id in (select detail_id from {{ ref('expenditure_detail') }})
),

kan as (
    select expenditure_id, sum(amount_yen) as total_yen
    from {{ ref('expenditure_subject') }}
    where level = 'kan'
    group by expenditure_id
)

select r.*, k.total_yen
from roots r
left join kan k using (expenditure_id)
