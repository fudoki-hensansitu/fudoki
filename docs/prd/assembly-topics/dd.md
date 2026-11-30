# 議会の論点 — 設計

担当者: wwwyo / Claude
更新日: `2026-11-30`
状態: Draft（レビュー待ち）

要件は [prd.md](./prd.md)。手元から D1 に書く例外は [ADR 0056](../../adr/0056-assembly-topics-direct-to-d1.md)。

## Summary

会議録の発言を AI が論点に束ね、自治体の頁の「議会」に、論点ごとの「何が話されているか」「何人の議員が取り上げたか」「年度ごとの発言の割合」「議会での流れ（議員の発言と、その直後の区側の発言）」と、頭の「直近の傾向」（関心が集まっていること・落ち着いてきたこと）を出す。

1. 束ねる・名付ける・傾向を書く処理は手元の script `pipeline/assembly/topics.py` で回し、結果を D1 に差分で書く（ADR 0056）。
2. D1 には「束ねの版」「論点」「区間がどの論点か」「会議ごとの処理の印と区間の長さ」「流れの抜き出し」「傾向の文」「議会の定数」を置く。議員の数・割合は表に持たず SQL で求める（ADR 0047 の考え）。
3. api に集約 `assembly` を足し、内部の RPC だけに載せる。web は頁と詳細のパネルを出し、深掘りの質問は会話のアシスタントの tool で答える。

## Goals / Non-Goals

- Goal: 試作で yuito と決めた画面（直近の傾向・分野のチップ・論点の札・詳細のパネル・深掘りの質問・空のまち）を、中央区の本物のデータで出す。
- Goal: 一覧の数字と詳細の流れを同じ1回の束ねから出す（試作では一覧の数と流れの抜き出しが別の束ねで、ずれていた）。
- Goal: 会議録を足しても論点の ID・名前・振り方が変わらない。束ね直しは年に1回までにし、途中の状態を画面に出さない。
- Goal: 本番 D1 の書き込みを、増えた会議の分と年1回の束ね直しの分に抑える。
- Non-Goal: 議員ごとの頁・議員ごとの集計。1人の議員の発言をまとめて並べない（著作権法40条）。流れの話し手は役職と名前を出す（6.）。
- Non-Goal: 問いと答弁の対応。流れの区側は「議員の発言の直後の区側の発言」で、答えとは書かない（ADR 0054 の4）。
- Non-Goal: 公開の REST・MCP。web で形が固まってから足す。
- Non-Goal: 中央区以外。読み方が揃った自治体から足す。
- Non-Goal: 2次元の地図（UMAP の散布図）。試作で「見てもわからない」となった（2026-11-30 yuito）。

## 位置づけ

- 議会は予算を議決し、決算を認定する場で、お金の使い道を決め・確かめる過程そのもの。風土記は「お金の使い道」に絞るので、議会は**お金の使い道を誰が・何を気にして決めているか**として載せる。論点はお金に限らず束ねる（子育て・まちづくりの論点も予算の審議の中で出る）。選挙（候補者・結果）は引き続き載せない。この位置づけは実装の PR で root の AGENTS.md の「扱う範囲」に書き足す。
- 「直近の傾向」は風土記の判断（AI の考察）を書く。root の AGENTS.md の「評価を書くときも、出典に書かれたことと風土記の判断を区別し、根拠を出典まで辿れる形にする。理由が資料に無ければ、わからないと書く」に沿って、項目ごとに根拠の論点（とその流れ・会議録の出典）へ辿れるようにし、会議録に無い推測は「考えられます」と書く（7.）。

## Background

- 会議録は `pipeline/assembly/ingest.py` が本番 D1 の `assembly_meeting`・`assembly_speech`・`assembly_member` に入れている（中央区 R6〜R8 の337会議・18,560発言）。`--refetch` は会議の発言を消して入れ直し、`assembly_meeting.content_hash` が変わる。
- 束ね方は試作（2026-11-20〜27、中央区）で確かめた。実測は [docs/survey/assembly-topics.md](../../survey/assembly-topics.md) に移す（実装の PR で足す）。要点だけ書く: 区間は「。」で切った文を約300字まで足したもの、埋め込みは `cl-nagoya/ruri-v3`、束ねは UMAP 5次元＋HDBSCAN、振り分けは中心との類似度が0.9前後に固まるので1位と2位の差（margin）で決める。
- 画面の決まり（試作）: 会議の回数は出さない。札の下は「発言の割合」（年度ごとの値つきの棒、全論点で同じ物差し）と「取り上げた議員」（定数の席の点）。増減は「+2.0%」で増を緑・減を青。傾向は絵文字つきの箇条書きで、事実の言い直しでなく考察。

