# pipeline

出典から提供用データを作る層。進め方は `.agents/skills/pipeline/`、自治体ごとの癖と判断は選定と管理 JSON の `reason` にある。

## 全体

- 自治体ごとの差は宣言に置き、取得・変換のコードは自治体・年度・会計で複製しない
- schema・宣言は最小の形から始め、必須化や汎用の枠は実例が出てから足す
- 生成物には生成手段を残す。観測と provenance ファイルは commit しない
- 取り込みの表の変換と dbt の build は CI だけで回す。手元では自治体を絞っても `--dry-run` でも回さず、PR の `ingestion-store-check` で確かめる
- ネットワークを叩く script は CI で回さない（例外は、選定した出典を R2 に置く `source_selection/archive.ts`）

## 保存

- Git は宣言・入力の参照・判断の seed、非公開 R2 は出典・取り込みの表・OCR の観測。`.cache/`・`.build/` は作り直せる
- R2 の物は中身の sha256 を名前にし、同じ中身を2つ置かない。出典は `origins/`、OCR の観測は `ocr/`、作り直せる表と評価の読み取りは `derived/`
- 取り込みの表は、宣言・出典・コード・tool の版から決まる key の索引で引く（`ingestion/fiscal/tables.py`）。置くのは CI だけ
- 合否だけを決める検査は `*_checks.py` に置き、key から外す。厳しくしたら変換済みの全表に `ingestion:verify --remote` を当てる
- OCR は変換の外で一度だけ取って固定する。OCR の頁がある文字の PDF は `generic_mixed` で読む。前後の字で決まる誤読は `ingestion/lib/ocr_lookalikes.py` の規則、ほかは宣言で直し、怪しい字が残った表は保存しない

## 取り込み

- PDF はノードの表と金額の表、CSV は原文の行と1対1の表。木・数字の網羅・単位・決算の款の検査を通らない表は保存しない
- 他の書式にも効く処理は共通コード、1つの書式だけの判定は opt-in の quirk に置く
- 共通の変換コードを変えた PR は、公開中の数字との差が PR のコメントに出る。merge の前に読む
- 普通会計の表・補正予算・施策評価は取り込まない
- 評価シートは事業名・金額・指標・区分・方向性・担当課だけを読む。文章は自治体の許諾が要るので、列にも配布にも載せない

## dbt

- 取り込みの表の一覧は管理 JSON から作り、手で足さない
- 内訳の分け方は seed `fiscal_detail_breakdown` に宣言する
- 事業は当初予算書の内訳から作り、評価シートからは作らない。つなぎは build のたびに規則で計算し、人の上書きだけを seed `evaluation_sheet_link` に置く
- シートの年度に事業の内訳が無ければ、前後の年度の事業にも付けない
- COFOG は表に写さず、目・内訳から引く

## 配信

- main への merge で `sync-d1.yml` が変わった範囲を build し、marts を同名・同列で本番 D1 に写す。取り込みの PR では R2 にも本番にも手で書かない
- D1 に書くのは `serving/sync_d1.py` だけ（会議録は `serving/minutes_d1.py`）。同時に2つ流さない
- 表が揃わない自治体は前の行のまま残り、同期は失敗で終わる
- D1 の形は `apps/api/migrations`・`migrations-assembly` が決める。marts の列を変えたら migration も足す
- Queria 用の形は `marts/queria/` で作り、写す側では変えない
