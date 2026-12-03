# ADR 0055: api は集約の中に層を切り、ドメインの型を返す

状態: 提案（2026-11-30）。`columns.json`（D1 の表の契約と列の説明の置き場）は [ADR 0058](0058-d1-contract-in-dbt-yml.md) が dbt の yml に置き換えた。以下の `columns.json` は今は yml と読む。採用すると次の決定を置き換える。

- [aggregate-api の dd](../prd/aggregate-api/dd.md) の「`search` の応答は平らな行で、列は `columns.json` の契約のまま」「`get` も表の行のまま返す」（:107 の `locations` を含む）
- 同じ dd の :40・:109（列の説明の正本を `columns.json` の1つにし、`described` で API に付ける）は、表の行の型にだけ残す
- [ADR 0050](0050-project-tables-hold-keys-only.md) の4（API の行の形は変えない）。[ADR 0022](0022-serve-marts-via-worker-d1-rest-and-mcp.md)・[ADR 0047](0047-serving-tables-hold-no-derivable-columns.md) の API の行についての記述には、この ADR への注記を足す

## Context

apps/api は集約ごとの dir（`jurisdiction/`・`expenditure/`・`revenue/`・`evaluation/`・`project/`）を持ち、それぞれに `model.ts`（zod の型）・`queries.ts`（D1 の SQL）・`routes.ts`（REST）・`tools.ts`（操作の定義 `Tool`）を置いている。2026-11-30 に事業の検索を見直したときに、次のことがわかった。

- **型が DB と使い方に依存している**: `model.ts` が、次の3つを import している
  - `columns.ts`（D1 の表の定義と `columns.json`）。型の列は表の列から作る（`described(PROJECT_COLUMNS, …)`）
  - `shared/search`（検索の入力を表の定義から作る `yearSearchInputFor(PROJECT_YEAR_SEARCH)`）
  - `shared/paging`

  その結果、ドメインの型・表の行の型・操作の入出力が1ファイルに同居している
- **API が表の行を返している**: 返す型は集約ごとにばらばらである
  - 歳出・事業評価・事業の get・search は、表の行の型（`ProjectRow`・`SubjectRow`・`SheetRow` など）を返す
  - 歳入の `get_revenue` だけは、ドメインの型（`Revenue`）を返す
  - 自治体は、手で組んだ要約の型（`JurisdictionList`・`JurisdictionDetail`）を返す
  - ドメインの型 `Project`・`Expenditure`・`Evaluation`（[fiscal-domain-model](../prd/fiscal-records/fiscal-domain-model.md) を zod にしたもの）は定義だけで、どこからも使っていない
- **応答の形が resource になっていない**: `search_projects` は事業の年度の行を主役にし、事業を横に添えて返す。1頁の件数が事業の年度の数になり、web は事業ごとにまとめ直している。AIP-132・AIP-136 では、メソッドが返すのはその resource の配列と `next_page_token` である
- **層の決まりが無い**: 次のような import を止める仕組みが無い
  - `Tool` は MCP の登録（root の `tools.ts`・`app.ts`）と web のアシスタントが使う。一方、REST の `routes.ts` は `Tool` の名前・説明・入力だけを借り、処理は `queries.ts` を直に呼ぶ
  - web 向けの内部 RPC（`web-ops.ts`）も `queries.ts` を直に呼ぶ
  - `revenue/model.ts` が `expenditure/model.ts` を、`revenue/tools.ts` が `expenditure/tools.ts` を、`expenditure/routes.ts` が root の `origin-pdf.ts` を import している

## Decision

1. **集約の中に層を切る**。中心は型（domain）である。各集約は次の4つ（要るものは query も）を持ち、大きくなったら同じ名前の dir に分ける。

   ```
   <集約>/
     domain.ts      ドメインの型（resource）と、ドメインのロジック（不変条件・計算・判定）。zod と shared/domain だけを import する
     repository.ts  その集約の表の名前と定義、D1 の SQL、表の行の型、表の行をドメインの型に直す変換
     query.ts       read model。集約をまたいで読む SQL（事業 × 歳出の内訳・科目など）。repository と同じ高さ
     usecase.ts     操作（入力の schema・出力の schema・処理）。今の tools.ts の Tool。出力はドメインの型
     routes.ts      REST の route。usecase の Tool を呼ぶ
   ```

