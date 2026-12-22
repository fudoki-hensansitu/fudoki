<img src=".github/cover.jpg" alt="風土記 — 諸国の使いが巻物の報告を役人に差し出す墨絵" width="640">

[![verify-apps](https://github.com/fudoki-hensansitu/fudoki/actions/workflows/verify-apps.yml/badge.svg)](https://github.com/fudoki-hensansitu/fudoki/actions/workflows/verify-apps.yml) [![verify-pipeline](https://github.com/fudoki-hensansitu/fudoki/actions/workflows/verify-pipeline.yml/badge.svg)](https://github.com/fudoki-hensansitu/fudoki/actions/workflows/verify-pipeline.yml)
[![License: MIT (code)](https://img.shields.io/badge/license-MIT%20(code)-blue)](#license)

[ドキュメント](https://docs.fudoki.dev/) · [MCP で使う](https://docs.fudoki.dev/mcp) · [REST で使う](https://docs.fudoki.dev/rest) · [データの読み方](https://docs.fudoki.dev/data)

**まちの営みを記録する。**

自治体が何を決め、何に取り組んでいるかの資料（予算・決算・事業評価・議会の会議録）は公開されているのに、PDF か自治体ごとに形の違う CSV なので読みにくく、「この市はこの事業にいくら使っているか」「議会で何が話されているか」を機械で引けず、市や年をまたいで比べることも事実上できない。
風土記は、その記録を事業の単位まで**わかりやすく見せ**、**全国同じ形で、誰でも使えるオープンデータ**にする。見せるのは自治体ごとのページ、配るのは AI からそのまま問い合わせられる REST・MCP。

## QuickStart

MCP に対応した AI クライアントに `https://api.fudoki.dev/mcp` を登録する。認証は要らない。Claude Code なら次のとおり。

```bash
claude mcp add --transport http fudoki https://api.fudoki.dev/mcp
```

ChatGPT と Codex（ChatGPT デスクトップアプリ）なら、[plugin ディレクトリの風土記](https://chatgpt.com/plugins/plugin_asdk_app_6ad87dc03a608191a13bba05310ea5d9)を「＋」で入れるだけでよい。

登録したら、会話で頼む。

> 武蔵野市の 2025 年度の決算で、金額の大きい目を 5 件出して、出典の URL も添えて

目の名前・金額と出典の URL が返れば使えている。Cursor・Codex CLI などの登録方法と REST での使い方は[ドキュメント](https://docs.fudoki.dev/)にある。

## Features

- **事業の単位まで 🔍**: 款・項・目と、その下の事業・節・備考の内訳まで金額を引ける。
- **自治体・年度をまたいで比べる 🗾**: どの自治体・年度も、会計の種類・科目の段・内訳の分け方をそろえた同じ形で引ける。
- **出典に戻れる 📄**: すべての行が出典の資料名・公開 URL・SHA-256 を指し、PDF なら金額が印字された頁と位置まで辿れる。
- **出典の値と風土記の判断を分ける 🧭**: 款・項・目の金額は出典の値のまま。年度をまたいだ事業のつながりなど出典にない対応は、列の説明で判断と分かるようにしている。

## 開発

前提: [mise](https://mise.jdx.dev/)。出典と取り込み表の全量を復元するには、非公開 R2 の読取権限も要る。

```bash
mise install
bun install --frozen-lockfile
uv sync --frozen

bun run typecheck:all
bun run lint
bun run test
```

いずれも終了コード 0 で終われば環境は整っている。パイプラインの工程と実行手順は [pipeline skill](.agents/skills/pipeline/SKILL.md)、用語は [AGENTS.md](AGENTS.md)、各 dir の構造は [pipeline](pipeline/AGENTS.md)・[apps](apps/AGENTS.md)・[packages](packages/AGENTS.md) の AGENTS.md にある。自治体を足すときは [pipeline/source_selection/](pipeline/source_selection/) から始める。

## License

ライセンスは1つでは表せないので、層ごとに分けている。

| 層 | 誰のものか | ライセンス |
|---|---|---|
| コード（`pipeline/` `packages/` `apps/`） | 風土記 | [MIT](LICENSE) |
| 風土記の判断（COFOG 分類列・科目や事業名の対応） | 風土記 | 配布物の descriptor で列ごとに宣言する（CC BY 4.0 の予定） |
| 出典・取り込み表・配布明細の出典由来の列 | **各自治体** | 各出典の利用条件 |
