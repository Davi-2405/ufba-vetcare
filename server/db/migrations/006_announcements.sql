CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  is_important INTEGER NOT NULL DEFAULT 0 CHECK (is_important IN (0, 1)),
  expires_at TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_announcements_created_at
  ON announcements(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_announcements_expires_at
  ON announcements(expires_at);

CREATE INDEX IF NOT EXISTS idx_announcements_importance_created_at
  ON announcements(is_important DESC, created_at DESC);