2. **依存は下向きだけにする**（緩い層）。上の層から下の層へは、どの層でも import してよい（usecase → domain、routes → domain の応答の schema など）。下から上は禁止する。加えて、**routes → repository** は禁止し、REST も web 向けの内部 RPC も usecase を通す。

   ```
   routes → usecase → repository・query → domain
   ```

   query は repository と同じ高さで、自分の集約の repository を import してよい。repository は query を import しない。routes は query も直に呼ばない。

   ドメインのロジックは、I/O を持たない関数として domain に置く（年度の範囲の検査、金額の段階の選び方など）。usecase は入力の検査・repository の呼び出し・domain の関数の組み立てだけを持ち、自分で判断を書かない。repository は SQL と表の行 → ドメインの型の変換だけを持つ。

3. **集約の間は domain だけを import する**。他の集約の repository・usecase・routes は import しない。例外は query で、他の集約の repository を import してよい。
   - **表は持ち主の集約の repository に置く**。表の名前が集約の名前か「集約_」で始まるもの（`expenditure_subject` は歳出、`project_year` は事業）と、`fiscal_revenue_category`（歳入）。どれでもない表（`fiscal_origin`・`source_page_text`・`control`）は shared に置く
   - **集約をまたぐ読み取りは read model にし、持ち主の集約の `query.ts` に置く**（2026-11-30 yuito: read model は domain には書かない。集約に属しているので集約の中に書く）。持ち主は読み取りの主語の集約である。事業の年度の名前・金額を歳出の内訳から引く読み取りは `project/query.ts`、評価シートを指した科目の COFOG で絞る検索は `evaluation/query.ts`
   - domain には他の集約の表も read model も書かない。resource に別の集約の値を入れ子にするときも、表に写さず query の JOIN で引く
   - 事業を歳出の集約に入れない理由: 歳出の根は年度 × 資料 × 会計の1冊（`expenditure`）で、事業は年度をまたぐので根が合わない。事業の根は `project` である

4. **共通の部品は shared に、層ごとに置く**。

   | 置き場 | 中身（今のファイル） |
   | --- | --- |
   | `shared/domain.ts` | 集約をまたぐ値（`FiscalYear`・`JurisdictionCode`・出典）、`ApiError`・`invalid`・`errorBody`（`errors.ts` から。エラーの body は REST・MCP・内部 RPC と出典の PDF の中継で同じ形なので domain に置く）、入力の上限 `MAX_*`（`shared/search.ts` から） |
   | `shared/repository/` | `columns.ts`（`columns.json` の読み込みと、検索の対象を組む部品 `searchView`・`viewOf`・`pathExprs`。表の名前と SQL は持たない）、検索の SQL（`search.ts`: `buildWhere`・`searchRows`・`countBinds`）、page token の符号化（`paging.ts`）、`Db`・`Ctx`（`db.ts`）、歳出・歳入が共有する出典の行（`origin.ts` の `OriginRow`）、停止スイッチの SQL（`serving.ts`）、出典の PDF の SQL と中継（`origin-pdf.ts`） |
   | `shared/usecase.ts` | `Tool` の型と `Ctx` の再 export、ページの入力と出力（`pageSize`・`pageTokenOf`・`nextPageToken`）、検索の入力の schema（`searchInputFor` など）と説明（`INPUT_HELP`） |
   | `shared/http.ts` | Hono の `AppEnv`（`ctx` だけを持ち、binding は持たない）、REST の query の `queryPageSize`、route の部品 |

   - `columns.json` は pipeline が書く生成物で、pipeline の出力先・CI の paths・試験の fixture が今の path（`apps/api/src/columns.json`）を指している。なので path は動かさず、読む `columns.ts` だけを shared/repository に移す
   - 表の定義は持ち主の集約の repository に、集約をまたぐ VIEW は query に置き、`columns.ts` には集約を知らない部品だけを残す（初めは VIEW の JOIN が集約をまたぐので割らなかった。read model の置き場を決めて割った）

