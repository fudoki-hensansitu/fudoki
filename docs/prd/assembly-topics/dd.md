# 議会の論点 — 設計

担当者: wwwyo / Claude
更新日: `2026-11-30`
状態: Draft（レビュー待ち）

要件は [prd.md](./prd.md)。手元から D1 に書く例外は [ADR 0056](../../adr/0056-assembly-topics-direct-to-d1.md)。

## Summary

会議録の発言を AI が論点に束ね、自治体の頁の「議会」に、論点ごとの「何が話されているか」「何人の議員が取り上げたか」「年度ごとの発言の割合」「議会での流れ（議員の発言と、その直後の区側の発言）」と、頭の「直近の傾向」（関心が集まっていること・落ち着いてきたこと）を出す。

1. 束ねる・名付ける・傾向を書く処理は手元の script `pipeline/assembly/topics.py` で回し、結果を D1 に差分で書く（ADR 0056）。
2. D1 には「論点」「区間がどの論点か（論点なしの議員の区間を含む）」「流れの抜き出し」の3つを置く。束ねの閾値は Git、傾向の文と議会の定数は api が同梱する JSON から読む。議員の数・割合は表に持たず SQL で求める（ADR 0047 の考え）。
3. api に集約 `assembly`（会議録）と `topic`（論点）を足し、公開の REST・MCP と内部の RPC の両方に載せる（11-30 yuito「すぐ出て良い」）。web は頁と詳細のパネルを出し、深掘りの質問は会話のアシスタントの tool で答える。

## Goals / Non-Goals

- Goal: 試作で yuito と決めた画面（直近の傾向・分野のチップ・論点の札・詳細のパネル・深掘りの質問・空のまち）を、中央区の本物のデータで出す。
- Goal: 一覧の数字と詳細の流れを同じ1回の束ねから出す（試作では一覧の数と流れの抜き出しが別の束ねで、ずれていた）。
- Goal: 会議録を足しても論点の ID・名前・振り方が変わらない。論点は増やすだけにし、年度が替わっても書き直さない。
- Goal: 本番 D1 の書き込みを、増えた会議の分と足した論点の分に抑える。
- Non-Goal: 議員ごとの頁・議員ごとの集計。1人の議員の発言をまとめて並べない（著作権法40条）。流れの話し手は役職と名前を出す（6.）。
- Non-Goal: 問いと答弁の対応。流れの区側は「議員の発言の直後の区側の発言」で、答えとは書かない（ADR 0054 の4）。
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
- **窓**: 終わった直近3年度＋今年度。今年度の棒は「途中」と添える。窓は画面の数字の SQL で切るだけで、論点は窓と関係なく全期間で持つ（8.）。窓の中に区間の無い論点は一覧に出さない。
- **増減**: 窓の中の、終わった年度の最初と最後の割合の差（ポイント）。画面は yuito の決めで「+2.0%」と書き、注に「発言に占める割合の差」と書く。今年度は時期が偏る（決算特別委員会は10月）ので増減に使わない。

### 2. pipeline（`pipeline/assembly/topics.py`）

手元で人が流す。`ingest.py` と同時に流さない（同じ表を読む・書く）。名付けと傾向の文は API を呼ばず、流している手元の AI（Claude Code などの agent session）が書く（11-30 yuito）。`topics.py` は材料を書き出して止まり、AI が書いた JSON を検査して D1 に書く。

