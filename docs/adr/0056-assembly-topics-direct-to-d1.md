# ADR 0056: 議会の論点も手元の script から D1 に直接書く

状態: 提案（2026-11-30、[議会の論点の設計](../prd/assembly-topics/dd.md) のレビュー待ち）。[ADR 0054](0054-assembly-minutes-direct-to-d1.md) の例外を `pipeline/assembly/topics.py` に広げる。

1. 会議録を論点に束ねた結果（`assembly_topic_run`・`assembly_topic`・`assembly_topic_meeting`・`assembly_topic_chunk`・`assembly_topic_excerpt`。傾向の文は `assembly_topic_run` の列）は、`pipeline/assembly/topics.py` が手元で計算し、D1 に直接書く。R2・dbt・marts・`sync_d1.py` を通さない。
2. 表は script が `create table if not exists` で作る。論点は増やすだけで書き直さないので、版は持たない。
3. 会議の追加（`--assign`）は増えた会議と取り直した会議（`content_hash` が変わった会議）だけを書く。
4. 手元で人が流し、CI・Actions では回さない。`ingest.py` と同時に流さない。
5. 区間のベクトルは手元のキャッシュ（`pipeline/.cache/assembly/`）にだけ置く。D1 に置くのは論点の中心だけ。
6. 論点の名前・要約と傾向の文は API を呼ばず、流している手元の AI が書き、その JSON を `pipeline/assembly/topics/` に commit してから D1 に書く。

## Considered Options

- **dbt・marts に乗せる**: 埋め込みの model と HDBSCAN を CI の build で毎回回すことになり、重い（model の取得と数十分の計算）。会議録の表自体が ADR 0054 で `sync_d1.py` の外にあるので、marts から参照するにも D1 から読み戻す道が要る。
- **手元から直接書く（この ADR）**: 足すのは script 1本。`sync_d1.py` は自分の表しか触らないので消されない。代わりに、束ねは手元のキャッシュと D1 からしか作り直せない（AI の文は Git から戻せる）。

## Consequences

- `pipeline/AGENTS.md` の「D1 に書くのは `sync_d1.py` だけ」の例外に `topics.py` を足す（実装の PR で）。
- 最初の束ね（`--init`）は本番 D1 に約8万行を書くので、流す前に費用を確かめる。その後は増えた会議と足した論点の分だけ。