5. **束ねるのは root だけ**。集約は root を import しない。root のファイルは次のとおり置く。

   | ファイル | 役目 |
   | --- | --- |
   | `app.ts` | 各集約の routes の mount、middleware、MCP の登録（`mcpServer()`）。MCP の登録は今と同じく root に残す。tool の並び・描画の tool・View の resource・suggestions の `_meta` を1か所で持つため。binding（`env.ts` の `Env`）を読み、要求ごとの `Ctx`（D1 と PDF の中継）を作って集約へ渡す |
   | `tools.ts` | MCP の tool の並びの正本。各集約の usecase の `Tool` を集める |
   | `web-ops.ts`・`web-entrypoint.ts`・`rpc.ts` | web 向けの内部 RPC と、web に渡す型。web だけの操作（`list_expenditures`・`count_evaluation_sheets`・`get_jurisdiction`）も、各集約の usecase の `Tool` に置いてから呼ぶ（MCP の並びの `tools.ts` には載せない） |
   | `suggestions.ts` | 次に呼ぶ候補。自治体の名前を引く SQL は自治体の repository（`namesOf`）に出す |
   | `source-pages.ts`・`source-pages-entrypoint.ts` | 出典の頁の文字の内部 RPC。今の place のまま |
   | `index.ts`・`testing.ts`・`gen/`・`assets.d.ts` | 入口・試験の部品・生成物。層の検査の外 |

6. **API の resource はドメインの型にする**。
   - usecase の出力はドメインの型で、表の行の型は repository の中だけで使う
   - `get` と `search` は同じ resource を返し、`search` の応答は resource の配列と `next_page_token` だけにする
   - **検索の入力も resource の語彙にする**。`where`・`order_by` の列は resource の field（子は `years.budget_yen` のように `.` でたどる）とし、repository が表の列に対応させる。出力に無い列で絞る状態を作らない
   - **列の説明**: resource の field の説明は、ドメインの型の `describe` を正本にする。表の行の型の説明は、今のまま `columns.json`（`_models.yml`）から付ける。2つの説明のずれは試験では拾えないので、resource を直す PR で両方を見る
   - **試験**: `model.test.ts`（表の行の型と `columns.json` の照合）は repository に残す。resource の契約は、今ある `Output.parse` の試験（`api.test.ts`・`evaluation-project.test.ts`）で守る。変換を項目ごとに確かめる試験は書かない
   - MCP の SDK は、応答（`structuredContent`）を出力の schema で検証する。そのため変換と strict なドメインの型がずれると、その tool の呼び出しが全部失敗する。resource を変える PR では、全 tool を一度呼ぶ試験を通す

7. **oxlint で守る**。apps/api に oxlint を入れ、層の規則を jsPlugin の rule（`apps/api/lint/layers.js`）で書く。web と同じく `bun run lint` と CI の verify-apps で回す。
   - oxlint の組み込みの `no-restricted-imports` は import の文字列の glob で比べるだけで、`./repository` と `../project/repository` のような書き方の違いを1つの規則にしにくい。そのため rule は import を絶対 path に解決し、path から（集約・shared・root、層）を求めて判定する。`domain.ts` と `domain/` は同じ層として扱う
   - 違反はファイルごとに全部出る（oxlint の既定）
   - 例外は、違反する import の行の `// oxlint-disable-next-line layers/boundary -- <理由>` で持つ。`--report-unused-disable-directives` を付けて回し、**使われなくなった例外も失敗**にする
   - `import type` も同じ依存として数える（型が中心なので）
   - **SQL の文字列に書いた表も見る**。import の検査は、表の名前を文字列で直に書いた SQL をすり抜ける（自治体の収録が `expenditure`・`evaluation` を SQL で直に読んでいた）。集約・shared のファイルの文字列とテンプレートの `FROM`・`JOIN` の直後の表の名前（大文字小文字を問わない）を読み、他の集約の表なら失敗にする（query は除く）。表は `columns.json` に実在する名前だけを数える。同じファイルに表の名前の定数を置いて `${…}` で埋める形は、repository の中の「表の名前だけの文字列」を見て止める（SQL を持たない層では `kind: 'project'` のような値と区別できないので見ない）。他のファイルから import した表の定数は、import の検査が見る
   - 試験（`*.test.ts`）と `apps/api/tests/` は `ignorePatterns` で外す
   - `../../../packages/…` の相対 import は、shared と root からだけ許す
   - `pipeline/verify/boundaries.ts`（apps・packages が pipeline を import しない、web と api の binding など、repo をまたぐ決まり）はそのまま残す。集約の中の層は持っていないので重ならない

