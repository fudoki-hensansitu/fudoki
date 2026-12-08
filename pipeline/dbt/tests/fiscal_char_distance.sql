-- depends_on: {{ ref('setsu_master') }}
select 'char_distance' as failure
where {{ fiscal_char_distance("'報償費'", "'報價費'") }} <> 1
   or {{ fiscal_char_distance("'需用費'", "'需一用一費'") }} <> 2
   or {{ fiscal_char_distance("'償還金利子及び割引料'", "'還金利子及び割引料'") }} <> 1
   or {{ fiscal_char_distance("'需用費'", "'需用費'") }} <> 0
   or {{ fiscal_char_distance("''", "'需用費'") }} <> 3
   or {{ fiscal_char_distance("'需用費'", "''") }} <> 3
   or {{ fiscal_char_distance("'旅費'", "'負担金補助及び交付金'") }} <= 2
   or {{ fiscal_setsu_strip("'負担金、補助および交付金'") }} <> '負担金補助及び交付金'
