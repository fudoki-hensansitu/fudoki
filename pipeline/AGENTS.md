# pipeline

出典から提供用データを作る層。作業の進め方は `.agents/skills/pipeline/`、自治体固有の実測・出典の癖は `ingestion/fiscal/jurisdictions/<自治体コード>/README.md` にある。

## 構造

| dir | 持つもの |
|---|---|
| `source_selection/` | 出典の選定（自治体ごとの JSON、`schema.ts`）と、検査 `check.ts`・保存 `archive.ts` |
| `ingestion/fiscal/` | 予算書・決算書の取り込み。管理 JSON（`jurisdictions/<自治体>/<年度>/<資料区分>/<方向>.json`、型は `manifest.schema.json`、対象間の制約は `manifest.py`）、書式別の変換器（`layouts/`）、自治体ごとの宣言（`jurisdictions/<自治体>/layouts/`） |
| `ingestion/generic/` | 自治体の書式を書かない汎用の変換器。固定した読み方は管理 JSON の `options.workflow`、選べる実装は `patterns/` |
| `ingestion/lib/` | 共通処理。木の検査・網羅の検査・OCR の入口（`scan_ocr.py`、[説明](ingestion/lib/scan_ocr.md)）・PDF の表の組み立て（`pdf_table.py`、[説明](ingestion/lib/pdf_table.md)） |
| `ingestion/project/` | 事業評価の評価シートの取り込みと、事業・評価シートのつなぎの規則。様式ごとの読み方は `layouts/`、工程ごとのパターンは `sheet/` |
| `ingestion/minutes/` | 議会の会議録の取り込み（`ingest.py`、読み方は会議録のシステムごとの module、どの読み方で読むかと話し手のルールは議会ごとの宣言 `jurisdictions/<自治体コード>.json`）。議会のサイトから手元で取り、発言に切って会議録の D1（fudoki-assembly、予算・決算の fudoki-api とは別）の `assembly_*` に差分で書く（D1 を読み書きするのは `serving/minutes_d1.py`）。区側の役職と名前は議会ごとに宣言した印字のルール（宣言の `speakers`、分け方は `speakers.py`）で分け、当たらない印字があれば止まる |
| `shared/` | 取り込みと dbt を横断する辞書。取り込みは直接読み、dbt は seed として読む |
| `dbt/` | 入力準備（`scripts/`）、staging・intermediate・marts、seeds、検査（`tests/`） |
| `serving/` | marts を D1 へ写す同期（`sync_d1.py`）、会議録を D1 に書く部品（`minutes_d1.py`）、表の契約を dbt の yml から読む部品（`contract.py`）、配信の入口（`publish.py`）、Queria への配布 |
| `source_text/` | アシスタントが読む出典の頁の文字の組み方 |
| `verify/` | repo の決まりの検査（`bun run lint`） |

script はこの package の `package.json` が持つ。使い方は各 script の `--help`。

## 決まり

### 全体

- 自治体ごとの差は出典の選定の宣言と書式設定に置き、取得・変換の処理は自治体をまたいで使う。年度・会計だけでコードを複製しない
- schema・宣言は最小の形から始める。フィールドは原則 nullable にし、必須化・union 型・汎用の枠は実例が出てから足す
- commit した生成物には生成手段を残す。置き場は生成物と consumer の近く
- 観測は commit しない（`ingestion/fiscal/observations/`）。主張に使うときは実測日を添える
- ネットワークを叩く script は sandbox を外して回し、CI では回さない。例外は main に入った選定の出典の保存（`archive-origins.yml`）
- Python は 3.13 に固定する
- `.agent/` へ runtime・依存物・出典群・全量の warehouse を検証ごとに複製しない

### 保存

| 内容 | 保存先 | Git |
|---|---|---|
| 出典 CSV・PDF | 非公開 R2 の `fiscal/source-selection/` | 選定と保存の参照だけ |
| 取り込みの表（Parquet） | 非公開 R2 の `fiscal/ingestion/<対象>/<方向>/`、受領書は `fiscal/ingestion/receipts.json` | 管理 JSON の宣言だけ |
| scan PDF の OCR の観測 | 非公開 R2 の `fiscal/ingestion/<対象>/<方向>/ocr/<id>.json.gz` | 依頼と SHA（`ocr_inputs`）だけ |
| Jev の聞き直しの答え | 管理 JSON の隣の `<方向>.digit-recheck.jsonl` | 管理する |
| 出典の頁ごとの文字 | D1 の `source_page_text`（marts から写す） | 管理しない |
| 分類・名称のマスタ・判断の seed | dbt の seeds | 管理する |
| 復元した入力・キャッシュ | `pipeline/.cache/` | 管理しない |
| DuckDB・dbt manifest・検査結果 | `pipeline/.build/` | 管理しない |

- 管理 JSON は宣言と入力だけを持ち、表の受領書（key・sha・行数・指紋）は R2 の受領書の一覧に置く。スレッドの `ingestion:convert` は検査が通ることを確かめ、表を手元の cache に置くだけで、Git に受領書を書かない。R2 には merge 後の CI の `ingestion:store` だけが、宣言の変わった変換（と同じ管理 JSON の指紋の古い変換）を main のコードで変換し、関門を通った表を置く（中身が前と同じなら指紋だけ、宣言は同じで中身が違えば置いて `drifted` と報告）。指紋だけが古い管理 JSON は refresh-check に任せる。PR の check は同じ変換を回し、その受領書を一覧に重ねて dbt を build する。store で落ちた資料があっても D1 の同期は流し、保存されたことの無い表は build から外す（保存済みの表は前の受領書で読む）
- OCR は変換器の外で一度だけ取り、観測を固定する。エンジンは PaddleOCR を ONNX Runtime で動かす。誤読は宣言で直し、観測は書き換えない
- 独立した provenance ファイルは作らない

