-- 議会の論点はアプリの都合の表なので、web の D1 へ移した（ADR 0059。web の migrations/0004_assembly_topics.sql）。
-- 本番は web の D1 へ移してから当てる（deploy-api が当てる）
drop index if exists "assembly_topic_chunk_topic";
drop table if exists "assembly_topic_chunk";
drop table if exists "assembly_topic";
