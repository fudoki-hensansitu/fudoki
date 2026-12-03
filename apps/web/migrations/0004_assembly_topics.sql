-- 議会の論点（scripts/assembly-topics/topics.py が差分で書き、server/assembly/ が読む。ADR 0059）。
-- 会議録そのものは api の D1 にあり、公開の口（get_assembly_meeting）から読む。ここには論点と、論点に振った議員の発言の区間だけを置く。
-- 区間には数字を出すのに要る会議録の値（開催日・議員の名前・直後の区側の発言の番号）を写し、api の D1 と JOIN しないで済むようにする

-- 論点。1行は1つの議会の1つの論点。名前・要約は手元の AI が書き、scripts/assembly-topics/topics/ に commit してから書く
CREATE TABLE assembly_topic (
  jurisdiction_code TEXT NOT NULL,
  -- 131024:t001 のように自治体コードを頭に付ける。一度振った id は変えない
  topic_id TEXT NOT NULL,
  name TEXT NOT NULL,
  -- 札などに出す短い名前
  short TEXT NOT NULL,
  summary TEXT NOT NULL,
  -- 風土記の分野の id（packages/fiscal/domains.ts の DOMAIN_FRAMES）
  domain TEXT NOT NULL,
  -- 中心のベクトル（float32 の base64）
  centroid TEXT NOT NULL,
  PRIMARY KEY (jurisdiction_code, topic_id)
);

-- 論点に振った議員の発言の区間（約300字）
CREATE TABLE assembly_topic_chunk (
  -- 会議録の会議（api の assembly_meeting の meeting_id）
  meeting_id TEXT NOT NULL,
  -- 会議の中の発言の番号
  seq INTEGER NOT NULL,
  -- 発言の本文の中の区間の位置（UTF-16 の位置）
  char_start INTEGER NOT NULL,
  char_end INTEGER NOT NULL,
  topic_id TEXT NOT NULL,
  -- 論点の中心との類似度
  score REAL NOT NULL,
  -- 会議の開催日（YYYY-MM-DD。会議録の写し）
  held_on TEXT NOT NULL,
  -- 発言した議員の名前（会議録の写し。名簿と結べないときは NULL）
  member_name TEXT,
  -- 直後の区側の発言の番号（進行は飛ばす。先に議員が話したら NULL）。答弁と対応づけたものではない
  answer_seq INTEGER,
  PRIMARY KEY (meeting_id, seq, char_start)
);
CREATE INDEX assembly_topic_chunk_topic ON assembly_topic_chunk (topic_id);

-- 論点を束ねた議会ごとの、会議録の範囲と委員会の話し手の分け方
CREATE TABLE assembly_topic_minutes (
  jurisdiction_code TEXT NOT NULL PRIMARY KEY,
  -- 取り込んだ最初の会議の日。それより前に始まる年度は途中の年度として増減に使わない
  started_on TEXT NOT NULL,
  -- 直近2年の本会議の区側の役職（JSON の文字列の配列）。委員会の「平川地域振興課長」を役職と姓に分けるのに使う
  official_roles TEXT NOT NULL
);
