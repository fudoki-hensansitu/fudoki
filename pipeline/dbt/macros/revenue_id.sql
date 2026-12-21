{% macro revenue_id(prefix='') -%}
{{ content_id("[" ~ prefix ~ "jurisdiction_code, " ~ prefix ~ "fiscal_year::varchar, " ~ prefix ~ "document_kind, coalesce("
    ~ prefix ~ "amendment_number::varchar, ''), " ~ prefix ~ "account_name, 'revenue']") }}
{%- endmacro %}