| 段 | 中身 |
| --- | --- |
| 切る | 議員と区側の発言を区間に切る。「。」で切った文を約300字まで足し、60字未満の残りは捨てる。位置は **`assembly_speech.body` の UTF-16 の位置**（JS の文字列の位置と同じ。Python は `utf-16-le` に直して数える）。注記〔 〕は埋め込むときだけ外し、位置は元の本文で持つ |
| ベクトル | ruri-v3-130m。区間の hash ごとに手元（`pipeline/.cache/assembly/vectors/`）に置き、同じ区間は埋め込み直さない |
| 束ねる（`--init`・`--grow`） | `--init` は全期間の議員の区間、`--grow` はどの論点にも振れなかった区間だけで UMAP 5次元＋HDBSCAN。区側は答弁の型が似て部署で束になりやすいので束ねに入れない |
| 閾値を決める（`--init`） | 束の中心に振ったときの類似度の分布から、**絶対値の閾値**（類似度の下限・margin の下限）を決めて `pipeline/assembly/topics/<自治体コード>/settings.json`（閾値・埋め込みの model・最初に束ねた日）に書いて commit する。`--assign`・`--grow` はここから読む。試作の値は margin 0.015・類似度は上位60%に当たる値 |
| 振る | 議員・区側の区間を、論点の中心と閾値で振る。`--assign` も同じ閾値を使うので、どの環境でも同じ結果になる |
| 名付ける（`--init`・`--grow`） | 束ごとに中心に近い区間を10本ほど書き出し、手元の AI が名前・短い名前・要約（2〜3文）・分野を JSON に書く。手続きの束（開会・採決・休憩）は「手続き」と書いて外す |
| 流れ | 論点ごとに、中心に近い区間を持つ会議の上位70%から新しい順に5会議。会議ごとに一番近い議員の区間から1〜2文、その発言の直後の区側の発言（進行は飛ばす。先に議員が話したら無し）から1〜2文の位置を抜く |
| 傾向 | 終わった年度の割合の増減の上位・下位と、その論点の流れの抜き出しを書き出し、手元の AI が「関心が集まっていること」「落ち着いてきたこと」を各4項目まで JSON に書く（7.） |
| 書く | AI の JSON を検査（形・topic_id の過不足・分野が `DOMAIN_FRAMES` にあるか・各4項目まで）してから 3. の表に書く |

- **分野**: web の既存の分野（`packages/fiscal/domains.ts` の `DOMAIN_FRAMES`、事業タブの絞り込みと同じ）から AI が選ぶ。頁のチップは論点のある分野だけ出す。試作の6分野（子育て・教育など）は独自だったのでやめる。
- **AI の文の置き場**: 名付けの JSON は `pipeline/assembly/topics/<自治体コード>/topics-<束ねた日>.json` に commit し、`topics.py` が D1 の `assembly_topic` に書く。傾向の JSON は api の集約の中の `apps/api/src/topic/trends/<自治体コード>.json` に commit し、api が同梱して読む（D1 には書かない、11-30 yuito）。文は書くたびに変わるので1回だけ書き、Git に残して同じ文で作り直せるようにする。人は PR で文を読んでから出す。
- **`--refetch` との整合**: 区間の行に区間の本文の hash（`chunk_hash`、手元のベクトルのキャッシュと同じ鍵）を持つ。`--assign` は D1 の本文から区間を切り直し、行が無い会議と hash の並びが違う会議だけ、その会議の区間・抜き出しを消して振り直す。

### 3. 表（D1、api の database）

`topics.py` が `create table if not exists` で作る（ADR 0054 の2と同じ）。論点は増やすだけで、行を消すのは取り直した会議と、手で割った論点の区間だけ（版は持たない、11-30 yuito）。

```sql
-- 論点
create table assembly_topic (
  jurisdiction_code text not null,
  topic_id text not null,               -- 131024:t001。一度振った id は変えない
  name text not null,
  short text not null,
  summary text not null,
  domain text not null,                 -- DOMAIN_FRAMES の id
  centroid text not null,               -- 中心のベクトル（float32 の base64）。新しい区間を振るのに使う
  primary key (jurisdiction_code, topic_id)
);
-- 区間がどの論点か。議員の区間は論点なしも行を持ち（topic_id null）、割合の分母になる。
-- 区側の区間は振れたものだけ行を持つ
create table assembly_topic_chunk (
  meeting_id text not null,
  seq integer not null,
  char_start integer not null,          -- body の UTF-16 の位置
  char_end integer not null,
  chunk_hash text not null,             -- 区間の本文の hash。--refetch で本文が変わった会議を見分ける
  topic_id text,                        -- 論点なしは null
  score real,                           -- 論点なしは null
  primary key (meeting_id, seq, char_start)
);
create index assembly_topic_chunk_topic on assembly_topic_chunk (topic_id);
-- 流れの抜き出し。議員か区側かは assembly_speech.speaker_kind で分かる
create table assembly_topic_excerpt (
  jurisdiction_code text not null,
  topic_id text not null,
  meeting_id text not null,
  seq integer not null,
  char_start integer not null,
  char_end integer not null,
  primary key (jurisdiction_code, topic_id, meeting_id, seq)
);
```

