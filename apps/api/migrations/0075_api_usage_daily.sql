create table if not exists "api_usage_daily" (
  "user_id" text not null,
  "day" text not null,
  "surface" text not null,
  "calls" integer not null,
  primary key ("user_id", "day", "surface")
);
