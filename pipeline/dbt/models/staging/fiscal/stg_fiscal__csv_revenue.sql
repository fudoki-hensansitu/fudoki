{% set relations = fiscal_csv_layout_relations('numbered', 'revenue') %}
{% for item in relations %}{% set relation = item['relation'] %}
select t.source_table_key,
    {{ trim_cell('"01会計"') }} as account_raw,
    {{ trim_cell('"02款"') }} as kan_raw,
    {{ trim_cell('"03項"') }} as kou_raw,
    {{ trim_cell('"04目"') }} as moku_raw,
    {{ trim_cell('"05節"') }} as setsu_raw,
    {{ trim_cell('"06細節"') }} as saisetsu_raw,
    {{ trim_cell('"07細々節"') }} as saisai_raw,
    "{{ item['amount_column'] }}" as amount_text, {{ staging_amount('"' ~ item['amount_column'] ~ '"') }} as amount,
    source_line_start::integer as source_line_start,
    source_line_end::integer as source_line_end
from {{ ingestion_table(relation) }}
cross join {{ source('fiscal_metadata', 'csv_tables') }} t
where t.relation_prefix = '{{ relation }}'
{% if not loop.last %}union all{% endif %}
{% endfor %}
{% if not relations %}
select null::varchar as source_table_key, null::varchar as account_raw, null::varchar as kan_raw,
    null::varchar as kou_raw, null::varchar as moku_raw, null::varchar as setsu_raw, null::varchar as saisetsu_raw,
    null::varchar as saisai_raw, null::varchar as amount_text, null::bigint as amount,
    null::integer as source_line_start, null::integer as source_line_end
where false
{% endif %}