## Design

### 1. 言葉と期間

- **年度**: 4月〜翌3月。数字はすべて年度で切る（会議の `held_on` で決める）。3月の予算特別委員会はその年度（翌年度の予算を審議していても）に入る。
- **窓**: 終わった直近3年度＋今年度。今年度の棒は「途中」と添える。
- **増減**: 窓の中の、終わった年度の最初と最後の割合の差（ポイント）。画面は yuito の決めで「+2.0%」と書き、注に「発言に占める割合の差」と書く。今年度は時期が偏る（決算特別委員会は10月）ので増減に使わない。

### 2. pipeline（`pipeline/assembly/topics.py`）

手元で人が流す。`ingest.py` と同時に流さない（同じ表を読む・書く）。名付けと傾向の文は API を呼ばず、流している手元の AI（Claude Code などの agent session）が書く（11-30 yuito）。`topics.py` は材料を書き出して止まり、AI が書いた JSON を検査して D1 に書く。

| 段 | 中身 |
| --- | --- |
| 切る | 議員と区側の発言を区間に切る。「。」で切った文を約300字まで足し、60字未満の残りは捨てる。位置は **`assembly_speech.body` の UTF-16 の位置**（JS の文字列の位置と同じ。Python は `utf-16-le` に直して数える）。注記〔 〕は埋め込むときだけ外し、位置は元の本文で持つ |
| ベクトル | ruri-v3-130m。区間の hash ごとに手元（`pipeline/.cache/assembly/vectors/`）に置き、同じ区間は埋め込み直さない |
| 束ねる（`--recluster`） | 議員の区間だけで UMAP 5次元＋HDBSCAN。区側は答弁の型が似て部署で束になりやすいので束ねに入れない |
| 閾値を決める（`--recluster`） | 束の中心に振ったときの類似度の分布から、**絶対値の閾値**（類似度の下限・margin の下限）を決めて版（`assembly_topic_run`）に書く。試作の値は margin 0.015・類似度は上位60%に当たる値 |
| 振る | 議員・区側の区間を、版の中心と閾値で振る。`--assign` も同じ閾値を使うので、どの環境でも同じ結果になる |
| 名付ける（`--recluster`） | 束ごとに中心に近い区間を10本ほど書き出し、手元の AI が名前・短い名前・要約（2〜3文）・分野を JSON に書く。手続きの束（開会・採決・休憩）は「手続き」と書いて外す |
| 流れ | 論点ごとに、中心に近い区間を持つ会議の上位70%から新しい順に5会議。会議ごとに一番近い議員の区間から1〜2文、その発言の直後の区側の発言（進行は飛ばす。先に議員が話したら無し）から1〜2文の位置を抜く |
| 傾向 | 終わった年度の割合の増減の上位・下位と、その論点の流れの抜き出しを書き出し、手元の AI が「関心が集まっていること」「落ち着いてきたこと」を各4項目まで JSON に書く（7.） |
| 書く | AI の JSON を検査（形・topic_id の過不足・分野が `DOMAIN_FRAMES` にあるか・各4項目まで）してから 3. の表に書く |

- **分野**: web の既存の分野（`packages/fiscal/domains.ts` の `DOMAIN_FRAMES`、事業タブの絞り込みと同じ）から AI が選ぶ。頁のチップは論点のある分野だけ出す。試作の6分野（子育て・教育など）は独自だったのでやめる。
- **AI の文の置き場**: 名付けと傾向の JSON は `pipeline/assembly/topics/<自治体コード>/` に commit する（名前は `<run_id>.json`・`trend-<日付>.json`）。文は書くたびに変わるので版ごとに1回だけ書き、Git に残して D1 をいつでも同じ文で作り直せるようにする。人は PR で文を読んでから D1 に書く。
- **`--refetch` との整合**: `assembly_topic_meeting` に振ったときの `content_hash` を持つ。`--assign` は `assembly_meeting.content_hash` と違う会議の区間・抜き出しを消して振り直す。

