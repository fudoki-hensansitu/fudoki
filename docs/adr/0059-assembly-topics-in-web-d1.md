# ADR 0059: 議会の論点は web の D1 に置き、会議録は api の公開の口で配る

状態: 採用（2026-12-03）。[ADR 0056](0056-assembly-topics-direct-to-d1.md) を置き換える。[ADR 0054](0054-assembly-minutes-direct-to-d1.md)（会議録を手元から api の D1 に書く）は変えない。3の本会議の役職を写すことは [ADR 0060](0060-assembly-speaker-rules.md) が置き換えた（区側の役職と名前は会議録の取り込みが持つ）。

## Context

[ADR 0058](0058-d1-contract-in-dbt-yml.md) で、api の D1（fudoki-api）を「全国同じ形で誰でも使える記録」の層にし、アプリの都合の表は web の D1 に移すと決めた。議会の論点（`assembly_topic`・`assembly_topic_chunk`）は、会議録を手元の埋め込みと束ねで論点に分けた風土記の判断で、出典に無い。画面（議会の頁と AI との会話）のためのもので、全国同じ形にもなっていない（収録は9自治体、自治体ごとに束ね直す）。

一方、会議録（`assembly_meeting`・`assembly_speech`・`assembly_member`）は議会が公開した記録で、api の D1 にあるのに口が無かった。論点の詳細は会議録の発言を api の D1 の中で JOIN して読んでいた。

yuito 12-03「論点はd1へ移して会議録は配布したら良い」「議会論点周りはpipelineから移せそうなの？web側に」。

## Decision

1. 会議録は api の公開の REST・MCP で配る（`/v1/assembly-meetings`・`/v1/assembly-meetings/{id}`・`/v1/assembly-members`、tool は `list_assembly_meetings`・`get_assembly_meeting`・`list_assembly_members`）
2. 論点の表は web の D1 に置く。表は `apps/web/migrations/0004_assembly_topics.sql` で作る。本番の論点は本番の D1（fudoki-web）にだけ書き、preview の D1（fudoki-web-preview）には中央区の試しの論点3つ（`apps/web/seeds/preview.sql`）を deploy-preview-web が毎回入れ直す。api の論点の REST・MCP・RPC はやめる。api の D1 の元の表は移し替えの後に消す（`apps/api/migrations/0007_drop_assembly_topics.sql`）
3. web は api の D1 と JOIN できないので、論点の区間の行に開催日・議員の名前・直後の区側の発言の番号を写す。委員会の区側の印字を分ける本会議の役職は、自治体ごとの行（`assembly_topic_minutes`）に写す。数字（割合・議員の数）は web の D1 だけで出し、流れの発言の本文だけを会議録の口（`get_assembly_meeting`）から読む
4. 論点を作る script（`topics.py`）と論点の名付け・傾向は `apps/web/scripts/assembly-topics/` と `apps/web/server/assembly/` に移す。会議録は api の D1 から読むだけで、書くのは web の D1 だけ。手元で人が流すこと、名前・要約・傾向を手元の AI が書いて Git に置くこと、区間のベクトルを手元のキャッシュにだけ置くことは ADR 0056 と変えない
5. AI との会話の論点の tool（`list_assembly_topics`・`get_assembly_topic`・`get_assembly_trend`）は web の tool にする（[ADR 0053](0053-assistant-tools-without-mcp.md) の web の tool と同じ置き方）
6. 移し替えは一度だけ `topics.py --move` で、api の D1 の区間をそのまま web の D1 に写した（振り直さない。12-03 に9自治体の論点 719・区間 19,714 を写し、数が合った）。写し終えたので `--move` は消した

## Alternatives

- **論点を api の D1 に残し、出さない表として宣言する**: 変更は小さい。ただ、api の D1 に画面の都合の表が残り、ADR 0058 の「api は記録の層」がまた崩れる。論点の口（REST・MCP）も、全国同じ形でないものを配り続けることになる
- **web から api の D1 を読む（service binding で会議録を JOIN する口を足す）**: 区間に値を写さずに済む。ただ、論点のための口を api に足すことになり、分けた意味が薄れる
- **区間に値を写さず、数字のたびに会議録の口を呼ぶ**: 写す手間は無い。ただ、一覧の割合と議員の数は全区間（数万行）の集計なので、口を呼んで集めると遅く、api の上限にもかかる

## Consequences

- 本番は、merge の前に web の本番の D1 に migration 0004 を当て、9自治体の `--move` を流す。merge の後の deploy-api と deploy-web の間は、古い web が消えた api の論点の操作を呼ぶ時間がある（ISR の写しが返る頁は影響を受けない）。写し終えた後に api の D1 の元の表を消したので、web の D1 の論点を作り直すときは `--assign` で振り直す（移した区間と全く同じにはならないことがある）
- 会議録を足した後の `--assign` は web の本番にだけ書く。preview の頁はダミーの論点で形を確かめるだけで、本番の論点の中身は確かめられない。ダミーは区間の位置で本番の会議録を指すので、会議録を取り直して発言の番号がずれたら `seeds/preview.sql` を作り直す
- 手元の論点のベクトルのキャッシュは `pipeline/.cache/assembly/` から `apps/web/.cache/assembly-topics/` に移る（移さなければ埋め込み直す）
- 区間に写した値は、会議録を取り直したとき（`ingest.py --refetch`）に古くなりうる。`--assign` を流し直すと差分で直る
