-- 議会の会議録（pipeline/assembly/ingest.py）と論点（pipeline/assembly/topics.py）の表。どちらも手元の script が本番の D1 に直接書き（ADR 0054・0056）、
-- 本番には script が作った表がある。ここでは同じ形を if not exists で持ち、手元と試験の D1 を作る（本番に当てても何もしない）。
-- 形を変えるときは migration を足す（0008 から script は表を作らない。ADR 0060）。
create table if not exists "assembly_meeting" (
  "meeting_id" text primary key,
  "jurisdiction_code" text not null,
  "title" text not null,
  "kind" text not null,
  "body_name" text not null,
  "held_on" text not null,
  "source_url" text not null,
  "agenda" text not null,
  "content_hash" text not null
);
create index if not exists "assembly_meeting_jurisdiction_held_on" on "assembly_meeting" ("jurisdiction_code", "held_on");
create table if not exists "assembly_speech" (
  "meeting_id" text not null,
  "seq" integer not null,
  "speaker_label" text not null,
  "speaker_kind" text not null,
  "member_name" text,
  "body" text not null,
  primary key ("meeting_id", "seq")
);
create index if not exists "assembly_speech_member" on "assembly_speech" ("member_name");
create table if not exists "assembly_member" (
  "jurisdiction_code" text not null,
  "name" text not null,
  "surname" text not null,
  "given" text not null,
  primary key ("jurisdiction_code", "name")
);
create table if not exists "assembly_topic" (
  "jurisdiction_code" text not null,
  "topic_id" text not null,
  "name" text not null,
  "short" text not null,
  "summary" text not null,
  "domain" text not null,
  "centroid" text not null,
  primary key ("jurisdiction_code", "topic_id")
);
create table if not exists "assembly_topic_chunk" (
  "meeting_id" text not null,
  "seq" integer not null,
  "char_start" integer not null,
  "char_end" integer not null,
  "topic_id" text not null,
  "score" real not null,
  primary key ("meeting_id", "seq", "char_start")
);
create index if not exists "assembly_topic_chunk_topic" on "assembly_topic_chunk" ("topic_id");
