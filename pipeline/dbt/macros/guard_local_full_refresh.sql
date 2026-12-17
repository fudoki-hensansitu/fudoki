{% macro guard_local_full_refresh() %}
    {%- if flags.FULL_REFRESH and env_var('CI', '') != 'true' -%}
        {{ exceptions.raise_compiler_error('手元では --full-refresh を回さない。全件の build は CI（sync-d1.yml・queria.yml）で回す。手元で確かめるのは bun run --cwd pipeline dbt:build -- --jurisdiction <自治体コード>') }}
    {%- endif -%}
{% endmacro %}