### 3. 表（D1、api の database）

`topics.py` が `create table if not exists` で作る（ADR 0054 の2と同じ）。どの表も**版（run_id）を主キーに含め**、画面は有効な版だけを読む。

```sql
-- 束ねの版。束ね直しのたびに1行。有効な版は自治体ごとに1つ
create table assembly_topic_run (
  run_id text primary key,              -- 131024:2026-12-01
  jurisdiction_code text not null,
  active integer not null,              -- 1 が画面に出す版
  min_score real not null,              -- 振るときの類似度の下限
  min_margin real not null,             -- 1位と2位の差の下限
  model text not null                   -- 埋め込みの model（ruri-v3-130m）
);
-- 論点
create table assembly_topic (
  run_id text not null,
  topic_id text not null,               -- t001。束ね直しで引き継いだ論点は同じ id
  name text not null,
  short text not null,
  summary text not null,
  domain text not null,                 -- DOMAIN_FRAMES の id
  centroid text not null,               -- 中心のベクトル（float32 の base64）。新しい区間を振るのに使う
  primary key (run_id, topic_id)
);
-- 会議ごとの処理の印と、割合の分母
create table assembly_topic_meeting (
  run_id text not null,
  meeting_id text not null,
  content_hash text not null,           -- 振ったときの assembly_meeting.content_hash
  member_chars integer not null,        -- 議員の区間の長さの合計（論点なしを含む）。割合の分母
  primary key (run_id, meeting_id)
);
-- 区間がどの論点か。振れなかった区間は行を持たない
create table assembly_topic_chunk (
  run_id text not null,
  meeting_id text not null,
  seq integer not null,
  char_start integer not null,          -- body の UTF-16 の位置
  char_end integer not null,
  topic_id text not null,
  score real not null,
  primary key (run_id, meeting_id, seq, char_start)
);
create index assembly_topic_chunk_topic on assembly_topic_chunk (run_id, topic_id);
-- 流れの抜き出し。議員か区側かは assembly_speech.speaker_kind で分かる
create table assembly_topic_excerpt (
  run_id text not null,
  topic_id text not null,
  meeting_id text not null,
  seq integer not null,
  char_start integer not null,
  char_end integer not null,
  primary key (run_id, topic_id, meeting_id, seq)
);
-- 直近の傾向。版ごとに最新の1行を出す
create table assembly_trend (
  run_id text not null,
  generated_on text not null,
  lead text not null,                   -- 1行のまとめ
  items text not null,                  -- JSON: [{ kind: rising|settling, emoji, topic_id, title, body, inferred }]
  primary key (run_id, generated_on)
);
-- 議会の定数（条例で決まる宣言）
create table assembly_council (
  jurisdiction_code text not null,
  effective_from text not null,         -- 定数が効く日（選挙の日）
  seats integer not null,
  source_url text not null,             -- 定数条例
  primary key (jurisdiction_code, effective_from)
);
```

- 版を主キーに含めるので、束ね直しは新しい版の行を全部書いてから `assembly_topic_run.active` を1文で切り替え、そのあと古い版の行を消す。途中の状態は画面に出ず、傾向も版ごとにあるので消えた論点を指さない。
- `items` の文の中の論点名は AI に書かせず、画面が `topic_id` から差し込む。`inferred` は会議録に無い推測を含む項目の印。
- 定数の宣言の正は `pipeline/assembly/councils.json`（自治体コード・効く日・定数・条例の URL）に置き、`topics.py` が表に写す。自治体マスタ（`packages/jurisdictions`）は名前とコードだけを持つので、定数は置かない。
- 中心は base64 の文字列で持つ（D1 の書き込みの道具が blob を扱えない）。区間のベクトルは手元のキャッシュだけに置き、D1・R2 には置かない（作り直せる。api は R2 を持たない）。

### 4. 画面の数字（SQL）

有効な版の表だけを読み、期間は 1. の窓。

