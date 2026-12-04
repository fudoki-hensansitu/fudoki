# ADR 0062: 出典の PDF の中継をやめる

状態: 採用（2026-12-04）。[ADR 0061](0061-drop-mcp-apps-view.md) の決定4（中継を公開の REST として残す）と、[ADR 0044](0044-separate-web-and-public-api.md) の決定8（中継を認証の例外にする）を置き換える。中継の要件と設計（origin-pdf-viewer の prd・dd）は消した。git の履歴に残る。

## Context

公開の REST は `GET /v1/expenditures/origins/{origin_id}/pdf` で、出典の宣言にある自治体の公開 PDF を取得して返していた。取得した PDF は Durable Object（`OriginPdfRelay`）に24時間保持し、MCP Apps の View が sandbox の iframe から資格情報なしで読めるよう、認証なし・CORS `*` で開けていた。ADR 0061 で View をやめたあとは、風土記の中で中継を呼ぶものが無くなった。web は出典の公式の URL（PDF は `#page=` つき）へ直接リンクし、MCP と REST の結果も出典の URL と頁を返す。自治体の WAF が Worker からの取得を 403 で断る出典もあり（2026-10-14 に中央区で実測）、中継できない出典がもともとあった。

yuito 12-04、中継を残すと伝えた報告に「これはもういらないのでは？」。

## Decision

1. 中継の route・Durable Object・その e2e（`apps/api/tests/`・`e2e.config.ts`・`test:e2e`）と、e2e だけが使っていた依存（`e2e`・`@e2e-dev/web`・`miniflare`・`playwright`）を消す。Durable Object の namespace は `state: 'deleted'` で退役させる
2. 出典は、公式の URL（PDF は頁つき）を案内するだけにする。風土記は出典の PDF を取得・保持・配布しない
3. 公開の REST の認証（[public-api-auth の dd](../prd/public-api-auth/dd.md)）に、認証の例外は残らない

## Alternatives

- **認証つきで残す**: 外部の利用者が CORS を気にせず PDF を読める。ただ、風土記の中に使う所が無く、Durable Object と取得の上限・WAF の拒否を持ち続ける理由が無い
- **REST の認証を入れるときまで残す**: ADR 0061 の決定4。呼ぶ所が無いまま、認証の例外と CORS `*` の口を開けておくことになる

## Consequences

- `/v1/expenditures/origins/{origin_id}/pdf` は 404 になり、OpenAPI から `get_origin_pdf` が消える。外部の利用者が呼んでいれば壊れる（利用の有無は確かめていない）
- 公開 API が外部のサイトへ取りに行く処理が無くなり、プライバシーの方針から中継の記述を外す
- 同じ種類の「出典を取りに行く」機能を足すときは、自治体の WAF が `CF-Worker` ヘッダを理由に断る場合があることを先に確かめる
