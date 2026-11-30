-- 配信の kill switch（ADR 0022）。marts の表と索引は 0004 から migration で持つ（ADR 0057。それまでは pipeline/serving/sync_d1.py が作っていた）。
create table control (
  key text primary key,
  value text not null
);

insert into control (key, value) values ('serving', 'on');
