{% macro fiscal_csv_layout_relations(layout, direction) %}
    {% set found = [] %}
    {% for item in fiscal_csv_relations() if item['direction'] == direction %}
        {% set relation = ingestion_table(item['relation']) %}
        {% if execute %}
            {% set names = adapter.get_columns_in_relation(relation) | map(attribute='name') | list %}
            {% if '01会計' in names %}{% set kind = 'numbered' %}
            {% elif '会計名称' in names %}{% set kind = 'named' %}
            {% else %}{{ exceptions.raise_compiler_error('CSV relation without a known column layout: ' ~ item['relation']) }}
            {% endif %}
            {% if kind == layout %}{% do found.append(item) %}{% endif %}
        {% endif %}
    {% endfor %}
    {{ return(found) }}
{% endmacro %}