- 論点を書き直さないので、途中の状態を画面に見せないための版は要らない。手で論点を割るときだけその論点の行を書き直し、その間の数分は頁の数字が欠けるが、頁は ISR のキャッシュが受ける。
- topic_id はチャンクの表で自治体を区別しないので、`t001` ではなく `131024:t001` のように自治体コードを頭に付ける。
- 表は3つ（11-30 yuito）。会議ごとの印の表は持たない。割合の分母は区間を「。」から作り直さないと数えられず SQL で求まらないので、論点なしの議員の区間を行として持つ（中央区で数千〜1万行の見込み、最初の1回と足した会議の分だけ書く）。束ねの閾値と model は手元の `topics.py` しか使わないので Git の `settings.json`、傾向の文は PR で読んでから出すので api が同梱する JSON、議会の定数は条例の宣言なので集約 `assembly` の中の `councils.json`（自治体コード・効く日・定数・条例の URL）に置き、どれも D1 に写さない。傾向を変えるときは PR の merge と deploy で出る。自治体マスタ（`packages/jurisdictions`）は名前とコードだけを持つので、定数は置かない。
- 中心は base64 の文字列で持つ（D1 の書き込みの道具が blob を扱えない）。区間のベクトルは手元のキャッシュだけに置き、D1・R2 には置かない（作り直せる。api は R2 を持たない）。

### 4. 画面の数字（SQL）

期間は 1. の窓。

- **年度ごとの発言の割合**: その年度の、その論点の議員の区間の数 ÷ その年度の議員の区間の数（論点なしを含む）。議員の区間かは `assembly_speech.speaker_kind = 'member'` で見る。区側の区間は分子にも分母にも入れない（割合は議員が持ち込んだ量を表す。区側を入れると、区が自分から話したことと混ざり、答弁で二重にも数える、11-30 yuito）。区間は約300字にそろえて作るので、長さでなく数で数える。
- **取り上げた議員**: 窓の中で、その論点に振れた議員の区間を1つ以上持つ `member_name` の数（`count(distinct member_name)`、NULL は数えない）。
- **定数**: 窓の最後の日に効いている `councils.json` の定数。3年の間の入れ替わりで定数を超えたら、札は「32人」と数だけを出し、席の点は出さない（点を定数で止めると読み違える）。
- **議会での流れ**: `assembly_topic_excerpt` を `assembly_meeting`・`assembly_speech` と結び、開催日の新しい順。全文は `body` を返して画面が開閉する。

### 5. api（集約 `assembly`・`topic`）

ADR 0055 の層で、集約を2つに分ける。会議録（会議と発言）は ADR 0054 で取り込む元の記録で、論点は風土記がそれを束ねた判断なので、作られ方も変わる頻度も違う。論点の集約の root は「自治体の議会の論点」で、その中に論点と傾向を持つ（11-30 yuito「同じ境界」）。事業評価の集約が自治体の1年度の評価の中に評価シートを持つのと同じ形で、傾向が論点を指す決まりは集約の中に閉じる。傾向は List の応答には混ぜず（AIP-132）、別の操作で返す。

書き込みも見込んで境目を決める（11-30 yuito「ゆくゆく書き込むことも考えるべき」）。論点を割る・合わせる・名前を直す書き込みでは、傾向の項目の指す先も同じ書き込みで直さないと決まり（項目は同じ自治体の実在する論点を指す）が崩れるので、論点と傾向は1つの集約にする。今は傾向が Git の JSON で D1 と同じ書き込みにできないので、読むときに `trendOf` が指す先の無い項目を落とす。api から書くようになったら、傾向も D1 の論点の集約の表に移す。

