-- 事業の一覧（自治体の eq と parent_project_id の is_null）を複合索引で引く（docs/prd/project-search/dd.md の「索引」）。
-- marts の表と索引は pipeline/serving/sync_d1.py が columns.json から作るが、索引の集合が変わると sync は表ごと作り直す
-- （書き込み約167万行）。索引だけを足し替えれば済むので、ここで先に作る。名前は sync_d1 の index_name（<表>_<列>）と同じにし、
-- 次の同期が columns.json と一致と見て作り直さないようにする。
create index if not exists project_jurisdiction_code_parent_project_id on project (jurisdiction_code, parent_project_id);
drop index if exists project_jurisdiction_code;
