{% set relations = fiscal_pdf_relations() %}
{% for relation in relations %}
select t.source_table_key, n.node_key, n.parent_node_key,
    {{ trim_cell('n.axis_header') }} as axis_header, n.depth::integer as depth,
    {{ trim_cell('n.level_header') }} as level_header,
    {{ trim_cell('n.code_text') }} as code_text, {{ trim_cell('n.name_text') }} as name_text,
    n.physical_page::integer as physical_page, n.x0, n.y0, n.x1, n.y1
from {{ ingestion_table(relation ~ '_nodes') }} n
cross join {{ source('fiscal_metadata', 'tables') }} t
where t.relation_prefix = '{{ relation }}'
{% if not loop.last %}union all{% endif %}
{% endfor %}
{% if not relations %}
select null::varchar as source_table_key, null::varchar as node_key, null::varchar as parent_node_key,
    null::varchar as axis_header, null::integer as depth, null::varchar as level_header,
    null::varchar as code_text, null::varchar as name_text,
    null::integer as physical_page, null::double as x0, null::double as y0, null::double as x1, null::double as y1
where false
{% endif %}
