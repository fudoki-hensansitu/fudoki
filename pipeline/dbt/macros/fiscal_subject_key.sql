{% macro fiscal_subject_key(prefix='') -%}
list_concat([{{ prefix }}jurisdiction_code, {{ prefix }}fiscal_year::varchar, {{ prefix }}account_name, {{ prefix }}kan_key,
    {{ prefix }}kou_code, {{ prefix }}moku_code],
    case when {{ prefix }}direction = 'revenue' then ['revenue'] else []::varchar[] end)
{%- endmacro %}
