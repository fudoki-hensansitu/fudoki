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

変換（`ingestion:convert`・`fiscal.run convert`・`fiscal.tables convert`・`build_table`）と dbt の build（`publish`）は、CI だけで回す。1表・1自治体に絞っても、`--dry-run` でも、手元では回さない。宣言を書いたら PR に push し、`ingestion-store-check` の結果を読んで直す。

| 確かめること | どこで |
| --- | --- |
| 出典の印字（`pdftotext`・頁の画像）、管理情報と選定（`ingestion:check`・`check.ts`）、単体 test | 手元 |
| 変換と保存の関門、影響のある自治体の dbt の検査、公開中の中身との差 | PR の `ingestion-store-check.yml` |
| R2 への保存・marts の build・本番 D1 への同期 | merge 後の `sync-d1.yml`（変換した表は PR の check も R2 に置く。fork の PR と、検査のコードを変えた PR は artifact に置く） |

- 共通の変換コードや、Poppler・MuPDF・Python の package の版を変えると、PR の check が効く表を全部変換する。
- fork の PR の check は、メンテナが `ingestion-check` のラベルを付けたときだけ動く。対象は管理 JSON と読み方の宣言だけを変えるもの。

## CI の結果を読む

| 知りたいこと | 読む所 |
| --- | --- |
| 変換できたか、できない理由 | `tables / convert` の log と注釈。この run で変換した管理 JSON ごとに「変換した」か理由が出る。変換済みの表は出ず、全部が変換済みなら job は skip になる。失敗があっても job は緑のまま |
| 変換できなかった管理 JSON の一覧、dbt の検査 | `check` の log の `missing` と `PASS=… ERROR=…` |
| 金額と名前の変化 | PR のコメント「公開中の数字との差」。merge の前に読む |
| 変換した表の中身 | home repo の `verify-web` skill の `references/ci-tables.md` の手順で取り出し、出典の印字と比べる |

- 変換できない管理 JSON が1つでもあると、`check` が落ち、差のコメントは更新されない（残っているのは前の push のもの）。その自治体は dbt の検査からも外れる。変換を全部通してから、コメントの末尾の「対象の commit」を見て読む。
- 差の相手は最後に成功した同期の写しなので、同期の済んでいない他の PR の自治体も並ぶ。

## CI に代わりが無いもの

次は手元の変換で埋めず、PR に状況を書いて依頼者に伝える。

- 「Jev answers missing」で変換が落ちた表。CI は保存済みの答え（`*.digit-recheck.jsonl`）を読むだけで、聞き直さない。エラーの文は手元の `ingestion:convert` を勧めるが、従わない。
- 厳しくした網羅・印字の合計の検査を、変換済みの表に当て直すこと。CI は新しく変換する表にしか当てない。階層の合計と一般会計の桁は、変換しない `ingestion:verify --remote` を全表に当てて自分で確かめる。

## 重い実行

手元に残る重い実行は OCR で、ロック（`ingestion/lib/heavy_lock.py`）が同時に走る数を絞る。断られたら、走っている実行の完了を待ってからやり直す。ロックファイルを消したり作り直したりしない。
