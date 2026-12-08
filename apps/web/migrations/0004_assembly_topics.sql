CREATE TABLE assembly_topic (
  jurisdiction_code TEXT NOT NULL,
  topic_id TEXT NOT NULL,
  name TEXT NOT NULL,
  short TEXT NOT NULL,
  summary TEXT NOT NULL,
  domain TEXT NOT NULL,
  centroid TEXT NOT NULL,
  PRIMARY KEY (jurisdiction_code, topic_id)
);

CREATE TABLE assembly_topic_chunk (
  meeting_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  char_start INTEGER NOT NULL,
  char_end INTEGER NOT NULL,
  topic_id TEXT NOT NULL,
  score REAL NOT NULL,
  held_on TEXT NOT NULL,
  member_name TEXT,
  answer_seq INTEGER,
  PRIMARY KEY (meeting_id, seq, char_start)
);
CREATE INDEX assembly_topic_chunk_topic ON assembly_topic_chunk (topic_id);

CREATE TABLE assembly_topic_minutes (
  jurisdiction_code TEXT NOT NULL PRIMARY KEY,
  started_on TEXT NOT NULL,
  official_roles TEXT NOT NULL
);
