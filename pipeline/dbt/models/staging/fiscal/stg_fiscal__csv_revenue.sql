{% set csv_tables = source('fiscal_metadata', 'csv_tables') %}
{% set relations = fiscal_csv_inputs('numbered', 'revenue') %}
{% for item in relations %}
select t.source_table_key,
    {{ trim_cell('"01会計"') }} as account_raw,
    {{ trim_cell('"02款"') }} as kan_raw,
    {{ trim_cell('"03項"') }} as kou_raw,
    {{ trim_cell('"04目"') }} as moku_raw,
    {{ trim_cell('"05節"') }} as setsu_raw,
    {{ trim_cell('"06細節"') }} as saisetsu_raw,
    {{ trim_cell('"07細々節"') }} as saisai_raw,
    "{{ item[2] }}" as amount_text, {{ staging_amount('"' ~ item[2] ~ '"') }} as amount,
    source_line_start::integer as source_line_start,
    source_line_end::integer as source_line_end
from read_parquet({{ parquet_files([item[1]]) }})
cross join {{ csv_tables }} t
where t.relation_prefix = '{{ item[0] }}'
{% if not loop.last %}union all{% endif %}
{% endfor %}
{% if not relations %}
select null::varchar as source_table_key, null::varchar as account_raw, null::varchar as kan_raw,
    null::varchar as kou_raw, null::varchar as moku_raw, null::varchar as setsu_raw, null::varchar as saisetsu_raw,
    null::varchar as saisai_raw, null::varchar as amount_text, null::bigint as amount,
    null::integer as source_line_start, null::integer as source_line_end
where false
{% endif %}
