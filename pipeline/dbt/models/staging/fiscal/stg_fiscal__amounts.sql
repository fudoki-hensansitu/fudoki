{% set tables = source('fiscal_metadata', 'tables') %}
{% set files = fiscal_pdf_files('amounts_path') %}
{% if files %}
select t.source_table_key, a.node_key, {{ trim_cell('a.header_path') }} as header_path,
    a.amount_text, {{ staging_amount('a.amount_text') }} as amount,
    {{ trim_cell('a.unit_text') }} as unit_text,
    a.physical_page::integer as physical_page, a.x0, a.y0, a.x1, a.y1
from read_parquet({{ parquet_files(files) }}, filename = true) a
join {{ tables }} t on t.amounts_path = a.filename
{% else %}
select null::varchar as source_table_key, null::varchar as node_key, null::varchar as header_path,
    null::varchar as amount_text, null::bigint as amount, null::varchar as unit_text,
    null::integer as physical_page, null::double as x0, null::double as y0, null::double as x1, null::double as y1
where false
{% endif %}
