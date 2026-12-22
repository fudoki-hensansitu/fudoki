{% macro uuid5(name) -%}
{%- set h = "sha1(unhex('4bb9d1dec6cf5070bda46027c9e70de9') || encode(" ~ name ~ "))" -%}
substr({{ h }}, 1, 8) || '-' || substr({{ h }}, 9, 4) || '-5' || substr({{ h }}, 14, 3) || '-'
    || printf('%x', (('0x' || substr({{ h }}, 17, 1))::int & 3) | 8) || substr({{ h }}, 18, 3) || '-' || substr({{ h }}, 21, 12)
{%- endmacro %}

{% macro content_id(material) -%}
{{ uuid5('sha256(to_json(' ~ material ~ '))') }}
{%- endmacro %}
