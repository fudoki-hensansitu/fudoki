-- 事業の一覧（自治体の eq と parent_project_id の is_null）を複合索引で引く（docs/prd/project-search/dd.md の「索引」）。
-- marts の表と索引は 0004 から migration で持つ。名前は sync_d1 の index_name（<表>_<列>）と同じにし、
-- 同期が columns.json と一致と見て表を作り直さないようにする（作り直すと書き込み約167万行）。
create index if not exists project_jurisdiction_code_parent_project_id on project (jurisdiction_code, parent_project_id);
drop index if exists project_jurisdiction_code;
