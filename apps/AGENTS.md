# apps

公開面。api（api.fudoki.dev）と docs（docs.fudoki.dev）の2つの Cloudflare Workers。fiscal と samples は [apps の repo](https://github.com/fudoki-hensansitu/apps) にある。運用のハマりどころは `.agents/skills/cloudflare-api-ops/`。

## api（`@fudoki/api`）

- 集約ごとの dir に domain・repository・usecase の層を切り、依存は下向きだけ。集約の間は domain だけを import する（lint が見る）
- api の PR は、home repo の `verify-fudoki-api` skill で確かめる
- REST の route は tool の定義から作るので手で書かない。公開の形を変えたら `bun run --cwd apps/api openapi openapi.json` で書き直し、差を PR で見せる
- fiscal は別の repo から出る。内部の RPC の操作や項目は、api に足す → fiscal を直して出す → api から消す、の順に変える。fiscal だけの操作は足さない
- 列の契約は dbt の yml だけが持つ。D1 の表と索引の形は `migrations/` と `migrations-assembly/` だけが決め、deploy の前に当たる
- api の D1 は公開が既定。出さない表は dbt の yml の `meta.d1.private` に理由を書く
- 著作権は自治体にある。事業評価の頁の文字には必ず出典を付け、予算書・決算書の頁は配らない。出典の PDF は中継せず、公式の URL を案内する
- 歳出の根を丸ごと返す get は作らない（内訳が最大約9,300行ある）。MCP は tool だけを出し、UI は持たない
- 認証は `Authorization: Bearer` だけで受け、CORS は付けない。REST は API キー、MCP は WorkOS の token。内部の RPC は求めない
- キーと token の確認・値段・残高・使用量は platform が持つ。検索の前に `PLATFORM` の `Usage` へ料金の種類を添えて毎回聞き、WorkOS の organization の残高から引く。失敗したら、受け取った `call` を1度だけそのまま返して取り消す。聞けなければ 503
- MCP は入口で token を確かめるだけにし、tool の中で引いて取り消す。応答は tool が終わる前に返り始めるので、`next()` の後では成否が分からない
- 呼び出し方の制限は全 IP 同じ値の WAF だけ。`FreeTierCounter` は使っておらず、後で消す
- GA4 に IP も組織 ID も送らない。呼び出し元は、組織 ID の `API_CALLER_KEY` による HMAC にし、Google に渡る `GA_API_SECRET` とは別の値にする

## docs（`@fudoki/docs`）

- API リファレンスは `openapi.json` から生成する。操作の説明は api の `usecase.ts` を直し、頁には schema に無いことだけを書く
- 見た目は apps の repo の DESIGN.md に揃える
- privacy・terms・support は公開している約束。ログの設定や提供条件を変えるときは、先にこれらを直す。確かめないまま「一切保存しない」と書かない。privacy に書いた削除の期限は自動では消えないので、手で消す
- support@fudoki.dev は個人の Gmail へ転送している。転送先を Git に書かない。着信の試験は別のアドレスから送る

## plugin（`plugins/fudoki`）

- plugin と marketplace の JSON は `bun run --cwd apps/api plugin` で生成し、手で直さない。中身を変えて配るときは `plugin.ts` の version を上げる
- OpenAI に出す ZIP は `bun run --cwd apps/api plugin:zip` で commit 済みの中身から作る。ログインの設定（`extensions`）は ZIP の `mcp.json` だけに足す。repo の `mcp.json` に書くと Codex CLI の plugin から MCP が消える
- MCP の tool 定義を変えたら、ChatGPT の app 設定で「ツールを更新」を押す。押さないと旧い定義のまま動く
- 公式ディレクトリの申請元 repo は後から変えられない。repo を移したら申請を出し直す
- Claude の custom connector をつなぎ直すと、掲載名と認証の選択が初期値に戻る。提出前に見直す
- connector の allowed link URIs に自治体のドメインを入れない

## 配信

main に入ると GitHub Actions がデプロイする。build・deploy は dbt や出典の生成を実行せず、公開 app は `pipeline/` を import しない。
