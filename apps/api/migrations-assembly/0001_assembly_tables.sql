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
  "speaker_role" text,
  "speaker_name" text,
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
