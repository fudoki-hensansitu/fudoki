{% macro ingestion_table(name) %}
    {{ return(api.Relation.create(database=target.database, schema='ingestion', identifier=name)) }}
{% endmacro %}
