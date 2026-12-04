-- 区側の役職の一覧を論点の側で持つのをやめる。区側の役職と名前は会議録の取り込みが発言ごとに持ち、api の会議録の口が返す（ADR 0060）
alter table "assembly_topic_minutes" drop column "official_roles";
