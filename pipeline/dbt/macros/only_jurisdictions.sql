{% macro only_jurisdictions(column) %}
    {%- set codes = var('only_jurisdictions', []) -%}
    {%- if codes -%}{{ column }} in ({% for c in codes %}'{{ c }}'{% if not loop.last %}, {% endif %}{% endfor %}){%- else -%}true{%- endif -%}
{% endmacro %}
