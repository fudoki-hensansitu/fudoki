# 風土記

**自治体のデータを AI に繋ぐ。** 風土記は、自治体ごとにばらばらのデータを、AI が読める形にするプロダクト。予算・決算・事業評価・議会を事業の単位まで記録し、全国同じ形で、出典まで辿れるように配る。

- 風土記の紹介文は、[トップページ](https://fudoki.dev/)の見出しと説明の2文をそのまま使う
- **見せる**のは「まちの家計簿」（自治体ごとのページ。[apps の repo](https://github.com/fudoki-hensansitu/apps) の fiscal）、**配る**のは REST・MCP・オープンデータ（apps/api）。配る顧客の中心は AI エージェントで、無料枠つきの従量課金にする
- 本体のコピーはお金を主語にしない。「私のお金はどこへ行った？」は samples の spending と1人あたりのレシートだけで使う
- 選挙はアプリで見せず、API で配る。全候補を届出順・同じ項目で持つ。選挙公報は出典つきで web と API だけで配り、印刷やメールで配らない
- 出典に書かれたことと風土記の判断を区別する。理由が資料に無ければ、わからないと書く

## Glossary

置き換えは複合語の単位で行い、法令用語・固有名詞（「全国地方公共団体コード」など）は変えない。

- **風土記**: 記録と、配る側を含めた全体の名前。コードと URL の `fudoki` は変えない。_Avoid_: 利用者向けの「fudoki」「fudoki Platform」
- **出典（origin）**: 自治体が公開した資料そのもの。_Avoid_: 原典、ソース、元データ、生データ
- **取り込み（raw）**: 出典を値も単位もそのまま表にしたもの。_Avoid_: パース
- **配布物（package）**: _Avoid_: 成果物、出力
- **会議録（minutes）**: _Avoid_: 議事録
- **自治体マスタ**: _Avoid_: 団体マスタ
- **金額の段階（phase）**: 予算案・当初予算・補正後の予算（増減額ではなく予算現額。流用・充用前の額は別の段階）・決算の区分。資料の種類とは別
- **金額の注記**: 流用・充用・不用額などの文言と金額。段階を付けず、合計に足さない
- **科目と内訳**: 科目は款・項・目、内訳はその下の事業・節など。足し合わせない。分け方（breakdown）の違う内訳も、同じ支出の別の切り口なので足さない
- **節（setsu）**: 歳出では経済的な性質、歳入では収入の種類・根拠の区分
- **所管課（department）**: 課が名前と別の欄や行に印字されていれば `department_text` に入れ、名前に足さない
- **議員（member）**: フルネームが1人に決まった人だけ。区長・部長などの答弁者は含めない

## 開発

```bash
mise install && bun install && uv sync
bun run typecheck:all
bun run lint
bun run test
bun run dev:api
```

- コードにコメント・docstring を書かない。理由は PR 本文と commit message に書く
- unit テストは、金額の正しさ・API の安全性・公開の契約のように、間違えると困るものだけに書く
- 依存は exact ピン留めで、公開から7日未満の版は使わない。セキュリティ修正は直ちに入れ、例外を外せる日時を PR 本文に書いて、7日経ったら外す
- secret は `fnox exec -P fudoki --if-missing error -- <command>` で渡し、値を画面や log に出さない。値は home repo の `fnox.toml` の profile `fudoki` にあり、この repo の `fnox.toml` には置かない。CI・deploy・本番の secret はどちらにも入れない。手順は home repo の `secrets` skill。`TYPESAFE_API_KEY` を使うと yuito の課金になる
- 公開 API の ID は中身（自治体コード・会議日・セル全文など）から導出し、連番にしない。連番は衝突したときだけ足す
- 配信の表に、別の行や表から求まる値を写さない。例外は一覧が返す根の総額だけ

## 書く場所

各 dir の決まりは `pipeline/`・`apps/`・`packages/` の AGENTS.md、作業の方針は `.agents/skills/`、repo をまたぐ理解は home repo の wiki。設計書・調査は置かず、個人のメモは `.agent/` に置く。
