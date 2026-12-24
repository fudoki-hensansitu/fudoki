<img src=".github/cover.jpg" alt="風土記 — 諸国の使いが巻物の報告を役人に差し出す墨絵" width="640">

[![verify-apps](https://github.com/fudoki-hensansitu/fudoki/actions/workflows/verify-apps.yml/badge.svg)](https://github.com/fudoki-hensansitu/fudoki/actions/workflows/verify-apps.yml) [![verify-pipeline](https://github.com/fudoki-hensansitu/fudoki/actions/workflows/verify-pipeline.yml/badge.svg)](https://github.com/fudoki-hensansitu/fudoki/actions/workflows/verify-pipeline.yml)
[![License: MIT (code)](https://img.shields.io/badge/license-MIT%20(code)-blue)](#license)

[ドキュメント](https://docs.fudoki.dev/) · [MCP で使う](https://docs.fudoki.dev/mcp) · [REST で使う](https://docs.fudoki.dev/rest) · [データの読み方](https://docs.fudoki.dev/data)

**まちの営みを記録する。**

自治体の予算・決算・事業評価・議会の会議録は公開されているが、PDF か、自治体ごとに形の違う CSV なので、機械で引くことも、市や年をまたいで比べることも難しい。
風土記は、その記録を事業の単位まで**全国同じ形**にそろえ、誰でも使えるオープンデータにする。AI からそのまま問い合わせられる REST・MCP で配り、自治体ごとのページで見せる。

## QuickStart

MCP に対応した AI クライアントに `https://api.fudoki.dev/mcp` を登録する。認証は要らない。Claude Code なら次のとおり。

```bash
claude mcp add --transport http fudoki https://api.fudoki.dev/mcp
```

ChatGPT と Codex（ChatGPT デスクトップアプリ）は [plugin ディレクトリの風土記](https://chatgpt.com/plugins/plugin_asdk_app_6ad87dc03a608191a13bba05310ea5d9)から入れる。Codex CLI・Cursor など他のクライアントは[ドキュメント](https://docs.fudoki.dev/)にある。

登録したら、会話で頼む。

> 武蔵野市の 2025 年度の決算で、金額の大きい目を 5 件出して、出典の URL も添えて

## Features

- **事業の単位まで 🔍**: 款・項・目と、その下の事業・節・備考の内訳まで金額を引ける。
- **自治体・年度をまたいで比べる 🗾**: 会計の種類・科目の段・内訳の分け方をそろえてある。
- **出典に戻れる 📄**: すべての行から出典の資料を、PDF なら金額が印字された頁まで辿れる。
- **出典の値と判断を分ける 🧭**: 年度をまたいだ事業のつながりなど、出典に無い対応は風土記の判断だと分かるようにしている。

## 開発

前提は [mise](https://mise.jdx.dev/)。出典と取り込み表の全量を復元するには、非公開 R2 の読取権限も要る。

```bash
mise install
bun install --frozen-lockfile
uv sync --frozen

bun run typecheck:all
bun run lint
bun run test
```

用語と決まりは [AGENTS.md](AGENTS.md)、パイプラインの工程は [pipeline skill](.agents/skills/pipeline/SKILL.md) にある。

## License

| 層 | 誰のものか | ライセンス |
|---|---|---|
| コード（`pipeline/` `packages/` `apps/`） | 風土記 | [MIT](LICENSE) |
| 風土記の判断（COFOG 分類列・科目や事業名の対応） | 風土記 | 配布物の descriptor で列ごとに宣言する（CC BY 4.0 の予定） |
| 出典・取り込み表・配布明細の出典由来の列 | **各自治体** | 各出典の利用条件 |
