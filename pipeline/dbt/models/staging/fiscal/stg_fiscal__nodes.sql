{% set tables = source('fiscal_metadata', 'tables') %}
{% set files = fiscal_pdf_files('nodes_path') %}
{% if files %}
select t.source_table_key, n.node_key, n.parent_node_key,
    {{ trim_cell('n.axis_header') }} as axis_header, n.depth::integer as depth,
    {{ trim_cell('n.level_header') }} as level_header,
    {{ trim_cell('n.code_text') }} as code_text, {{ trim_cell('n.name_text') }} as name_text,
    nullif({{ trim_cell('n.department_text') }}, '') as department_text,
    n.physical_page::integer as physical_page, n.x0, n.y0, n.x1, n.y1
from (select * from read_parquet({{ parquet_files(files) }}, filename = true, union_by_name = true)
    union all by name select null::varchar as department_text where false) n
join {{ tables }} t on t.nodes_path = n.filename
{% else %}
select null::varchar as source_table_key, null::varchar as node_key, null::varchar as parent_node_key,
    null::varchar as axis_header, null::integer as depth, null::varchar as level_header,
    null::varchar as code_text, null::varchar as name_text, null::varchar as department_text,
    null::integer as physical_page, null::double as x0, null::double as y0, null::double as x1, null::double as y1
where false
{% endif %}
