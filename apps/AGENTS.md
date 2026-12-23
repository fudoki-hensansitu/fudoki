# apps

公開面。web（fudoki.dev）・api（api.fudoki.dev）・docs（docs.fudoki.dev）の3つの Cloudflare Workers と、`samples/` の小さなサンプル（まとめて1つの Worker）。

## web（`@fudoki/web`）

- 頁: 風土記の入口（`/`。MCP と REST の繋ぎ方と、風土記のアプリへの導線）、町の家計簿の入口（`/fiscal`。まちを選ぶ欄と、ほかのまちの検索）、会話（`/s/:id`・`/api/*`。会話は自治体の頁の入力から始める）、自治体の頁（`/tokyo/nakano`）、`/favicon.svg`・`/robots.txt`、samples のまち比べが読む地図のデータ（`/data/compare-map.json`）。`/spending`・`/compare` などサンプルの path は samples へ渡す（下の samples）。他は 404 で、HTML を望む要求には見つからない頁（`pages/404.tsx`、`middleware/02.site.ts` が rewrite する）を返す
- [Void](https://void.cloud/)（Vite）で build する。設定は `void.config.ts`。頁は `pages/`（layout のヘッダーを残して SPA で移る）、API・sitemap・PWA は `routes/`、ファイル（icon・録画・出典の切り抜き）は `public/`（Workers static assets）
- データは apps/api の内部の RPC（entrypoint `Web`）を Service Binding で呼んで読む（`server/fudoki-api.ts`）。公開の REST・MCP は使わず、ブラウザは api.fudoki.dev を呼ばない。操作の入出力の型（`server/api-types.ts`）は、公開の OpenAPI の写し（`server/openapi.json`）から `bun run --cwd apps/web api-types` で写しごと書き出す（引数なしは公開中の文書、API を同じ PR で変えるときは `../api/openapi.json` を渡す）。写しが古いと `pipeline/verify/boundaries.ts` が落ちる
- web が持つデータの binding は、web 自身の D1 `fudoki-web`（binding `DB`。会話の保存と、外部サービスから引く参照データ）だけ
- 会話: 自治体の頁の入力 → Turnstile → `/s/:id`。`server/` が Workers AI に、apps/api の内部の RPC を包んだ tool（`server/assistant-tools.ts`）と web の tool（人口・財政の指標・許可したドメインの頁を読む `fetch_page`）を渡す。MCP は使わない。事業評価の資料の頁の文字（`get_evaluation_sheet_text`）は AI にだけ渡し、画面と保存には出さない（`server/evaluation-sheet-text.ts`）。構成・上限・手で設定するもの・集計の SQL は `web/README.md`
- 自治体の OG 画像は `/jurisdictions/<code>/og.png` を Worker が頁と同じデータから描く（`server/og-render.ts`）
- 自治体の頁の loader は最初の画面に要る分だけを await し、評価シート・お金のかかる事業・流れの図の節は Void の `defer` で同じ応答の後ろに流し、画面は使う部分だけを Suspense と `use()` で待つ（defer の値の script に hash を付けられないので、CSP は inline の script を許す）。頁の中の操作で後から要るもの（事業の行の事業の ID など）だけ、ブラウザが `/api/jurisdictions/<code>/<year>/*` から読む
- brand・map の資産生成（`build:brand`・`fetch:boundaries`）はこの package の script
- `web/server/availability.test.ts` が配るファイルと PWA の繋ぎを確かめる
- DESIGN.md・自治体の頁の作り・都市像の集め方は `.agents/skills/web-app/`

## api（`@fudoki/api`）

- Cloudflare Workers + D1。集約ごとの dir（`src/jurisdiction/`・`src/expenditure/` など）に層を切る: ドメインの型とロジック（`domain.ts`）・D1 の SQL と表の行の型（`repository.ts`）・操作の入出力と処理（`usecase.ts`、MCP の tool・REST・内部の RPC が呼ぶ）。REST の route は `src/rest.ts` が tool の定義から作り、path は tool の名前と `packages/fiscal/names.ts` の階層から決まるので手で書かない。依存は下向きだけで、集約の間は domain だけを import する。共通の部品は `src/shared/` の同じ名前の層（`domain.ts`・`repository/`・`usecase.ts`・`http.ts`）。境界は `bun run --cwd apps/api lint`（oxlint の `lint/layers.js`）が見る
- `src/app.ts` が middleware・MCP（`/mcp`）・`/openapi.json` を持つ。公開の形は `apps/api/openapi.json` に置き、`src/contract.test.ts` が生成した文書と一致を見る。形を変えたら `bun run --cwd apps/api openapi openapi.json` で書き直し、差を PR で見せる。REST は `/v1/jurisdictions*` だけで、資源はどれも自治体の下の AIP-122 の name（形は `packages/fiscal/names.ts`、get は `GET /v1/{name}`、list は `GET /v1/{parent}/{collection}`、自治体をまたぐ検索は `-`）を持つ（議会は会議録を印字のまま配る。会議録は別の D1 `ASSEMBLY_DB` に置き、表は `migrations-assembly/` が作り、行は pipeline の script が直接書く）
- web 用の内部の RPC `Web`（`src/web-entrypoint.ts`、操作は `src/web-ops.ts`）は、公開の MCP の tool をそのまま呼ぶ `call` と、その一覧の `tools` だけを持つ。web だけの操作や項目は足さない
- 事業評価の資料の頁の文字は `get_evaluation_sheet_text` で配る（D1 の `source_page_text` を出典の sha256 で引く）。予算書・決算書の頁は配らない。著作権は自治体にあるので、応答に必ず出典を付ける
- api の D1 は公開が既定。出さない表は dbt の yml の `meta.d1.private` に理由を書いて宣言し、読むモジュールを `src/private-tables.test.ts` の試験で限る
- api は R2 の binding を持たない（`pipeline/verify/boundaries.ts`）
- 認証: REST（`/v1/*`）は `Authorization: Bearer` の API キーだけで受け、platform の Worker の RPC の入口（Service Binding `PLATFORM`、entrypoint `ApiKeys`）で確かめる（`src/auth.ts`）。query に付けた資格情報は 400、CORS は付けない。確かめた結果はキーの SHA-256 を鍵に Cache API に5分置く。確かめるのに失敗した IP は 10回/60秒、利用者は 60回/60秒まで（Rate Limiting binding）。MCP（`/mcp`）と web の内部の RPC はキーを求めない
- 無料枠: REST は WorkOS の利用者ごと、MCP の `tools/call` は呼び出し元（IP、IPv6 は /64）ごとに、日本時間の1日で Durable Object（`src/free-tier.ts`）が数え、超えたら理由と相談先を載せて断る（REST は 429、MCP は isError の tool の結果）。呼ぶ前に残りを確かめ、REST の 2xx と isError でない `tools/call` だけを後で足す。日が替わると利用者の回数を D1 の `api_usage_daily`（請求の正本。IP の回数は置かない）に書き、書けたのを確かめてから消す。数えられないときは通す。瞬間的な連打は WAF（ゾーンの Rate limiting rule）が止める
- 呼び出しは GA4（web と同じ property）に Measurement Protocol で送る（`src/api-analytics.ts`）。IP は送らず、呼び出し元（REST は WorkOS の利用者 ID、MCP は IP）は Worker の secret `API_CALLER_KEY` を鍵にした HMAC にする。鍵は Google に渡る `GA_API_SECRET` とは別の値にし、どちらかが無ければ送らない
- 検索の入力の schema は `src/shared/usecase.ts`、SQL の組み立ては `src/shared/repository/search.ts`。列の契約は dbt の yml（`pipeline/dbt` の marts の `_models.yml`・seed・`models/d1/_sources.yml`）だけが持ち、`src/shared/repository/columns.ts` が build のときにそのまま import する（bun は yml を読め、Worker の build は `vite.config.ts` の plugin が読む）。表の定義は持ち主の集約の `repository.ts`、集約をまたぐ読み取り（read model）は持ち主の集約の `query.ts` に置く。D1 の表と索引の形は `migrations/`（予算・決算の D1 `DB`）と `migrations-assembly/`（会議録の D1 `ASSEMBLY_DB`）だけが決め、deploy-api が deploy の前に当てる
- MCP は tool だけを出し、UI（MCP Apps の View）は持たない
- 歳出の根を丸ごと返す get は作らない（1つの根の内訳が最大約9,300行ある）。子が多い get はページにし、Worker の CPU と D1 の行数の上限に収める
- 出典は公式の URL（PDF は頁つき）を案内するだけで、api・web は出典の PDF を中継・配布しない
- デプロイ・運用のハマりどころは `.agents/skills/cloudflare-api-ops/`

## docs（`@fudoki/docs`）

- API・MCP の利用者向け文書。Blume で `content/` の MDX を静的に書き出し、assets だけの Worker で配る（`workers.dev`・preview URL は閉じる）
- API リファレンスは `apps/api/openapi.ts` が書き出す `openapi.json` から生成する。操作の説明は `apps/api/src/<集約>/usecase.ts` を直し、頁には接続方法・データの読み方など schema に無いことだけを書く
- 見た目は `theme.css` で本体（DESIGN.md の色・書体・薄緑のサイドバー）に揃える。icon は `public/icons/` の Phosphor（regular）の SVG を `/icons/<name>.svg` で指し、`theme.css` の mask で文字色に塗る。SVG を frontmatter や import で渡さない
- ロゴは fudoki.dev への戻り口
- privacy・terms・support（`content/(legal)`・`(help)`）は公開している約束。ログの設定（observability・Logpush・tail・analytics）や提供条件を変えるときは、先にこれらを直す。Cloudflare や host の扱いを確かめないまま「一切保存しない」とは書かない。privacy に書いた削除の期限は自動では消えず、手で消す
- 問い合わせ先 support@fudoki.dev は Cloudflare Email Routing で個人の Gmail へ転送している。着信の試験は別のアドレスから送る（同じ Gmail から送ると転送のコピーが見えない）。転送先のアドレスは Git に書かない

## plugin（`plugins/fudoki`）

ChatGPT・Codex・Claude・Cursor に配る、MCP の接続設定と skill の束。利用者向けの導入・更新は docs の connect の頁。

- `plugins/fudoki/plugin.json`・`plugins/fudoki/.claude-plugin/plugin.json`・`.claude-plugin/marketplace.json`・`.cursor-plugin/marketplace.json` は `apps/api/plugin.ts` から `bun run --cwd apps/api plugin` で生成し、手で直さない。説明は MCP の tool から組み立て、説明に無い tool があると生成と test が落ちる。中身を変えて配るときは `plugin.ts` の version を上げる。Claude は main の定期チェックか portal の「Check for new commits」で取り込む
- MCP の tool 定義を変えたら、ChatGPT の app 設定で「ツールを更新」を押す。押さないと旧い tool 定義のまま動く
- 公式ディレクトリの申請元 repo は後から変えられない。repo を移したら申請を出し直す
- Claude の custom connector をつなぎ直すと、提出画面の掲載名と認証の選択が初期値に戻るので、提出前に見直す
- connector の allowed link URIs に自治体（第三者）のドメインを入れない

## samples（`apps/samples`）

風土記のデータを一つの問いに絞って見せる小さなサンプル。サンプルを足すたびに repo を作らず（2026-11-22 yuito）、Worker も分けない（2026-11-23 yuito）。全サンプルで1つの Void アプリ（package `@fudoki/samples`、Worker `fudoki-samples`）にし、配信はドメインを分けず `fudoki.dev/<name>`（2026-11-22 yuito）。

- サンプルの頁は `pages/<name>/` に置き、`pages/<name>/layout.tsx` でそのサンプルの CSS を読む（root の layout は置かないので、layout の無いサンプルは CSS が当たらない）。それ以外のコード（部品・lib・CSS）は `<name>/` に置く。サンプルどうしで共有するのは本体を読む口（`server/fudoki.ts`）と middleware（本体への中継・CSP）だけ
- 自分の入口（custom domain・workers.dev）を持たない。web の `middleware/01.samples.ts` が `/<name>` と `/samples` の下を Service Binding（`void.config.ts` の services の `SAMPLES`）でそのまま渡す。Vite の資産は `build.assetsDir` で `/samples/assets` に置く。サンプルを足したら web の middleware の `PREFIXES` に path を足す
- web に畳まず Worker を分けているのは、web の頁のキャッシュ（Workers Caching。キーに Worker の版を含む）が deploy のたびに空になるため。サンプルの deploy で本体の頁のキャッシュを捨てない（2026-11-23）
- データ（D1・KV・R2）の binding を持たず、本体の Worker（`fudoki`、web）を Service Binding で読むだけにする。手元の `vite dev` は Service Binding の先が無いので公開の fudoki.dev を読む
- web と共有するものは `packages/compare` だけに置く。web と samples は、自分の dir とこの package のほかを import しない（`pipeline/verify/boundaries.ts`）
- 依存は root の `catalog:` を使い、void・cf の版は web に揃える。void 1.10 の静的ファイル（`/samples/assets/*`）は `scripts/static-assets.ts` で Worker を通さないようにする
- main に入ると `deploy-samples.yml` がデプロイする

### spending

風土記のお金の切り口で、「私のお金はどこへ行った？」に絞ったサンプル（`fudoki.dev/spending`）。本体のコピーはお金を主語にせず、この見出しはお金の切り口（spending と1人あたりのレシートの共有画像）だけで使う。まちを選ぶと、最新の決算を住民1人あたりに割ったレシートが出る。月給（額面）を入れると、その人が払う住民税のうちそのまちの分を見積もり（`spending/lib/tax.ts`）、その額を款に割って刷り直す。入れた額は保存・送信せず、URL・シェアにも載せない。

- 頁: まちを選ぶ頁（`/spending`）とレシートの頁（`/spending/<自治体コード>?year=`）。path の頭は `spending/lib/fudoki.ts` の `BASE`。レシートの演出（数え上げ・紙送り・押し出された紙の three.js）は `spending/receipt/`
- 画面は同じ origin の本体の `/api/jurisdictions*`・`/jurisdictions/<code>/emblem.svg`・`receipt.png` を呼ぶ。loader は Service Binding で本体から読み（`spending/server/snapshot.ts`）、手元の `vite dev` では middleware がこれらを公開の fudoki.dev へ中継する。web がこれらの path や応答の形を変えるときは spending も直す
- 色・字の token は `spending/styles/app.css` に web の `tokens.css` から写している

### compare

まち比べ（`fudoki.dev/compare`）。東京都のまちを、1人あたりの借金・貯金や固定費の割合などの問いごとにタイル地図で塗る。一覧（`/compare`）は問いごとの小さな地図のカード、問いの頁（`/compare/<問い>?town=`）は大きな地図と選んだまちの札。web のナビからは外し、web の頁として持っていたものを 2026-11-25 にサンプルへ移した（yuito「まち比べを sample に移して sidenav から消そう」）。URL は変えず、web の sitemap にはそのまま載せる

- 問い（並び・言葉・slug）と地図のデータの形は `packages/compare` を web と共有する（web の sitemap も問いを載せる）
- 値は web が組んで `/data/compare-map.json` で返し（`apps/web/server/compare-map.ts`。決算状況調・人口とも web の D1）、loader が Service Binding で読む（`compare/server/map.ts`）。web は `/api` の下でなく CDN に1時間置ける path にしている。手元の `vite dev` は公開の fudoki.dev を読むので、web の側を変えたときは deploy の後でないと手元に出ない
- まちの札のボタンは本体のまちの頁（`https://fudoki.dev/tokyo/nakano`）へ繋ぐ
- 色・字の token（地図の濃淡 `--shade-*` を含む）は `compare/styles/app.css` に web の `tokens.css` から写している

## 配信

- web は `https://fudoki.dev/`（`web/void.config.ts`）。samples は `https://fudoki.dev/<name>`（web が渡す）。公開 web の絶対 URL（`canonical`・`og:image`）はこのドメインを指す
- main に入ると GitHub Actions がデプロイする（`deploy-web.yml`・`deploy-api.yml`・`deploy-docs.yml`、パスで対象を分ける）。手元の `deploy:*` は手動で出し直すときだけ使う。web の D1 の migration は deploy-web・deploy-preview-web が deploy の前に当てる。api の D1 の migration は deploy-api が deploy の前に当てる
- web を変える PR は `deploy-preview-web.yml` が Worker Previews で `pr-<番号>.fudoki.dev` に出す（binding・var は `void.config.ts` の `preview` の分岐。PR を閉じたら消す。fork の PR は出さない）。preview は Cloudflare Access の「fudoki previews」（宣言は `web/access/previews.json`）の背後に置き（宛先は Worker 単位の `preview_worker`）、noindex は付けない。agent は `bun run --cwd apps/web preview:access <PR番号> curl|cookie` で service token を使って開く
- build・deploy は公開 app のコードだけを扱い、dbt・出典の全量生成は実行しない
- 公開 app は `pipeline/` を import しない（`pipeline/verify/boundaries.ts`）
- deploy の token の権限は `.agents/skills/cloudflare-api-ops/references/cf-deploy.md`
