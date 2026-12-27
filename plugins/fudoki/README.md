# 風土記(fudoki)

自治体ごとにばらばらのデータを、AI が読める形に。予算・決算・事業評価・議会を、出典つきで調べられます。このpluginは、歳出を事業の単位で検索し、比較の条件と出典を確かめる手順も持ちます。たとえば「中野区の2025年度決算一般会計の目を金額の大きい順に3件見せて」と頼めます。接続先は既存の `https://api.fudoki.dev/mcp` で、ローカルMCPプログラムは不要です。初めてつなぐとログインの画面が開きます。

## QuickStart

Codex・Claude Code・Cursorへの導入・更新は [導入ガイド](https://docs.fudoki.dev/codex)を参照してください。ChatGPTとChatGPT desktopのCodexでは[plugin ディレクトリ](https://chatgpt.com/plugins/plugin_asdk_app_6ad87dc03a608191a13bba05310ea5d9)からインストールできます。Claude Codeのセッション内では `/plugin install fudoki --marketplace fudoki-hensansitu/fudoki` を実行できます（v2.1.275以降）。導入ガイドの `claude plugin marketplace add` と `claude plugin install` はshellで行う同じ導入の二段階手順です。

共通skillは `skills/compare-expenditure/SKILL.md`。Claude Codeでは `/fudoki:compare-expenditure`、Codex・Cursorでは導入後のskill一覧から呼び出せます。収録範囲・列説明を確認してから検索・比較します。事業評価の評価シートと事業を引く手順は `skills/compare-expenditure/references/evaluation.md`。UI非対応hostでは構造化結果と出典リンクを使います。

API・MCP・UIはURLの先で更新されます。skillや接続設定はpluginの更新が必要です。`serverInfo.version` はpluginの自動更新通知ではありません。詳細は導入ガイドにあります。

[利用者向け文書](https://docs.fudoki.dev) · [コード](https://github.com/fudoki-hensansitu/fudoki)

不具合・データ訂正は [GitHub Issues](https://github.com/fudoki-hensansitu/fudoki/issues)、非公開の相談は [support@fudoki.dev](mailto:support@fudoki.dev) で受け付けます。

For reviewers: This plugin searches Japanese municipal expenditure through a remote, read-only MCP endpoint that requires signing in with a Google account or an email address and password. It bundles one comparison skill (with a reference for project evaluation sheets), checks coverage and accounting scope, and links amounts to original documents. Evaluation sheets are returned as structured rows with the source document and page. It does not provide individual transactions or write operations.

## License

pluginのコードと付属文書は [MIT](LICENSE)。取得する財政データ・自治体の出典には適用しません。