| 集約 | dir | root | 持つ表 |
| --- | --- | --- | --- |
| 会議録 | `apps/api/src/assembly/` | 会議（`Meeting`） | `assembly_meeting`・`assembly_speech`・`assembly_member` |
| 論点 | `apps/api/src/topic/` | 自治体の議会の論点（中に論点 `Topic` と傾向 `Trend`） | `assembly_topic`・`assembly_topic_chunk`・`assembly_topic_excerpt`（傾向は同梱の JSON `topic/trends/<自治体コード>.json`） |

- 表の持ち主は ADR 0055 の3の決まり（表の名前の頭）で決まるが、`assembly_topic*` は `assembly_` でも始まるので、長い方の頭（`assembly_topic`）の集約が持つとこの dd で決める。
- 操作は最初から公開する（11-30 yuito）。usecase の `Tool` を MCP の並び（root の `tools.ts`）・REST（`topic/routes.ts`）・内部の RPC（`web-ops.ts` の `WEB_OPS`）の3つに載せる。REST は自治体でなく論点の集約の上に置き、`GET /v1/assembly-topics?jurisdiction_code=`・`GET /v1/assembly-topics/{topic_id}`・`GET /v1/assembly-topics/trends/{jurisdiction_code}` にする（11-30 yuito「api の操作は topic 境界に対して」。自治体の下に生やさないのは `/v1/evaluations`・`/v1/projects` と同じで、傾向の path は `/v1/evaluations/sheets/{sheet_id}` にそろえる）。ほかの公開の操作と同じく API キー・入力の上限・停止スイッチに従う。応答の話し手には議員の名前が入るが、論点ごとの流れ（5会議まで）だけで、1人の議員の発言を並べる操作は持たない（著作権法40条）。
- 操作はすべて論点の集約（`topic/usecase.ts`）に置き、会議録の集約は操作を持たない（repository と domain だけ。会議録を読む公開の操作は今は作らない）。
- 傾向の応答は、項目が指す論点そのもの（名前・要約・割合・議員の数）を項目の中に入れて返す（11-30 yuito）。論点は一覧と同じ読み取り（`topic/query.ts`）で引く。傾向を読んだ人や AI がもう1回 Get しなくて済む。
- 論点の操作は会議録の表と JOIN する（割合の分母・議員の数・流れ）。これは集約をまたぐ読み取りなので `topic/query.ts` に置き、`assembly/repository.ts` を import する（ADR 0055 の3の例外）。`topic/domain.ts` には会議録の型を書かない。

#### ドメインモデル

