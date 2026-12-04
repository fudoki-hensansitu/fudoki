-- 議会の論点の元の表を消す。論点は web の D1 に移し、topics.py --move で写し終えた（ADR 0059）
drop index if exists "assembly_topic_chunk_topic";
drop table if exists "assembly_topic_chunk";
drop table if exists "assembly_topic";
