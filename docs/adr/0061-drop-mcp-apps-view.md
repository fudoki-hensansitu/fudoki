# ADR 0061: 公開の MCP は tool だけを出し、MCP Apps の View をやめる

状態: 採用（2026-12-04）。決定4（中継を残す）は [ADR 0062](0062-drop-origin-pdf-relay.md)（2026-12-04）で置き換えた。[ADR 0053](0053-assistant-tools-without-mcp.md) の「公開の MCP（`/mcp`）と描画 tool・View は外部の client 向けにそのまま残る」を置き換える。jurisdiction-coverage の dd で入れ、mcp-ui-react-shadcn の dd で React に移した View をやめる（View の設計は消した。git の履歴に残る）。

## Context

公開の MCP は、データの tool に加えて、歳出の検索・取得の結果を MCP Apps（`io.modelcontextprotocol/ui`）の View に表とグラフで描く描画 tool `render_expenditure_view` と、その View の HTML の resource（`ui://fudoki/view-<hash>.html`）を出していた。View は `apps/api/ui/`（React・shadcn/ui・PDF.js）を build のたびに1つの HTML にまとめ、出典 PDF の該当頁も View の中に開いた。web のアシスタントは ADR 0053 で View を使わなくなり、公開の MCP の外部の client だけが使っていた。

yuito 12-04「mcp app って消してくれたっけ」「風土記のMCP App」。

## Decision

1. 公開の MCP は tool だけを出す。描画 tool・View の resource・tool の `_meta.ui`・`resources` の capability をやめる
2. `apps/api/ui/` と、View の試験 host・preview（`tests/host.ts`・`tests/ui-fixture.ts`・`tests/dev-preview.ts`・`tests/view.e2e.ts`、`dev:ui`）、build のたびの View の生成（`bun run view`、`src/gen/`）を消す。View だけが使っていた依存（`@modelcontextprotocol/ext-apps`・React・Tailwind・shadcn・PDF.js など）も外す
3. データの tool の名前・説明・入力・出力と応答（`structuredContent`・text・`_meta`）は変えない。次の質問の候補と自治体名を `_meta` に載せる tool の印は、View で描けるかの `view` から、候補を出すかの `suggests` に名前を変える
4. 出典の PDF の中継（`/v1/expenditures/origins/{id}/pdf`）は公開の REST としてそのまま残す。[ADR 0044](0044-separate-web-and-public-api.md) の決定8が挙げた理由（View の sandbox の iframe から読む）は無くなったが、認証なし・CORS `*` で配るかは、REST の認証を入れるときに決め直す

## Alternatives

- **描画 tool だけを残し、View を軽くする**: React と PDF.js を外せば HTML は小さくなる。ただ、host ごとの表示の差（「ツールを更新」の要否、描画 tool が呼ばれない）を確かめ続ける手間は残る
- **View を残し、更新をやめる**: 手は掛からないが、build・試験・依存の更新にずっと付いて回る

## Consequences

- MCP Apps に対応した host（Claude・ChatGPT など）でも、結果は表やグラフでなく、構造化された結果と text で返る。出典は URL と頁番号で案内する
- tool の一覧から `render_expenditure_view` が消える。登録済みの host が古い tool の定義を持っていると、描画 tool を呼んで失敗することがある（「ツールを更新」で直る）
- api の build・試験・型検査の前に View を作る手順が無くなる
- [ADR 0022](0022-serve-marts-via-worker-d1-rest-and-mcp.md) の「描画 tool だけは text を一文にする」例外は無くなり、どの tool も text に `structuredContent` の写しを返す