## Considered Options

- **層を最上位に切る**（`domain/<集約>.ts`・`repository/<集約>.ts`・`routes/<集約>.ts`）: 層の規則は書きやすい。ただ、1つの集約を直すのに4つの dir をまたぐ。集約の間の規則（domain だけ）も、path から集約を読み取る必要があって書きにくい
- **集約の中に層を切る（この ADR）**: 集約を直すときは1つの dir の中で済む。集約の間の規則は「`../<他の集約>/domain` 以外を禁止（query からは repository も可）」と書ける
- **集約をまたぐ読み取りを shared/repository に置く**: 初めはこうした。ただ持ち主が見えず、どの集約の操作がどの表を読むかを lint で止められない。read model を query.ts として持ち主の集約に置けば、例外が1か所に集まる
- **read model を domain に置く**: domain が表と SQL を知ることになり、型を DB から独立させる目的に反する（yuito 2026-11-30）
- **interface の層を置く**（REST・MCP・内部 RPC の adapter を分ける）: adapter はどれも薄く、REST は `routes.ts` で足りる。yuito の判断で置かない（2026-11-30）
- **今のまま lint だけ足す**: `model.ts` に型と表の対応が同居しているので、規則を足した時点で全集約が違反になる。どこに移せばよいかの置き場も無い

## Consequences

移す順は次のとおり。どの段も、公開の REST・MCP の応答は 4 まで変えない。1〜3 は1つの PR で済ませた（2026-11-30。OpenAPI・MCP の tool・内部 RPC の schema が変わっていないことを書き出して比べた）。

1. apps/api に oxlint と層の rule を入れ、今の配置のまま回す。oxlint は層の rule だけを有効にし、既定の rule（correctness など）は切る。今の違反には disable の注釈と理由を付ける（ファイルは動かさない）
2. 移動と改名をする（`model.ts` → `domain.ts`、`queries.ts` → `repository.ts`、`tools.ts` → `usecase.ts`、shared を4つに分ける）。`paging`・`search`・`context`・`errors` は分けないと置けないので、この段で中身も分ける。あわせて次を直す
   - `structure.test.ts`（`shared/search.ts` の有無を見ている）
   - `source-pages.test.ts`（読むモジュールをファイル名で固定している）
   - `deploy-web.yml` の paths（`apps/api/src/*/model.ts`）
3. 応答の形を変えずに、例外を消す。次の4つを済ませる。型を DB から独立させるという目的の大半は、契約を変えずにこの段で得られる
   - 表の行の型を repository へ移す
   - 入出力を usecase へ移す
   - web だけの操作を usecase に置く
   - routes と内部 RPC が usecase を通るようにする
4. resource を変える。順は次のとおり
   - 最初は事業（View の描画の対象でなく、suggestions も読まず、web の利用箇所が少ない）。[project-search の dd](../prd/project-search/dd.md) をこの形で書き直す
   - 次に事業評価
   - **歳出は最後**。MCP Apps の View（`apps/api/ui/types.ts` が行の形を手で読む。lint・型の外）、suggestions、web の頁の大部分、docs の mdx が行の形に依存しているため
5. `apps/AGENTS.md` の api の節、aggregate-api の dd の表、ADR 0022・0047・0050 に注記する

その他の影響は次のとおり。

- resource を変えるたびに、公開の REST・MCP の契約が変わる（外部の利用はほぼ無い）。提出済みの MCP のディレクトリの説明も見直す
- web の呼び出しは同じ PR で直す。ただ deploy-api の完了から deploy-web が出るまでの数分は、古い web が新しい api を呼ぶ。この窓は、次のどちらかで扱う
  - 停止スイッチを off にしたあいだに出す（今がそう）
  - 足してから消す（expand/contract）で出す
- 手元の開発の web は、binding が無いと公開の REST（本番）に読み替える。そのため api を deploy するまで、手元の web は新しい形で動かない
