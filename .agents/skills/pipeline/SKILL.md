---
name: pipeline
description: 風土記の出典選定（source_selection）、歳出・歳入のCSV・text PDF・scan PDFの取り込みと形式別検査、保存・採用、staging定義・dbt構築、議会の会議録の取り込みを行うときに参照する。CSVの全セル保持検査と、PDFの階層別合計検査・修正の手順を扱う。
user-invocable: false
---

# pipeline

全体の流れを確認するときは [形式別のフロー](references/workflow.md) を読み、作業する工程の reference へ進む。CSVは変換時の全セル保持検査で取り込みを完了する。PDFはノードの表・金額の表にし、全段の木の検査（保存前に必須）→不一致の修正→再検査で確かめる。

## Routing table

取り込みの責務は、出典から表を構築・検査し、Parquetと管理情報を保存するところまで。保存済みParquetの読み込み・入力準備・後段の構築はdbt側の責務として [references/dbt.md](references/dbt.md) に分ける。

| やること | 読む reference |
| --- | --- |
| 全体の流れ・手元と CI の分担・CI の結果の読み方を確認する | [references/workflow.md](references/workflow.md) |
| 自治体を調査から PR まで取り込む・取り込み済みの自治体に歳入を足す（取る範囲と進め方の方針） | [references/new-jurisdiction.md](references/new-jurisdiction.md) |
| A. source_selection — 出典の情報を埋め、1資料を選定・保存する。選べなければ理由を残す | [references/source-selection.md](references/source-selection.md) |
| B. ingestion：保存済みCSV・text PDF・scan PDFから取り込みParquetを作り、形式別に検査する | [references/ingestion.md](references/ingestion.md) |
| C. dbt：保存済みの取り込み表からstagingを定義し、構築する | [references/dbt.md](references/dbt.md) |
| `get_evaluation_sheet_text` が返す出典の頁の文字を作る・抜き出し方を変える（書く前に最初の数頁を目で確かめる） | [references/source-text.md](references/source-text.md) |
| Queria の公開データセットへ配布する | [references/queria.md](references/queria.md) |
| 議会の会議録を取り込む・議会を足す | [references/assembly.md](references/assembly.md) |

## 関連 skill

- 全体設計・データ層の境界は repo root の `AGENTS.md`、実行コマンドは各 `package.json` を参照する。
