{% macro guard_local_full_refresh() %}
    {%- if env_var('CI', '') != 'true' -%}
        {%- if flags.FULL_REFRESH -%}
            {{ exceptions.raise_compiler_error('手元では --full-refresh を回さない。全件の build は CI（sync-d1.yml・queria.yml）で回す。手元で確かめるのは bun run --cwd pipeline dbt:build -- --jurisdiction <自治体コード>') }}
        {%- elif flags.WHICH in ('build', 'run') and not var('only_jurisdictions', []) -%}
            {{ exceptions.raise_compiler_error('手元では全件の dbt ' ~ flags.WHICH ~ ' を回さない（メモリが足りず Mac が固まる）。手元で確かめるのは bun run --cwd pipeline dbt:build -- --jurisdiction <自治体コード>。全件は CI（sync-d1.yml・queria.yml）で回す') }}
        {%- endif -%}
    {%- endif -%}
{% endmacro %}
