# 事業の検索を事業で返す（設計）

`search_projects` の応答は今、事業の年度の行（`project_years`）に事業（`projects`）を横に添えた形になっている。これを、事業（当たった年度を中に持つ）と `next_page_token` だけにする。あわせて、自治体の事業の一覧が全国の事業を読む実行計画を、索引で直す。2026-11-30 に yuito が決めた（案1）。

## 背景

- 応答の主役が事業の年度で、事業は横に添えている（sideload）。AIP-132・AIP-136 では、メソッドが返すのはその resource の配列と `next_page_token` だけである。事業の年度は事業の子（`projects/{id}/years/{fy}`）にあたる
- 1頁の件数は事業の年度の行の数なので、年度をまたぐ検索では同じ事業が何行も出る。web は内訳の事業を5年度分の行で取り、事業ごとに最新の年度を選び直している（`latestKids`）
- 自治体の事業の一覧は、1回で約5.1万〜5.5万行を読む。原因は実行計画である。`project p CROSS JOIN project_year y` の外側の条件 `parent_project_id IS NULL` を、SQLite は等号とみなす。そのため `project(parent_project_id)` の索引から読み始め、全国の親の無い事業 51,033 行を読んでから自治体で絞る。2026-11-30 の EXPLAIN では、狛江 R7 で 57,934 行だった。`INDEXED BY` で自治体の索引を使わせると 17,214 行になる
- 本番 D1 の件数（2026-11-30）: project 416,381 行（うち親の無い事業 51,033）、project_year 1,046,329 行

## 入力

形は今の検索の共通の部品（必須の `fiscal_year`・`where`・`order_by`・ページ）のままにする。

- `fiscal_year {min, max}`: 必須のまま（5年度まで）。返す年度と、年度の条件を当てる範囲を決める。bind の上限（年度の IN と条件の値で90）もこれで抑える
- `where`: 列ごとに1つ、AND。列は2種類ある
  - 事業の列: `project_id`・`jurisdiction_code`・`first_year`・`first_year_kind`・`last_year`・`last_year_kind`・`parent_project_id`
  - 年度の列: 前に `years.` を付ける。`years.project_year_id`・`years.name`・`years.account_name`・`years.kan_name`・`years.kou_name`・`years.moku_name`・`years.initial_expenditure_detail_id`・`years.settlement_expenditure_detail_id`・`years.initial_expenditure_subject_id`・`years.settlement_expenditure_subject_id`・`years.initial_cofog_code`・`years.settlement_cofog_code`・`years.budget_yen`・`years.settled_yen`
- `order_by`: 事業の列（`project_id`・`first_year`・`last_year`）か、年度の列（`years.budget_yen`・`years.settled_yen`・`years.name`）。年度の列で並べるのは、`fiscal_year` が1年度のときだけにする（2年度以上は 400 `INVALID_ARGUMENT`）。最後に `project_id` を足す。NULL はどの列でも、昇順・降順とも最後にする（`NULLS LAST`）。今は何もしていないので、昇順では NULL が先頭に来ている
- `page_size`（既定100、最大1000）・`page_token`: 件数は事業の数で数える

`years.` を付けるのは、AIP-160 の書き方（子のフィールドを `.` でたどる）に合わせ、条件が事業と年度のどちらに掛かるかを入力で分かるようにするためである。SQL では列名をそのまま使わず、`years.` を外して年度の別名（`y`）の列に対応させる。対応は事業の read model（`apps/api/src/project/query.ts`）に持つ。

## 意味

- 事業が当たるのは、次の2つを両方満たすとき
  - 事業の列の条件をすべて満たす
  - `fiscal_year` の範囲の中に、年度の列の条件をすべて満たす年度が1つ以上ある。年度の条件は、同じ年度の行で全部満たす必要がある
- 応答の `years` には、その事業の当たった年度だけを入れる（年度の順）。事業の全年度は `get_project` で引く
- 年度の列で並べるときは、その1年度の値で並べる

## 出力

```ts
{
  projects: (ProjectRow & { years: ProjectYearRow[] })[]
  next_page_token: string | null
}
```

