-- 区側の話し手の役職と名前（ADR 0060）。pipeline/assembly/ingest.py が議会ごとに宣言した印字のルールで分けて書く。
-- 入れ済みの発言は NULL のまま入り、ingest.py --reparse で埋める。
alter table "assembly_speech" add column "speaker_role" text;
alter table "assembly_speech" add column "speaker_name" text;
