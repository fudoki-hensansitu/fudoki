with account_kinds as (
    select distinct jurisdiction_code, account_name, account_kind
    from {{ ref('int_fiscal__accounts') }}
), unioned as (
    select node_id, document_kind,
        {{ fiscal_match_text('jurisdiction_code') }} as jurisdiction_code,
        {{ fiscal_match_text('account_name') }} as fund_name,
        {{ fiscal_cofog_name('kan_name') }} as kan_name,
        {{ fiscal_cofog_name('kou_name') }} as kou_name,
        {{ fiscal_match_text('kan_code') }} as kan_code,
        {{ fiscal_cofog_name('name') }} as moku_name, '' as setsu_name
    from {{ ref('int_fiscal__nodes') }}
    where direction = 'expenditure' and is_subject and node_kind = '目'
    union all
    select node_id, document_kind,
        {{ fiscal_match_text('jurisdiction_code') }} as jurisdiction_code,
        {{ fiscal_match_text('account_name') }} as fund_name,
        {{ fiscal_cofog_name('kan_name') }} as kan_name,
        {{ fiscal_cofog_name('kou_name') }} as kou_name,
        {{ fiscal_match_text('kan_code') }} as kan_code,
        {{ fiscal_cofog_name('name') }} as moku_name, '' as setsu_name
    from {{ ref('int_fiscal__csv_expenditure_nodes') }}
    where is_subject and node_kind = '目'
), mokus as (
    select u.*, k.account_kind
    from unioned u
    left join account_kinds k
      on {{ fiscal_match_text('k.jurisdiction_code') }} = {{ fiscal_match_text('u.jurisdiction_code') }}
     and {{ fiscal_match_text('k.account_name') }} = u.fund_name
    qualify row_number() over (
        partition by node_id, document_kind
        order by u.jurisdiction_code, fund_name, kan_name, kou_name, kan_code, moku_name, account_kind) = 1
), rules as (
    select rule_id, priority, status, cofog_code, moku_mode, coalesce(tentative, false) as tentative,
    {% for col in ['applies_to', 'match_fund', 'match_account_kind', 'match_kan', 'match_kou', 'match_kan_code', 'match_moku', 'match_setsu'] %}
        coalesce({% if col in ['match_kan', 'match_kou', 'match_moku'] %}{{ fiscal_cofog_name(col) }}{% else %}{{ fiscal_match_text(col) }}{% endif %}, '') as {{ col }}{% if not loop.last %},{% endif %}
    {% endfor %}
    from {{ ref('cofog_rules') }}
), rule_lists as (
    select *,
    {% for col in ['applies_to', 'match_fund', 'match_account_kind', 'match_kan', 'match_kou', 'match_kan_code', 'match_moku', 'match_setsu'] %}
        string_split({{ col }}, '|') as {{ col }}_options{% if not loop.last %},{% endif %}
    {% endfor %}
    from rules
)
select m.node_id, m.document_kind, r.rule_id, case when r.tentative and r.status = 'assigned' then 'tentative' else r.status end as cofog_status, r.cofog_code
from mokus m join rule_lists r on
{% for rule_col, moku_col in [('applies_to', 'jurisdiction_code'), ('match_fund', 'fund_name'),
    ('match_account_kind', 'account_kind'),
    ('match_kan', 'kan_name'), ('match_kou', 'kou_name'), ('match_kan_code', 'kan_code'),
    ('match_setsu', 'setsu_name')] %}
    (r.{{ rule_col }} = '' or list_contains(r.{{ rule_col }}_options, m.{{ moku_col }})) and
{% endfor %}
    (r.match_moku = '' or case when r.moku_mode = 'contains'
        then list_bool_or(list_transform(r.match_moku_options, lambda option: contains(m.moku_name, option)))
        else list_contains(r.match_moku_options, m.moku_name) end)
qualify row_number() over (partition by m.node_id, m.document_kind order by (r.applies_to = ''), r.priority) = 1
