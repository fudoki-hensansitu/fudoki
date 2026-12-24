# 出典選定から取り込み・提供用データまで

## 工程

| 工程 | 終点 | reference |
| --- | --- | --- |
| A. 出典の選定 | 1資料を選び、R2 に保存する | [source-selection](source-selection.md) |
| B. 取り込み | 宣言を書き、表が検査を通る（R2 には CI が置く） | [ingestion](ingestion.md) |
| C. dbt | 保存済みの表から marts を作る | [dbt](dbt.md) |
| 本番への反映 | main への merge で自動（`sync-d1.yml`） | `pipeline/AGENTS.md` の配信 |

- `ingestion:check` は管理情報・選定の検査で、財政の値の正しさは認定しない。
- 取り込みの成功と dbt の構築の成功は分けて扱う。dbt は取り込みの検査をやり直さない。
- 収録の件数や「未収録」を言うときは、repo の宣言と本番の API の両方を見る。merge から反映まで遅れることがある。
- 収録漏れは、選定済みの scope と取り込みの管理 JSON の有無を突き合わせて確かめる。

## 手元で確かめることと CI に任せること

| 確かめること | どこで |
| --- | --- |
| 変換した表の保存の関門 | 手元の `ingestion:convert` |
| 取り込んだ自治体の dbt の検査 | 手元の `publish -- --dry-run --jurisdiction <自治体コード>`（手元で変換していない表は R2 の読み取りの token が要る） |
| 影響のある自治体の変換と dbt の検査、公開中の中身との差 | PR の `ingestion-store-check.yml` |
| R2 への保存・marts の build・本番 D1 への同期 | merge 後の `sync-d1.yml` |

- PR のコメントに出る差は、merge の前に金額と名前の変化を読む。
- 共通の変換コードや、Poppler・MuPDF・Python の package の版を変えると、PR の check が効く表を全部変換する。手元で全表の変換を回さない。
- fork の PR の check は、メンテナが `ingestion-check` のラベルを付けたときだけ動く。対象は管理 JSON と読み方の宣言だけを変えるもの。
- 検査（`*_checks.py`）を厳しくしたら、変換済みの全表に `ingestion:verify --remote` を当てる。網羅・印字の合計の検査は、`ingestion:convert` の候補に `ingestion:verify --candidate <dir>` を当てる。

## 重い実行

OCR と多数の表の変換は、ロック（`ingestion/lib/heavy_lock.py`）が同時に走る数を絞る。断られたら、走っている実行の完了を待ってからやり直す。ロックファイルを消したり作り直したりしない。
