alter table "assembly_member" add column "member_id" text;
create unique index if not exists "assembly_member_member_id" on "assembly_member" ("member_id");