```mermaid
classDiagram
    direction LR
    namespace 会議録 {
        class Meeting["会議 Meeting（root）"] {
            id
            jurisdictionCode
            kind（本会議・予算特別委員会…）
            bodyName
            heldOn
            fiscalYear
            sourceUrl
        }
        class Speech["発言 Speech"] {
            seq
            speaker
            body
        }
        class Speaker["話し手 Speaker（値）"] {
            kind（member・official・chair・other）
            role（議員・地域振興課長…）
            name（フルネームか姓、無ければ null）
        }
    }
    namespace 論点 {
        class AssemblyTopics["自治体の議会の論点（root）"] {
            jurisdictionCode
        }
        class Topic["論点 Topic"] {
            id（131024:t001）
            jurisdictionCode
            name
            short
            summary
            domain（DOMAIN_FRAMES）
        }
        class Assignment["区間の振り Assignment"] {
            meetingId
            seq
            span
            score
        }
        class Excerpt["流れの抜き出し Excerpt"] {
            meetingId
            seq
            span
        }
        class Span["位置 Span（値）"] {
            start（UTF-16）
            end
        }
        class TopicStats["数字 TopicStats（値）"] {
            shares（年度ごとの割合と途中の印）
            growth（終わった年度の最初と最後の差）
            members
            seats
        }
        class Window["窓 Window（値）"] {
            finishedYears（直近3年度）
            currentYear（途中）
        }
        class Council["議会の定数 Council（値、同梱の JSON）"] {
            effectiveFrom
            seats
            sourceUrl
        }
        class Trend["傾向 Trend（自治体ごと、同梱の JSON）"] {
            lead
            items
        }
        class TrendItem["傾向の項目 TrendItem"] {
            kind（rising・settling）
            topicId
            title
            body
            inferred
        }
    }
    Meeting "1" *-- "1..*" Speech : 発言を持つ
    Speech "1" *-- "1" Speaker
    AssemblyTopics "1" *-- "0..*" Topic
    AssemblyTopics "1" *-- "0..1" Trend
    Topic "1" *-- "0..*" Assignment : 振られた区間
    Topic "1" *-- "0..5" Excerpt : 流れ
    Assignment *-- Span
    Excerpt *-- Span
    Assignment ..> Speech : meetingId・seq で指す
    Excerpt ..> Speech : meetingId・seq で指す
    Topic ..> TopicStats : 窓で求める
    TopicStats ..> Window
    TopicStats ..> Council : 窓の最後の日の定数
    Trend "1" *-- "0..8" TrendItem
    TrendItem ..> Topic : topicId で指す（応答では論点を中に入れる）
```

- **会議録は印字を正にする**: `Speech` は本文を区間に分けない（区間の切り方は埋め込みの都合で変わるので論点の側に持つ、11-30 yuito）。`Speaker` は `speaker_label`・`speaker_kind`・`member_name` から作る値で、表には分けて持たない。
- **論点なしの区間は論点に属さない**: 表には行があるが、分母と `--grow` の元にだけ使う。api の domain には出さず、`topic/query.ts` の SQL で数える。
- **論点は ID と名前を変えない**: `Topic` は足すだけで、`Assignment` は会議を足すたびに増える。`Excerpt` は論点ごとに新しい5会議までで、会議を足すたびに入れ替わる。
- **数字は値で、表に持たない**: `TopicStats` は `Assignment` と会議録から、`Window` を当てて毎回求める（4.）。`Trend` と `Council` は api が同梱する JSON から読み、D1 の行ではない。

`domain.ts` に置くロジック（I/O を持たない関数）:

| 集約 | 関数 | 中身 |
| --- | --- | --- |
| 会議録 | `speakerOf(label, kind, memberName)` | 話し手を役職と名前に分ける（下の「話し手」の規則）。議員は役職を「議員」、名前は `memberName` |
| 会議録 | `fiscalYearOf(heldOn)` | 4月〜翌3月で年度を決める |
| 論点 | `windowOf(today)` | 終わった直近3年度と今年度 |
| 論点 | `statsOf(rows, window, council)` | 年度ごとの割合、増減（終わった年度だけ）、議員の数、定数（超えたら点を出さない印） |
| 論点 | `seatsOn(councils, date)` | その日に効いている定数 |
| 論点 | `trendOf(json, topics)` | 傾向の JSON を検査し、指している論点が無い項目を落とす |

| 操作 | 入力 | 返す |
| --- | --- | --- |
| `list_assembly_topics` | 自治体コード・分野（任意） | 論点（名前・短い名前・要約・分野・議員の数・定数・年度ごとの割合と途中の印） |
| `get_assembly_topic` | topic_id（自治体コードを含む） | 上に加えて流れ（会議・日・会議の場・出典の URL・議員と区側の抜き出しの位置と全文・話し手の役職と名前） |
| `get_assembly_trend` | 自治体コード | 傾向（同梱の JSON の lead・items。項目ごとに指している論点を `list_assembly_topics` と同じ形で中に入れる） |