- `ProjectRow`・`ProjectYearRow` は `get_project` と同じ型を使う。ただし `get_project` の応答は `{ project, years }` で、年度は事業の中ではなく横に並ぶ。この形の違いは今回は揃えない
- COFOG の列（`years.initial_cofog_code` など）は今と同じく条件にだけ使い、行には出さない
- 年度の行は最大で 1000件 × 5年度 = 5,000行になる（今は最大1,000行）。そこで、2年度以上を指すときは `page_size` の最大を200にする

## SQL

2往復で読む（今の実装も2往復）。

1. 当たった事業を頁の分だけ選び、事業の ID と当たった年度の ID を返す。単独の文で読む
   - 1年度のとき: `project p CROSS JOIN project_year y`（今と同じく事業を外側に固定する）に、条件と並びに要る内訳・科目だけを JOIN する。行は事業と年度で一意（`project_year_id` は事業と年度から作る ID）なので、GROUP BY は要らない。`y.project_year_id` を返す
   - 2年度以上のとき: 年度の列で並べないので、`FROM project p WHERE <事業の条件> AND EXISTS (SELECT 1 FROM project_year y … WHERE y.project_id = p.project_id AND y.fiscal_year IN (…) AND <年度の条件>)` の形にする。当たった年度の ID は、同じ副問い合わせの `group_concat(y.project_year_id)` で返す
   - 年度の ID・内訳の ID の `eq` で絞るとき（web の事業リンク）: 今と同じく事業の年度を外側にする（`year-first`）。2年度以上は `p.project_id IN (SELECT y.project_id FROM project_year y WHERE <ID の eq>)` の形にする
2. 1文目で得た ID で、事業（`PROJECT_VIEW`）と年度（`PROJECT_YEAR_TABLE`）を1回の batch で読む。どちらも `IN (SELECT value FROM json_each(?))` の bind 1つで引く。2文目では年度の条件を当て直さないので、返す年度は1文目と必ず一致する。COFOG の列が `PROJECT_YEAR_TABLE` に無くても困らない。事業は1文目の順に JS で並べ直し、年度は事業ごとに年度の順に並べる

1文目を副問い合わせにして2文目以降に繰り返す形（`searchRows` の出典の読み方）にはしない。重い1文目を3回走らせることになり、bind も100を超えるからである。

`page_token` の指紋の接頭辞を変え（`search_projects_v2`）、年度の行で数えた古い token は 400 にする。指紋が今のままだと、`years.` を含まない検索では古い token が通ってしまう。

### 索引

- `project` に `(jurisdiction_code, parent_project_id)` を足し、`(jurisdiction_code)` は消す（前の列だけの検索もこの索引で引ける）。`(parent_project_id)` は内訳の事業（親の ID の `eq`）と、自治体で絞らない親の `is_null` に使うので残す
- 原因: 統計の無い SQLite は `IS NULL` を等号と同じに見積もる。自治体の索引だけだと、一覧（自治体の `eq` と親の `is_null`）で `(parent_project_id)` の索引を選び、全国の親の無い事業 約5.1万行を読んでから自治体を絞っていた
- 本番 D1 の計測（2026-11-30、狛江 R7 の一覧、web が送る形＝一般会計・予算額ありで絞る）: 今は 57,934 行。`+"parent_project_id" IS NULL` で親の索引を外すと 17,214 行で、内訳は「狛江の事業を全部 10,313・親の無い事業の年度 1,504・候補695件の会計と金額の確認 約2,000」。複合索引で 10,313 が 1,504 になるので、約5,000行の見込み。`+` は自治体で絞らない検索で project を全部なめるので使わない
- 2段で読む: `search_projects` は1文目で頁の年度の ID だけを選び（SQLite は使わない列の LEFT JOIN を省くので、並びと条件に要る JOIN だけが全候補に走る）、2文目でその行を ID で引く。名前・款項目の JOIN は頁の行だけに走る（狛江 R7 で 2文目は約140行）
- 統計の無い SQLite は、等号2つの複合索引を等号1つの索引より安く見積もるので、`INDEXED BY` は使わない。planner が複合索引を選ぶことは `apps/api/src/plan.test.ts`（EXPLAIN の回帰テスト）で固定する
- 本番 D1 には migration（`apps/api/migrations/0005_project_jurisdiction_parent_index.sql`。その前の 0004 は今の marts の表と索引を if not exists で写したもので、本番では何もしない）で索引だけを足し替える。索引の集合が変わると sync は表ごと作り直す（約416k ×（表2回＋索引2本）≒ 約167万行）が、索引を作るだけなら書き込みは約42万行で済む。名前を sync_d1 の `index_name` と同じにするので、次の同期は columns.json と一致と見て作り直さない（yuito 11-30「pipelineとは別にmigration作っても良い」）

