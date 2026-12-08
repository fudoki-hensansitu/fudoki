CREATE TABLE assembly_topic_minutes_next (
  jurisdiction_code TEXT NOT NULL PRIMARY KEY,
  started_on TEXT NOT NULL,
  official_roles TEXT NOT NULL DEFAULT '[]'
);
INSERT INTO assembly_topic_minutes_next (jurisdiction_code, started_on) SELECT jurisdiction_code, started_on FROM assembly_topic_minutes;
DROP TABLE assembly_topic_minutes;
ALTER TABLE assembly_topic_minutes_next RENAME TO assembly_topic_minutes;
