<img src=".github/cover.jpg" alt="風土記 — 諸国の使いが巻物の報告を役人に差し出す墨絵" width="640">

[![verify-apps](https://github.com/fudoki-hensansitu/fudoki/actions/workflows/verify-apps.yml/badge.svg)](https://github.com/fudoki-hensansitu/fudoki/actions/workflows/verify-apps.yml) [![verify-pipeline](https://github.com/fudoki-hensansitu/fudoki/actions/workflows/verify-pipeline.yml/badge.svg)](https://github.com/fudoki-hensansitu/fudoki/actions/workflows/verify-pipeline.yml)
[![License: MIT (code)](https://img.shields.io/badge/license-MIT%20(code)-blue)](#license)

[ホームページ](https://fudoki.dev/) · [ドキュメント](https://docs.fudoki.dev/) · [MCP で使う](https://docs.fudoki.dev/mcp) · [REST で使う](https://docs.fudoki.dev/rest) · [データの読み方](https://docs.fudoki.dev/data)

**自治体のデータを AI に繋ぐ。**

風土記は、自治体ごとに形の違うデータを集めて整理し、AI から参照しやすい形で配るプロダクトです。予算・決算・事業評価・議会を、出典つきで検索できます。

自治体の資料は PDF や CSV で公開されていて、機械で引くのも、市や年をまたいで比べるのも難しいままです。風土記は、それを事業の単位まで**全国同じ形**の記録に整え、MCP と REST で配ります。同じ記録で作った web アプリが[まちの家計簿](https://fudoki.dev/fiscal)です。

## QuickStart

MCP に対応した AI に `https://api.fudoki.dev/mcp` を登録します。初めてつなぐと Google のログインが開きます。Claude Code なら次のとおり登録し、`/mcp` からログインします。

```bash
claude mcp add --transport http fudoki https://api.fudoki.dev/mcp
```

ChatGPT とそのデスクトップアプリの Codex は [plugin ディレクトリの風土記](https://chatgpt.com/plugins/plugin_asdk_app_6ad87dc03a608191a13bba05310ea5d9)から入れます。ほかは[ドキュメント](https://docs.fudoki.dev/)にあります。

登録したら、会話で頼みます。

> 武蔵野市の 2025 年度の決算で、金額の大きい目を 5 件出して、出典の URL も添えて

## Features

- **事業の単位まで 🔍**: 款・項・目と、その下の事業・節・備考の内訳まで金額を引けます。
- **自治体・年度をまたいで比べる 🗾**: 会計・科目・内訳の分け方をそろえています。
- **出典に戻れる 📄**: すべての行から出典の資料を、PDF なら金額が印字された頁まで辿れます。
- **出典の値と判断を分ける 🧭**: 年度をまたいだ事業のつながりなど、出典に無い対応は風土記の判断だと示しています。

## 開発

前提は [mise](https://mise.jdx.dev/) です。出典と取り込み表の全量を復元するには、非公開 R2 の読取権限も要ります。

```bash
mise install
bun install --frozen-lockfile
uv sync --frozen

bun run typecheck:all
bun run lint
bun run test
```

用語と決まりは [AGENTS.md](AGENTS.md)、パイプラインの工程は [pipeline skill](.agents/skills/pipeline/SKILL.md) にあります。

## License

| 層 | 誰のものか | ライセンス |
|---|---|---|
| コード（`pipeline/` `packages/` `apps/`） | 風土記 | [MIT](LICENSE) |
| 風土記の判断（COFOG 分類列・科目や事業名の対応） | 風土記 | 配布物の descriptor で列ごとに宣言する（CC BY 4.0 の予定） |
| 出典・取り込み表・配布明細の出典由来の列 | **各自治体** | 各出典の利用条件 |