- **年度ごとの発言の割合**: その年度の、その論点の議員の区間の長さの合計 ÷ その年度の `assembly_topic_meeting.member_chars` の合計。議員の区間かは `assembly_speech.speaker_kind = 'member'` で見る。
- **取り上げた議員**: 窓の中で、その論点に振れた議員の区間を1つ以上持つ `member_name` の数（`count(distinct member_name)`、NULL は数えない）。
- **定数**: 窓の最後の日に効いている `assembly_council.seats`。3年の間の入れ替わりで定数を超えたら、札は「32人」と数だけを出し、席の点は出さない（点を定数で止めると読み違える）。
- **議会での流れ**: `assembly_topic_excerpt` を `assembly_meeting`・`assembly_speech` と結び、開催日の新しい順。全文は `body` を返して画面が開閉する。

### 5. api（集約 `assembly`）

`apps/api/src/assembly/` に ADR 0055 の4層を切る。操作は内部の RPC（`web-ops.ts` の `WEB_OPS`）だけに載せ、公開の MCP の `tools.ts` には足さない。`assembly_*` を読むのはこの集約だけで、apps/AGENTS.md の「内部の RPC だけが読む表は、参照するモジュールを試験で限る」に従って試験で限る。

| 操作 | 入力 | 返す |
| --- | --- | --- |
| `list_assembly_topics` | 自治体コード・分野（任意） | 論点（名前・短い名前・要約・分野・議員の数・定数・年度ごとの割合と途中の印） |
| `get_assembly_topic` | 自治体コード・topic_id | 上に加えて流れ（会議・日・会議の場・出典の URL・議員と区側の抜き出しの位置と全文・話し手の役職と名前） |
| `get_assembly_trend` | 自治体コード | 最新の傾向（lead・items と論点の名前） |

- 話し手は `speaker_label` を役職と名前に分けて返す（11-30 yuito）。本会議の「区長（山本泰人君）」は括弧の外が役職、括弧の中から末尾の「君」を外したものが名前。議員は本会議の「六番（白須夏議員）」も委員会の「小栗委員」「かみや副委員長」も役職を「議員」にそろえ（11-30 yuito。委員は委員会での呼び方で、同じ議員）、名前は `member_name`（フルネーム）を出す。`member_name` が NULL のときは印字から「議員」「君」・委員・副委員長などを外した残りを出す。区側の「平川地域振興課長」は、本会議の「役職（姓名君）」に出た役職で末尾が一致するものを役職にし、残りを姓にする。分けられないときは印字のまま1つで返す。
- 深掘りの質問は `ASSISTANT_TOOLS`（`web-ops.ts`）に `get_assembly_topic` を足して会話に渡す。`tools.ts` の MCP の tool は経由しない。
- web は本番の api を Service Binding で呼ぶ（preview も同じ。手元は公開の REST に読み替える）ので、**api の PR を先に merge・deploy し、web の PR はその後**に出す。

### 6. web（頁）

- URL は `/tokyo/chuo/assembly`。`pages/[prefecture]/[name]/assembly.tsx` に置き、年度の `[year]` より先に当たるようにする（`assembly` は年度にならない）。自治体の頁の入口の札「議会」から入り、上の帯は自治体へ戻る。頁の見出しは「議会」。
- 頁の頭に「直近の傾向」、その下に分野のチップと論点の札（議員の数の多い順）。傾向の項目は論点の詳細を開く。
- 議会での流れは議員も区側も左に寄せ、発言の頭にアイコン・役職・名前を出す。
- 札を押すと詳細を開く。PC は右の横のパネル（モードレス、一覧とパネルは別々にスクロール）、スマホは下のドロワー。パネルの下に深掘りの質問の候補と入力。
- loader は傾向と一覧を await し、頁は ISR に置く（会議録の追加は月に数回）。詳細は `routes/api/jurisdictions/[code]/assembly/[topic].ts` から読み、ほかの `/api/jurisdictions/*` と同じく `VIEW_RATE_LIMIT` をかける。
- 会議録の無いまちは、見出しと「このまちの会議録はまだ入っていません」と取り込みを頼む導線だけ（見本は出さない）。受け先はほかの未収録と同じ感想・要望のフォームで、`nav/request-town.tsx` の `RequestTown` を文言を変えて使う（11-30 yuito）。

### 7. 傾向の文の決まり

