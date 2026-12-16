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
),

leaves as (
    select expenditure_id,
        {%- for d in ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'] %}
        coalesce(sum(amount_yen) filter (where split_part(cofog_code, '.', 1) = '{{ d }}'), 0) as cofog_{{ d }}_yen{{ ',' if not loop.last }}
        {%- endfor %}
    from {{ ref('expenditure_subject') }}
    join {{ ref('int_fiscal__subject_path') }} using (subject_id)
    where is_leaf
    group by expenditure_id
),

totals as (
    select k.expenditure_id, k.total_yen,
        {%- for d in ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'] %}
        coalesce(l.cofog_{{ d }}_yen, 0) as cofog_{{ d }}_yen,
        {%- endfor %}
        k.total_yen
        {%- for d in ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'] %} - coalesce(l.cofog_{{ d }}_yen, 0){% endfor %} as cofog_unclassified_yen
    from kan k
    left join leaves l using (expenditure_id)
)

select r.*, t.total_yen,
    {%- for d in ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'] %}
    t.cofog_{{ d }}_yen,
    {%- endfor %}
    t.cofog_unclassified_yen
from roots r
left join totals t using (expenditure_id)