- 話し手は `speaker_label` を役職と名前に分けて返す（11-30 yuito）。本会議の「区長（山本泰人君）」は括弧の外が役職、括弧の中から末尾の「君」を外したものが名前。議員は本会議の「六番（白須夏議員）」も委員会の「小栗委員」「かみや副委員長」も役職を「議員」にそろえ（11-30 yuito。委員は委員会での呼び方で、同じ議員）、名前は `member_name`（フルネーム）を出す。`member_name` が NULL のときは印字から「議員」「君」・委員・副委員長などを外した残りを出す。区側の「平川地域振興課長」は、本会議の「役職（姓名君）」に出た役職で末尾が一致するものを役職にし、残りを姓にする。分けられないときは印字のまま1つで返す。
- 深掘りの質問は `ASSISTANT_TOOLS`（`web-ops.ts`）に `get_assembly_topic` を足して会話に渡す。会話は MCP を経由しない（今のアシスタントと同じ）。
- web は本番の api を Service Binding で呼ぶ（preview も同じ。手元は公開の REST に読み替える）ので、**api の PR を先に merge・deploy し、web の PR はその後**に出す。

### 6. web（頁）

- URL は `/tokyo/chuo/assembly`。`pages/[prefecture]/[name]/assembly.tsx` に置き、年度の `[year]` より先に当たるようにする（`assembly` は年度にならない）。自治体の頁の入口の札「議会」から入り、上の帯は自治体へ戻る。頁の見出しは「議会」。
- 頁の頭に「直近の傾向」、その下に分野のチップと論点の札（議員の数の多い順）。傾向の項目は論点の詳細を開く。
- 議会での流れは議員も区側も左に寄せ、発言の頭にアイコン・役職・名前を出す。
- 札を押すと詳細を開く。PC は右の横のパネル（モードレス、一覧とパネルは別々にスクロール）、スマホは下のドロワー。パネルの下に深掘りの質問の候補と入力。
- loader は傾向と一覧を await し、頁は ISR に置く（会議録の追加は月に数回）。詳細は `routes/api/assembly-topics/[id].ts` から読み（`routes/api/projects/[id].ts` と同じ形）、ほかの `/api/*` と同じく `VIEW_RATE_LIMIT` をかける。
- 会議録の無いまちは、見出しと「このまちの会議録はまだ入っていません」と取り込みを頼む導線だけ（見本は出さない）。受け先はほかの未収録と同じ感想・要望のフォームで、`nav/request-town.tsx` の `RequestTown` を文言を変えて使う（11-30 yuito）。

### 7. 傾向の文の決まり

- 項目ごとに根拠の論点（`topic_id`）を持ち、押すと流れと会議録の出典へ辿れる。
- AI に渡すのは、終わった年度の割合と増減と、その論点の流れの抜き出しだけ。外の出来事（地震・制度の開始など）で増減を説明するときは、抜き出しに書かれていれば会議録の根拠として書き、書かれていなければ `inferred` を立てて「考えられます」と書く。
- 増減の理由が抜き出しから読めない論点は項目にしない（数字だけは下の増えた・減った論点の一覧に出る）。

### 8. 更新の仕方

- **会議録を足したとき**: `ingest.py` の後に `topics.py --assign`。区間の行が無い会議と区間の hash が変わった会議だけを、論点の中心と閾値で振り、流れは新しい会議が上位に入った論点だけ入れ替える。
- **傾向**: `--trend` が材料を書き出し、手元の AI が `apps/api/src/topic/trends/<自治体コード>.json` を書き直して PR にする。merge で deploy されて画面に出る。月に1回まで。
- **新しい論点を足す**: 振れなかった議員の区間（論点なし）が、最後に足した後の新しい区間の半分を超えたら `--grow`。論点なしの区間だけで束ね、出た束を新しい論点として足す（ID は続きの番号）。今ある論点の ID・名前・中心・閾値には触らず、足した論点の中心でもう一度振るのは論点なしだった区間だけ。11-30 yuito「一定の閾値を超えたら束ね直す」。
- **年度が替わったとき**: 何もしない。数字は SQL の窓で切るので、話されなくなった論点は割合が下がり、窓に区間が無くなれば一覧から外れる。
- **論点を割る（手作業、まれ）**: 1つの論点の区間が議員の区間の1割を超えるなど大きくなりすぎたら、その論点の区間だけで束ね、元の ID を一番大きい束に残し、残りを新しい ID にする。その論点の区間と流れだけを書き直す。
- **最初から束ね直す**: 閾値や埋め込みの model を変えるときだけ。`--init` をやり直すと ID が振り直されるので、yuito の合意を取ってから。

