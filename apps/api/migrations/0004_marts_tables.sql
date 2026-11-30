-- marts の表と索引（2026-11-30 の本番 D1 と同じ形。pipeline/serving/sync_d1.py が columns.json から作っていたもの）。
-- これからは表と索引の形を migration だけで決める（sync は行を写すだけにする）。本番には既にあるので if not exists で何もしない。
-- 手元と試験の D1 は、ここから作る。
create table if not exists "jurisdiction" (
  "jurisdiction_code" text primary key,
  "name" text,
  "prefecture_code" text,
  "prefecture_name" text,
  "ocd_id" text,
  "official_url" text
);
create table if not exists "fiscal_origin" (
  "origin_id" text primary key,
  "jurisdiction_code" text,
  "fiscal_year" integer,
  "document_kind" text,
  "amendment_number" integer,
  "title" text,
  "url" text,
  "format" text,
  "sha256" text
);
create table if not exists "expenditure" (
  "expenditure_id" text primary key,
  "jurisdiction_code" text,
  "fiscal_year" integer,
  "document_kind" text,
  "amendment_number" integer,
  "account_name" text,
  "account_kind" text,
  "total_yen" integer,
  "cofog_01_yen" integer,
  "cofog_02_yen" integer,
  "cofog_03_yen" integer,
  "cofog_04_yen" integer,
  "cofog_05_yen" integer,
  "cofog_06_yen" integer,
  "cofog_07_yen" integer,
  "cofog_08_yen" integer,
  "cofog_09_yen" integer,
  "cofog_10_yen" integer,
  "cofog_unclassified_yen" integer
);
create index if not exists "expenditure_jurisdiction_code" on "expenditure" (jurisdiction_code);
create index if not exists "expenditure_fiscal_year_document_kind_jurisdiction_code" on "expenditure" (fiscal_year, document_kind, jurisdiction_code);
create table if not exists "expenditure_origin_link" (
  "link_id" text primary key,
  "expenditure_id" text,
  "origin_id" text
);
create index if not exists "expenditure_origin_link_expenditure_id" on "expenditure_origin_link" (expenditure_id);
create index if not exists "expenditure_origin_link_origin_id" on "expenditure_origin_link" (origin_id);
create table if not exists "expenditure_subject" (
  "subject_id" text primary key,
  "node_key" text,
  "parent_subject_id" text,
  "expenditure_id" text,
  "level" text,
  "code" text,
  "name" text,
  "amount_yen" integer,
  "cofog_status" text,
  "cofog_code" text,
  "is_interfund_transfer" integer,
  "interfund_transfer_to" text,
  "origin_id" text
);
create index if not exists "expenditure_subject_expenditure_id_level" on "expenditure_subject" (expenditure_id, level);
create index if not exists "expenditure_subject_parent_subject_id" on "expenditure_subject" (parent_subject_id);
create table if not exists "expenditure_detail" (
  "detail_id" text primary key,
  "node_key" text,
  "parent_detail_id" text,
  "subject_id" text,
  "expenditure_id" text,
  "breakdown" text,
  "source_heading" text,
  "node_kind" text,
  "depth" integer,
  "code" text,
  "name" text,
  "department" text,
  "amount_yen" integer,
  "expenditure_setsu_id" text,
  "is_interfund_transfer" integer,
  "interfund_transfer_to" text,
  "origin_id" text
);
create index if not exists "expenditure_detail_subject_id_breakdown_depth" on "expenditure_detail" (subject_id, breakdown, depth);
create index if not exists "expenditure_detail_parent_detail_id" on "expenditure_detail" (parent_detail_id);
create index if not exists "expenditure_detail_expenditure_id_breakdown" on "expenditure_detail" (expenditure_id, breakdown);
create table if not exists "expenditure_location" (
  "line_id" text primary key,
  "origin_id" text,
  "kind" text,
  "source_page" integer,
  "source_x0" real,
  "source_y0" real,
  "source_x1" real,
  "source_y1" real,
  "amount_source_page" integer,
  "amount_source_x0" real,
  "amount_source_y0" real,
  "amount_source_x1" real,
  "amount_source_y1" real,
  "source_line" integer,
  "amount_source_line" integer
);
create table if not exists "revenue" (
  "revenue_id" text primary key,
  "jurisdiction_code" text,
  "fiscal_year" integer,
  "document_kind" text,
  "amendment_number" integer,
  "account_name" text,
  "account_kind" text,
  "total_yen" integer
);
create index if not exists "revenue_jurisdiction_code" on "revenue" (jurisdiction_code);
create index if not exists "revenue_fiscal_year_document_kind_jurisdiction_code" on "revenue" (fiscal_year, document_kind, jurisdiction_code);
create table if not exists "revenue_origin_link" (
  "link_id" text primary key,
  "revenue_id" text,
  "origin_id" text
);
create index if not exists "revenue_origin_link_revenue_id" on "revenue_origin_link" (revenue_id);
create index if not exists "revenue_origin_link_origin_id" on "revenue_origin_link" (origin_id);
create table if not exists "revenue_subject" (
  "subject_id" text primary key,
  "node_key" text,
  "parent_subject_id" text,
  "revenue_id" text,
  "level" text,
  "code" text,
  "name" text,
  "amount_yen" integer,
  "origin_id" text
);
create index if not exists "revenue_subject_revenue_id_level" on "revenue_subject" (revenue_id, level);
create index if not exists "revenue_subject_parent_subject_id" on "revenue_subject" (parent_subject_id);
create table if not exists "revenue_detail" (
  "detail_id" text primary key,
  "node_key" text,
  "parent_detail_id" text,
  "subject_id" text,
  "revenue_id" text,
  "source_heading" text,
  "node_kind" text,
  "depth" integer,
  "code" text,
  "name" text,
  "amount_yen" integer,
  "origin_id" text
);
create index if not exists "revenue_detail_subject_id_depth" on "revenue_detail" (subject_id, depth);
create index if not exists "revenue_detail_parent_detail_id" on "revenue_detail" (parent_detail_id);
create index if not exists "revenue_detail_revenue_id" on "revenue_detail" (revenue_id);
create table if not exists "revenue_location" (
  "line_id" text primary key,
  "origin_id" text,
  "source_page" integer,
  "source_x0" real,
  "source_y0" real,
  "source_x1" real,
  "source_y1" real,
  "amount_source_page" integer,
  "amount_source_x0" real,
  "amount_source_y0" real,
  "amount_source_x1" real,
  "amount_source_y1" real
);
create table if not exists "fiscal_revenue_category" (
  "kan_name" text primary key,
  "category" text
);
create table if not exists "evaluation" (
  "evaluation_id" text primary key,
  "jurisdiction_code" text,
  "fiscal_year" integer
);
create index if not exists "evaluation_jurisdiction_code" on "evaluation" (jurisdiction_code);
create table if not exists "evaluation_origin" (
  "origin_id" text primary key,
  "evaluation_id" text,
  "jurisdiction_code" text,
  "fiscal_year" integer,
  "title" text,
  "url" text,
  "landing_url" text,
  "sha256" text
);
create index if not exists "evaluation_origin_evaluation_id" on "evaluation_origin" (evaluation_id);
create table if not exists "evaluation_sheet" (
  "sheet_id" text primary key,
  "evaluation_id" text,
  "origin_id" text,
  "jurisdiction_code" text,
  "fiscal_year" integer,
  "page" integer,
  "name" text,
  "account_name" text,
  "kan_name" text,
  "kou_name" text,
  "moku_name" text,
  "jigyo_name" text,
  "kan_code" text,
  "kou_code" text,
  "moku_code" text,
  "department" text,
  "division" text,
  "budget_yen" integer,
  "settled_yen" integer,
  "grade_label" text,
  "direction" text,
  "direction_code" text,
  "initial_expenditure_subject_id" text,
  "settlement_expenditure_subject_id" text
);
create index if not exists "evaluation_sheet_evaluation_id" on "evaluation_sheet" (evaluation_id);
create index if not exists "evaluation_sheet_jurisdiction_code_fiscal_year" on "evaluation_sheet" (jurisdiction_code, fiscal_year);
create table if not exists "evaluation_indicator" (
  "indicator_id" text primary key,
  "sheet_id" text,
  "position" integer,
  "name" text,
  "unit" text,
  "definition" text,
  "final_target_text" text,
  "final_target_year_text" text
);
create index if not exists "evaluation_indicator_sheet_id" on "evaluation_indicator" (sheet_id);
create table if not exists "evaluation_indicator_value" (
  "value_id" text primary key,
  "indicator_id" text,
  "fiscal_year" integer,
  "target_text" text,
  "actual_text" text
);
create index if not exists "evaluation_indicator_value_indicator_id" on "evaluation_indicator_value" (indicator_id);
create table if not exists "project" (
  "project_id" text primary key,
  "jurisdiction_code" text,
  "first_year" integer,
  "first_year_kind" text,
  "last_year" integer,
  "last_year_kind" text,
  "parent_project_id" text
);
create index if not exists "project_jurisdiction_code" on "project" (jurisdiction_code);
create index if not exists "project_parent_project_id" on "project" (parent_project_id);
create table if not exists "project_year" (
  "project_year_id" text primary key,
  "project_id" text,
  "fiscal_year" integer,
  "initial_expenditure_detail_id" text,
  "settlement_expenditure_detail_id" text
);
create index if not exists "project_year_project_id_fiscal_year" on "project_year" (project_id, fiscal_year);
create index if not exists "project_year_fiscal_year" on "project_year" (fiscal_year);
create index if not exists "project_year_initial_expenditure_detail_id" on "project_year" (initial_expenditure_detail_id);
create index if not exists "project_year_settlement_expenditure_detail_id" on "project_year" (settlement_expenditure_detail_id);
create table if not exists "evaluation_sheet_project" (
  "link_id" text primary key,
  "sheet_id" text,
  "jurisdiction_code" text,
  "fiscal_year" integer,
  "project_id" text,
  "method" text
);
create index if not exists "evaluation_sheet_project_sheet_id" on "evaluation_sheet_project" (sheet_id);
create index if not exists "evaluation_sheet_project_project_id_fiscal_year" on "evaluation_sheet_project" (project_id, fiscal_year);
create table if not exists "source_page_text" (
  "page_id" text primary key,
  "jurisdiction_code" text,
  "sha256" text,
  "page" integer,
  "text" text,
  "truncated" integer
);
create index if not exists "source_page_text_sha256_page" on "source_page_text" (sha256, page);
