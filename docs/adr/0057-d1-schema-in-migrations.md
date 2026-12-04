# ADR 0057: D1 の表と索引の形は migration で決め、同期は表を作り直さない

状態: 採用（2026-11-30）。列の契約の置き場（`columns.json`）は [ADR 0058](0058-d1-contract-in-dbt-yml.md) が dbt の yml に置き換えた。[ADR 0040](0040-sync-d1-by-row-diff.md) の1・4と `--full`（表を `<表>__new` に作り直して入れ替える）を置き換える。[ADR 0022](0022-serve-marts-via-worker-d1-rest-and-mcp.md) の「表は sync が作り、migration では作らない」も置き換える。

## Context

apps/api の D1 の表（marts の写し）と索引は、`pipeline/serving/sync_d1.py` が `columns.json` から作っていた。同期は D1 の列・索引を `columns.json` と比べ、違う表を `<表>__new` に全件入れて照合し、入れ替えていた。変わる行が表の半分を超えたときと `--full` のときも、同じように作り直していた。

2026-11-30 に事業の一覧の索引を `(jurisdiction_code)` から `(jurisdiction_code, parent_project_id)` に替えたとき（fudoki #1136）、次のことがわかった。

- 索引を1本替えるだけで、同期は project の表を作り直す。書き込みは約416k ×（表＋主キー＋索引2本）≒ 約167万行になる。索引を作るだけなら約42万行で済む
- 自治体を絞った同期（push の回）は、作り直しに全自治体の行が要るので止まる。索引の違いだけで、取り込みの同期が止まる
- 表の形が `columns.json`（pipeline の生成物で、API が読む列の契約）に混ざっている。DB の定義は列の契約とは別のものである

yuito 11-30「columns.jsonにdbの定義は書くべきでないのでは？」「そもそも作り直すという作業を消しても良いと思う」。

## Decision

1. D1 の表と索引の形は `apps/api/migrations` だけで決める。`0004_marts_tables.sql` に、2026-11-30 の本番 D1 と同じ形（22表の列・型・主キー・索引を照合済み）を `if not exists` で写した。表・列・索引を変えるときは migration を足す
2. 同期は行の差分だけを書く。表を作らない・消さない・作り直さない。`<表>__new` への投入と入れ替え、`--full`、「変わる行が半分を超えたら作り直す」は消す
3. 同期は、始める前に D1 の列（名前・型・主キー）を `columns.json` と比べ、違えば何も書かずに止める（migration を当てていない合図）。索引は比べない
4. `columns.json` は列の契約（名前・型・主キー・説明・値の集合）だけを持ち、`indexes` を外す。`pipeline/serving/columns.py` の `INDEXES` と DDL の生成も消す
5. api の migration は deploy-api が deploy の前に当てる（web の deploy-web と同じ）。当たっているものは `d1_migrations` の記録で飛ばす
6. 手元と試験の D1 は migration から作る。pipeline の試験（`columns_test.py`）は、migration を素の SQLite に当てた表の列が `columns.json` と同じことを確かめる

## Alternatives

- **作り直しを残し、索引だけ migration に移す**: 列が変わったときは今までどおり自動で入れ替わる。ただ、表の形を決める場所が migration と sync の2つになり、どちらが正か揃わない
- **sync が D1 の索引を読んで、作り直した表に付け直す**: `columns.json` から索引を外せる。ただ、作り直しそのものは残り、書き込みも同期の複雑さも減らない

## Consequences

- 列を足す・変えるときは、marts・`columns.json` と一緒に migration（`alter table ... add column` など）を書く。migration を当てる前の同期は止まる。deploy-api が先に当てるが、同期の方が先に走ったときは、その run は赤くなり、次の run が拾う
- 列が変わって全行の値が変わるときは、差分で全行を書く。既存の行の置き換えは削除と挿入の2回分になるので、作り直したときの最大2倍ほど書き込む。事業 ID の振り直しのように表の大半が変わるのは稀なので、同期を簡単にする方を取る
- `columns.json` から `indexes` が消えると、写し（`--snapshot`）の表の定義が変わったとみなされ、次の同期は1回だけ D1 を読んで比べる（書き込みは増えない）
- 同期の写しの印を置く `sync_state` と、会議録の `assembly_*`（[ADR 0054](0054-assembly-minutes-direct-to-d1.md)）は、今までどおり書く script が自分で作る（会議録の表は 2026-12-04 から migration で作る。[ADR 0060](0060-assembly-speaker-rules.md)）
