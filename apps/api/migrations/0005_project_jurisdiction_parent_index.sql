create index if not exists project_jurisdiction_code_parent_project_id on project (jurisdiction_code, parent_project_id);
drop index if exists project_jurisdiction_code;
