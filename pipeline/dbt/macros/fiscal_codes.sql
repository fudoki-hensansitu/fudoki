{% macro subject_level(expr) -%}
case {{ expr }} when '款' then 'kan' when '項' then 'kou' when '目' then 'moku' end
{%- endmacro %}

{% macro detail_breakdown(expr) -%}
case {{ expr }} when '事業' then 'project' when '節' then 'setsu' when 'その他' then 'other' end
{%- endmacro %}
