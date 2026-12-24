# apps

公開面。api（api.fudoki.dev）と docs（docs.fudoki.dev）の2つの Cloudflare Workers。web（fudoki.dev）と samples は [apps の repo](https://github.com/fudoki-hensansitu/apps) にあり、web は api の内部の RPC を Service Binding で呼ぶ。

## api（`@fudoki/api`）

- Cloudflare Workers + D1。集約ごとの dir（`src/jurisdiction/`・`src/expenditure/` など）に層を切る: ドメインの型とロジック（`domain.ts`）・D1 の SQL と表の行の型（`repository.ts`）・操作の入出力と処理（`usecase.ts`、MCP の tool・REST・内部の RPC が呼ぶ）。REST の route は `src/rest.ts` が tool の定義から作り、path は tool の名前と `packages/fiscal/names.ts` の階層から決まるので手で書かない。依存は下向きだけで、集約の間は domain だけを import する。共通の部品は `src/shared/` の同じ名前の層（`domain.ts`・`repository/`・`usecase.ts`・`http.ts`）。境界は `bun run --cwd apps/api lint`（oxlint の `lint/layers.js`）が見る
- `src/app.ts` が middleware・MCP（`/mcp`）・`/openapi.json` を持つ。公開の形は `apps/api/openapi.json` に置き、`src/contract.test.ts` が生成した文書と一致を見る。形を変えたら `bun run --cwd apps/api openapi openapi.json` で書き直し、差を PR で見せる。REST は `/v1/jurisdictions*` だけで、資源はどれも自治体の下の AIP-122 の name（形は `packages/fiscal/names.ts`、get は `GET /v1/{name}`、list は `GET /v1/{parent}/{collection}`、自治体をまたぐ検索は `-`）を持つ（議会は会議録を印字のまま配る。会議録は別の D1 `ASSEMBLY_DB` に置き、表は `migrations-assembly/` が作り、行は pipeline の script が直接書く）
- web 用の内部の RPC `Web`（`src/web-entrypoint.ts`、操作は `src/web-ops.ts`）は、公開の MCP の tool をそのまま呼ぶ `call` と、その一覧の `tools` だけを持つ。web だけの操作や項目は足さない。web は別の repo から出るので、操作や項目を変える・消すときは、api に足す → web を直して出す → api から消す、の順にする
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
- 見た目は `theme.css` で本体（apps の repo の DESIGN.md の色・書体・薄緑のサイドバー）に揃える。icon は `public/icons/` の Phosphor（regular）の SVG を `/icons/<name>.svg` で指し、`theme.css` の mask で文字色に塗る。SVG を frontmatter や import で渡さない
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

## 配信

- main に入ると GitHub Actions がデプロイする（`deploy-api.yml`・`deploy-docs.yml`、パスで対象を分ける）。手元の `deploy:*` は手動で出し直すときだけ使う。api の D1 の migration は deploy-api が deploy の前に当てる
- build・deploy は公開 app のコードだけを扱い、dbt・出典の全量生成は実行しない
- 公開 app は `pipeline/` を import しない（`pipeline/verify/boundaries.ts`）
- deploy の token の権限は `.agents/skills/cloudflare-api-ops/references/cf-deploy.md`
