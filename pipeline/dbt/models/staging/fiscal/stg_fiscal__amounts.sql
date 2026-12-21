{% if env_var('MEASURE_DIRECT', '') == '1' %}
{% set found = run_query('select amounts from ingestion.paths order by 1') if execute else none %}
{% set files = found.columns[0].values() if execute else ['x'] %}
select t.source_table_key, a.node_key, {{ trim_cell('a.header_path') }} as header_path,
    a.amount_text, {{ staging_amount('a.amount_text') }} as amount,
    {{ trim_cell('a.unit_text') }} as unit_text,
    a.physical_page::integer as physical_page, a.x0, a.y0, a.x1, a.y1
from read_parquet([{% for f in files %}'{{ f }}'{% if not loop.last %}, {% endif %}{% endfor %}], filename = true) a
join ingestion.paths f on f.amounts = a.filename
join {{ source('fiscal_metadata', 'tables') }} t using (relation_prefix)
{% else %}
{% for relation in fiscal_pdf_relations() %}
select t.source_table_key, a.node_key, {{ trim_cell('a.header_path') }} as header_path,
    a.amount_text, {{ staging_amount('a.amount_text') }} as amount,
    {{ trim_cell('a.unit_text') }} as unit_text,
    a.physical_page::integer as physical_page, a.x0, a.y0, a.x1, a.y1
from {{ ingestion_table(relation ~ '_amounts') }} a
cross join {{ source('fiscal_metadata', 'tables') }} t
where t.relation_prefix = '{{ relation }}'
{% if not loop.last %}union all{% endif %}
{% endfor %}
{% endif %}