## web の直し

| 呼び出し | 今 | 後 |
| --- | --- | --- |
| 事業の一覧（`readListPage`） | 年度の行を `rowsOf` で事業の行にする | `projects[].years[0]` から行を作る |
| 1件の行（`readProjectOfId`） | `rowsOf` | 同上 |
| 内訳の事業（`readProjectFull` の kids） | 5年度分の行を額の順で取り、`latestKids` で最新を選ぶ | `order_by` を外す（2年度以上では額で並べられない）。`projects[].years.at(-1)` が最新の年度。額の順の並べ替えは web に残す。1000件を超えると `project_id` の順で切れる |
| 事業リンク（`loadProjectIdsByDetail`） | 年度の行の内訳の ID から事業の ID を引く | `projects[].years` の内訳の ID から事業の ID を引く |
| sitemap（`projectSitemapResponse`） | 年度の行から ID を重ねずに集める | `projects[].project_id` |
| アシスタント | tool の説明と出力 | api の説明を直せば、web は包むだけ |

- `where`・`order_by` の年度の列名に `years.` を付ける
- 型の `rowsOf`・`YearRow`・`ProjectOf`（`jurisdiction/app/api.ts`）も直す
- `apps/web/server/jurisdiction.test.ts` の mock を新しい形にする

## 公開の契約

- REST `POST /v1/projects:search` と MCP `search_projects` の応答の形が変わる。外部の利用はほぼ無い（Workers Logs、2026-11-16）ので、版を分けずに置き換える。OpenAPI と MCP の出力 schema は zod から作るので、同じ PR で直る
- 手で書いた文言を直す
  - `project/tools.ts` の `searchDescription`（列名に `years.`、当たった年度だけを返す、年度で並べるのは1年度のとき）と `PROJECT_SEARCH_EXAMPLE`
  - `project/routes.ts` の summary（「事業の年度を検索する」）
  - `apps/docs/content/(data)/02-evaluations.mdx` の事業の検索の説明
- 検索の意味のテストは、今 `project_years` を前提にしている `apps/api/src/evaluation-project.test.ts` を直して足す。足す内容は、年度の条件が同じ年度の行で掛かること、2年度以上で年度の列の並びを断ること、古い token を断ること

## 決めること

1. 年度の列に `years.` を付けるか、今の平らな名前のままにするか（案: 付ける）
2. 2年度以上の範囲で年度の列で並べるのを断るか、最大・最小などで並べるか（案: 断る）
3. 2年度以上を指すときの `page_size` の最大（案: 200）
4. ~~`get_project` の `children` を残すか~~ 外した（2026-11-30）。web は使っておらず、直下の事業は `search_projects` の `parent_project_id` で引ける

## 切り替え

1. 停止スイッチは off のまま進める（本番の api は 503 のまま）。そうすれば、api と web の deploy のあいだにある、古い web が新しい api の応答を読む時間を気にしなくてよい
2. pipeline の `INDEXES` を直して merge する。`apps/api/src/columns.json` も変わるので deploy-api が走る。sync が project の表を作り直したら、本番 D1 で EXPLAIN を取り、効いていることを確かめる
3. api と web の検索の変更を同じ PR で merge する
4. 停止スイッチを戻すのは yuito の判断。戻したら、自治体の頁・事業のタブ・事業の頁の D1 の読み取りを1日分見る。ISR に置いた頁の古い `next` の token は 400 になるので、戻す前に deploy で CDN が空になっていることを確かめる
