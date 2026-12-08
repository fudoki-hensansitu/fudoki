{% macro fiscal_year_notation(col) -%}
    regexp_full_match({{ col }}, '^(?:明治|大正|昭和|平成|令和)\s*(?:元|\d+)(?:\s*[~〜\-・,、]\s*(?:(?:明治|大正|昭和|平成|令和)\s*)?(?:元|\d+))*\s*年度$')
{%- endmacro %}
