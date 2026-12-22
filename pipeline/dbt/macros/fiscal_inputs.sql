{% macro fiscal_pdf_files(column) %}
    {% if not execute %}{{ return([]) }}{% endif %}
    {% set found = run_query('select ' ~ column ~ ' from ' ~ source('fiscal_metadata', 'tables') ~ ' order by 1') %}
    {{ return(found.columns[0].values() | list) }}
{% endmacro %}

{% macro fiscal_csv_inputs(layout, direction) %}
    {% if not execute %}{{ return([]) }}{% endif %}
    {% set found = run_query('select relation_prefix, path, amount_column from ' ~ source('fiscal_metadata', 'csv_tables')
        ~ " where layout = '" ~ layout ~ "' and direction = '" ~ direction ~ "' order by 1") %}
    {{ return(found.rows) }}
{% endmacro %}

{% macro parquet_files(paths) -%}
    [{% for path in paths %}'{{ path | replace("'", "''") }}'{% if not loop.last %}, {% endif %}{% endfor %}]
{%- endmacro %}
