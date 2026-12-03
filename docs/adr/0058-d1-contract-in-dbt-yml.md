# ADR 0058: api の D1 は公開を既定にし、表の契約と出さない表を dbt の yml に宣言する

状態: 採用（2026-12-03）。[page-words の dd](../prd/page-words/dd.md) の「api の公開と内部の区別」（D1・marts・`columns.json` に公開・内部の区別を持たせない）を置き換える。[ADR 0057](0057-d1-schema-in-migrations.md) の3・4・6のうち `columns.json` を契約の置き場とした部分を置き換える（表と索引の形を migration で決めることは変えない）。[ADR 0047](0047-serving-tables-hold-no-derivable-columns.md) の4と [ADR 0055](0055-api-layers-per-aggregate.md) の `columns.json` も yml と読み替える。

## Context

api の D1（fudoki-api）の列の契約（名前・型・主キー・説明・値の集合）は、`pipeline/serving/columns.py` が dbt の `_models.yml` から作る生成物 `apps/api/src/columns.json` が持っていた。生成物は commit し、作り忘れを CI で見ていた。公開か内部かは api のインターフェース（route・tool・RPC）だけが持ち、D1 には区別を持たせなかった。

2026-12-03 に、api とアプリ（web）のデータを分けると決めた。api の D1 は「全国同じ形で誰でも使える記録」の層にし、アプリの都合の表（議会の論点など）は web の D1 に移す。そのうえで、次のことがわかった。

- 区別を持たないと、api の D1 にある表が公開してよいものかどうかを、読むコードを探さないと言えない。出典の文章（`source_page_text`）のように許諾の無い表は、一括の配布を作るときに混ぜてしまう
- D1 には dbt を通らずに書く表（会議録・論点・運用の `control`・`sync_state`）があり、`columns.json` に載っていなかった。どんな表が D1 にあるかを一か所で言えない
- 列の契約が yml と `columns.json` の2か所にあり、生成と鮮度の検査が要る

yuito 12-03「api側のd1は全部公開するよ」「デフォルトopenでblacklist的に出さないやつを宣言する方が適していますね」「dbtに寄せましょう」「中間生成物はややこしいのでできるだけ消すべき」。

## Decision

1. api の D1 は公開が既定。出さない表は dbt の yml の `config.meta.d1.private` に理由を書いて宣言する。今は `source_page_text`（出典の文章で、転載の許諾が無い）・`control`・`sync_state`（運用の表）の3表
2. D1 の表はすべて dbt の yml に載せる。同期が marts・seed から写す表は model・seed の `config.meta.d1.primary_key` で、dbt を通らず D1 に直接書く表は `pipeline/dbt/models/d1/_sources.yml` の source で宣言する。列の型は `data_type`（varchar・bigint・double・boolean）、null の可否は `not_null`、値の集合は `accepted_values` で持つ
3. `columns.json`・`columns.py` と鮮度の検査は消す。pipeline は `pipeline/serving/contract.py` が、api は `apps/api/src/shared/repository/columns.ts` が、同じ yml をそのまま読む。api は bun（試験）が yml を import し、Worker の build は `vite.config.ts` の plugin が `yaml` の package で読む。二つの読み方が同じ中身になることは `apps/api/src/contract.test.ts` が確かめる
4. 公開の app が pipeline を import しない決まり（`pipeline/verify/boundaries.ts`）の例外は `pipeline/dbt/**/*.yml` だけにする
5. 漏れは試験で止める。`pipeline/serving/contract_test.py` が migration を素の SQLite に当て、D1 の表がすべて yml に宣言されていること、列の並び・型・主キーが yml と同じことを確かめる。api の `src/source-pages.test.ts` は、出さない表ごとに読んでよいモジュールを決め、宣言した表と一致することを確かめる
6. 同期は書く前に warehouse の marts の列（名前と型）を yml と照合し、違えば止める。dbt の model contract（`contract: enforced`）は使わない

## Alternatives

- **migration の SQLite のコメントに公開・非公開を書く**: D1 の定義の横に置ける。ただ、D1 の表の列の説明・値の集合は dbt の yml にあり、置き場が二つになる。dbt を通らない表もあるので、yml に寄せる方が一か所で済む
- **ORM（drizzle など）のモデルに宣言する**: 型も一緒に持てる。ただ、api は ORM を使っておらず、marts の説明の正は dbt にある
- **`columns.json` を残して `private` を足す**: 変更は小さい。生成物と鮮度の検査が残る
- **dbt の model contract を enforced にする**: warehouse を build したときに型を止められる。ただ、手元・試験では warehouse を作らない（R2 を読む）ので、同期の前の照合で同じことを確かめる

## Consequences

- 表を足すときは、yml に宣言して公開するか出さないかを選ぶ。どちらも書かないと contract_test.py が落ちる
- 列の説明を yml で直すと、api の OpenAPI・MCP の説明も変わる。deploy-api と verify-apps は yml の変更でも走る
- api の bundle は yml の全文（約87KB）を持つ。`columns.json`（約57KB）より大きいが、Worker（約4MB）の中では小さい
- 出さない表を一括の配布（自治体別 CSV・Fiscal Data Package）から外すときは `contract.private()` を使う