- 項目ごとに根拠の論点（`topic_id`）を持ち、押すと流れと会議録の出典へ辿れる。
- AI に渡すのは、終わった年度の割合と増減と、その論点の流れの抜き出しだけ。外の出来事（地震・制度の開始など）で増減を説明するときは、抜き出しに書かれていれば会議録の根拠として書き、書かれていなければ `inferred` を立てて「考えられます」と書く。
- 増減の理由が抜き出しから読めない論点は項目にしない（数字だけは下の増えた・減った論点の一覧に出る）。

### 8. 更新の仕方

- **会議録を足したとき**: `ingest.py` の後に `topics.py --assign`。`assembly_topic_meeting` に無い会議と `content_hash` の変わった会議だけを、有効な版の中心と閾値で振り、流れは新しい会議が上位に入った論点だけ入れ替える。
- **傾向**: `--trend` で書き直し、`assembly_trend` に1行足す。月に1回まで。
- **束ね直し**: 年度が替わって窓が動くとき（年1回）か、新しい区間のうち論点なしが半分を超えたときに `--recluster`。新しい版の論点と古い版の論点を、**同じ区間がどれだけ同じ論点に振られたか**（両方の版に振られた区間の重なり、Jaccard 0.5 以上で1対1）で対応させ、対応した論点は topic_id と名前・要約を引き継ぐ。中心どうしの類似度は0.9前後に固まるので使わない。新しい版の行を全部書き、傾向も書いてから `active` を切り替える。

### 9. 費用

- 埋め込みは手元の CPU で無料（ruri-v3-130m で中央区の全区間が数十分）。
- 名付けと傾向は手元の AI が書くので、API の費用も Workers AI も使わない。代わりに人（か agent の session）が流す必要があるが、`topics.py` 自体が手元で流すものなので手間は増えない。
- D1 の書き込み: 束ね直しで中央区は区間が議員と区側を合わせて約3〜4万行。index と古い版の削除も書き込みに数えるので、1回で約10万行。会議の追加は1会議あたり数十〜百行。月5,000万行の無料枠に対しては小さいが、課金中なので本番への束ね直しは yuito の合意を取って流す。

### 10. テスト

- unit（pipeline）: 振る規則（閾値と margin）、束ね直しの ID の引き継ぎ、UTF-16 の位置（外字・絵文字を含む本文）。画面の数字を決め、間違えても気づきにくい。
- unit（api）: `list_assembly_topics` の割合（分母が論点なしを含むこと・年度の切り方）と議員の数を、小さな固定の行で。
- 画面はローカルの e2e（smoke）で、一覧・詳細のパネル・空のまち。

## Considered Options

- **束ねを dbt・marts に乗せる**: 決まりには沿うが、埋め込みと HDBSCAN を CI で毎回回すのは重い（model の取得・数十分）。会議録が手元から直接入っているので揃えた（ADR 0056）。
- **区間のベクトルを置いて頁で近いものを引く**: 「似た発言」を出せるが、api は R2 を持たず、Vectorize は費用が増える。最初は論点の中の区間で足りる。
- **一覧の数字を表に持つ**: 会議を足すたびに書き直しが要り、区間の対応とずれうる。中央区の規模なら SQL で足りる。
- **傾向を頁を開くたびに AI で書く**: 費用が開いた回数に比例し、文が毎回変わる。
- **名付け・傾向を `topics.py` から API（Workers AI・Claude API）で書く**: 人の手を挟まずに流せるが、費用と key が要り、試作の要約・考察と同じ質を Workers AI で出せるかは確かめていない。`topics.py` は手元で人が流すので、その場の AI に書かせれば足りる。
- **束ね直しの ID を中心の類似度で引き継ぐ**: 中心どうしの類似度は0.9前後に固まり、対応が決まらない。区間の重なりで決める。

## 未決事項

- 束ね直しで論点なしが増えたと見る閾値（案は半分）。
- 公開の REST・MCP に出す時期と形。

## 進め方

1. この dd・prd・ADR 0056 のレビューと yuito の合意。
2. `topics.py` を中央区で手元の D1（`--local`）に通し、試作と同じ論点が出るかを見る。実測を `docs/survey/assembly-topics.md` に書く。
3. api の集約 `assembly` の PR（merge・deploy まで）。
4. 本番 D1 へ `topics.py` を流す（yuito の合意のあと）。
5. web の頁の PR。preview で中央区と会議録の無いまちを確かめる。root の AGENTS.md の「扱う範囲」を同じ PR で直す。
