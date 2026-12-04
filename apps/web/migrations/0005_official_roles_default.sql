-- 区側の役職の一覧（official_roles）を論点の側で持つのをやめる。区側の役職と名前は会議録の取り込みが発言ごとに持ち、api の会議録の口が返す（ADR 0060）
-- 列は、前の版の web が deploy の間も読むので残し、書かなくても空の一覧が入るようにする。後の migration で消す
-- SQLite は列の既定値を後から足せないので、表を作り直す。preview の D1 は一度列を消したので、列のある本番と無い preview のどちらでも通るよう、残す値は会議録の範囲だけにする
CREATE TABLE assembly_topic_minutes_next (
  jurisdiction_code TEXT NOT NULL PRIMARY KEY,
  -- 取り込んだ最初の会議の日。それより前に始まる年度は途中の年度として増減に使わない
  started_on TEXT NOT NULL,
  -- 使わない（ADR 0060）。前の版の web のために残す
  official_roles TEXT NOT NULL DEFAULT '[]'
);
INSERT INTO assembly_topic_minutes_next (jurisdiction_code, started_on) SELECT jurisdiction_code, started_on FROM assembly_topic_minutes;
DROP TABLE assembly_topic_minutes;
ALTER TABLE assembly_topic_minutes_next RENAME TO assembly_topic_minutes;