### 取り込み

- PDF はノードの表と金額の表、CSV は原文の行と1対1の表にする
- 保存の関門: 木の検査（`ingestion/lib/tree_checks.py`）、text PDF の印字された数字の網羅（`coverage_checks.py`。Jev の聞き直しは止める方向だけ）、単位の確かめ、決算の款の軸と支出済額
- 合否だけを決める検査のコードは `*_checks.py` に置き、指紋から外す。検査を厳しくしたら保存済みの全表に `ingestion:verify --remote` を当てる。候補の対象範囲が要る検査（網羅・印字の合計）は `ingestion:convert` の候補に `ingestion:verify --candidate <dir>` を当てる
- 指紋（`input_fingerprint`）は「変わったかもしれない」という合図で、古くても止めない。作り直しと比較、中身が同じ表の指紋の書き換え（受領書の一覧）は定期の `refresh-check.yml` が行い、PR の check と手元では refresh を回さない（PR の branch での refresh-check の手動実行は比べるだけ）。違う表が意図どおりなら main で `accept` を付けて手動実行する
- build が読むもの（受領書の一覧の表・事業評価の読んだ結果と頁の文字）は、main の sync job が R2 の束（`fiscal/ingestion/bundles/`、`ingestion:bundle save`）にも置く。CI の build はこの束を `ingestion:bundle restore` で読み（Actions の cache には持たない）、足りないものだけ build が1個ずつ取る
- PDF の読み方は書式ごとの固定した workflow（`ingestion/generic/workflow.py`・`patterns/catalog.json`）。他の書式にも効く処理は共通コードに入れ、1つの書式のための判定は opt-in の quirk にする。結び付きの強い読み方は `readings/`、独立に選べる部品は `components/`
- 金額の注記は段階を付けず、木の合計に足さない
- 統計の決算・普通会計の表は取り込まない。補正予算は当面取り込まない
- 事業評価の評価シートは、出典の選定（`evaluation_selections`）で保存した PDF を入力準備が読む。評価の結果の資料と予算案のプレス発表は取り込まない。取り込むのは事務事業の粒度だけで、施策評価は取り込まない（2026-11-15 yuito）
- 評価シートから読むのは事実の記録（事業名・金額・指標・区分・方向性・担当課）だけ。目的・取組・課題・評価の理由などの文章は読まず、列にも配布にも載せない。確かめた10自治体（2026-11-06）はどれもサイト全体を CC BY で開いておらず、荒川は引用も、青梅は営利目的も禁じている。文章を配るなら自治体ごとの許諾が要る

### dbt

- 取り込みの表の一覧は build のたびに管理 JSON から作る（`dbt/scripts/fiscal_inputs.py`）。手で表を足さない
- PDF のノードの表・金額の表は全自治体共通の staging で読み、CSV は書式ごとの staging で読む
- 段の名前は共通の規則で付け、見出しから金額の段階への対応は共通の辞書に置く。会計の種類は語の辞書で付ける
- 内訳の欄の分け方は seed `fiscal_detail_breakdown` に宣言する。見出しが「節」の欄は既定で節
- marts は集約ごとの dir に置く（`marts/expenditure`・`evaluation`・`project`・`jurisdiction`・`source`・`queria`）
- 事業と評価シートのつなぎは風土記の判断で、build のたびに規則で計算し（`int_evaluation__sheet_projects`）、人の上書きだけを seed（`evaluation_sheet_link`）に置く。事業は内訳の分け方が「事業」の行を、全自治体で build のたびに機械的な規則でつなぐ（`int_project__line_ids`）。自治体を選ぶ入口は持たない。分野（COFOG）は表に写さず、紐付けた目・内訳から引く。事業は当初予算書の内訳から作り、評価シートからは作らない。シートの年度に事業の内訳が無ければ、そのシートはつながず、前後の年度の事業にも付けない（事業の始めた年度より前に評価がある形になるため）
- 自治体マスタは `packages/jurisdictions/jurisdictions.json`。人口は pipeline で扱わない

### 配信

- marts の表を同名・同列のまま D1 に写す。表名は集約の名前で始める
- 同期は変わった行だけを書く。D1 に書くのは `serving/sync_d1.py` だけで、同時に2つ流さない。例外は会議録の `serving/minutes_d1.py` で、`ingestion/minutes/ingest.py` から手元で流し、会議録の D1 の `assembly_*` の表だけを書く。D1 の表と索引の形は、予算・決算は `apps/api/migrations`、会議録は `apps/api/migrations-assembly` が決め、同期は表を作らない・作り直さない。marts の列を変えるときは migration も足す。同期の写しの印を置く `sync_state` は `sync_d1.py` が自分で作る
- main への merge で `sync-d1.yml` が変わった範囲を build し、本番 D1 へ写す（入口は `publish`）。取り込みの PR では R2 にも本番にも手で書かない
- Queria の公開データセットには、Queria 用の marts（`marts/queria/`）を同名・同列のまま写す。Queria の規約に合わせた形はこの marts で作り、写す側では変えない。手順は `.agents/skills/pipeline/references/queria.md`
