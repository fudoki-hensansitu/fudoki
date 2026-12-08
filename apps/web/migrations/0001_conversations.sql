CREATE TABLE conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  entry TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX conversations_user ON conversations (user_id, updated_at);
CREATE INDEX conversations_updated_at ON conversations (updated_at);

CREATE TABLE messages (
  conversation_id TEXT NOT NULL REFERENCES conversations (id),
  seq INTEGER NOT NULL,
  message_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  parts TEXT NOT NULL,
  context TEXT NOT NULL DEFAULT '',
  model TEXT,
  error TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  steps INTEGER,
  duration_ms INTEGER,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, seq)
);