### 9. 費用

- 埋め込みは手元の CPU で無料（ruri-v3-130m で中央区の全区間が数十分）。
- 名付けと傾向は手元の AI が書くので、API の費用も Workers AI も使わない。代わりに人（か agent の session）が流す必要があるが、`topics.py` 自体が手元で流すものなので手間は増えない。
- D1 の書き込み: 最初の `--init` で中央区は区間が議員と区側を合わせて約3〜4万行、index を含めて約8万行（1回だけ）。その後は会議の追加が1会議あたり数十〜百行、`--grow` は足した論点と振り直した区間の分だけ。月5,000万行の込みの枠に対しては小さいが、課金中なので本番への `--init` は yuito の合意を取って流す。

### 10. テスト

- unit（pipeline）: 振る規則（閾値と margin）、`--grow` が今ある論点の ID と振り方を変えないこと、UTF-16 の位置（外字・絵文字を含む本文）。画面の数字を決め、間違えても気づきにくい。
- unit（api）: `list_assembly_topics` の割合（分母が論点なしを含むこと・年度の切り方）と議員の数を、小さな固定の行で。
- 画面はローカルの e2e（smoke）で、一覧・詳細のパネル・空のまち。

## Considered Options

- **束ねを dbt・marts に乗せる**: 決まりには沿うが、埋め込みと HDBSCAN を CI で毎回回すのは重い（model の取得・数十分）。会議録が手元から直接入っているので揃えた（ADR 0056）。
- **区間のベクトルを置いて頁で近いものを引く**: 「似た発言」を出せるが、api は R2 を持たず、Vectorize は費用が増える。最初は論点の中の区間で足りる。
- **一覧の数字を表に持つ**: 会議を足すたびに書き直しが要り、区間の対応とずれうる。中央区の規模なら SQL で足りる。
- **傾向を頁を開くたびに AI で書く**: 費用が開いた回数に比例し、文が毎回変わる。
- **名付け・傾向を `topics.py` から API（Workers AI・Claude API）で書く**: 人の手を挟まずに流せるが、費用と key が要り、試作の要約・考察と同じ質を Workers AI で出せるかは確かめていない。`topics.py` は手元で人が流すので、その場の AI に書かせれば足りる。
- **窓（直近3年）で年に1回束ね直す**: 論点がその時期に合う形に保てるが、毎年全部の行を書き直し（約10万行）、ID を区間の重なりで引き継ぐ手間がかかり、書き直しの間は頁が欠ける。論点を増やすだけにし、窓は SQL で切る形にした（11-30 yuito）。
- **ID を中心の類似度で引き継ぐ**: 中心どうしの類似度は0.9前後に固まり、対応が決まらない。

## 未決事項

- なし。`--grow` を流す閾値は新しい区間の半分が論点なし、論点を割る目安は議員の区間の1割（11-30 yuito）。公開の REST・MCP は最初から出す（11-30 yuito）。

## 進め方

1. この dd・prd・ADR 0056 のレビューと yuito の合意。
2. `topics.py` を中央区で手元の D1（`--local`）に通し、試作と同じ論点が出るかを見る。実測を `docs/survey/assembly-topics.md` に書く。
3. api の集約 `topic`（と、読み出しだけの `assembly`）の PR（merge・deploy まで）。
4. 本番 D1 へ `topics.py` を流す（yuito の合意のあと）。
5. web の頁の PR。preview で中央区と会議録の無いまちを確かめる。root の AGENTS.md の「扱う範囲」を同じ PR で直す。
