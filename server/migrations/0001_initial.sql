-- Initial schema of AGT Screenshot Scanner. The server stores only the Admin, its sessions and the dashboard
-- settings: players' discoveries stay in their browsers (docs/PLAN.md §7). The schema version is
-- recorded in PRAGMA user_version by the migration runner.

-- Dashboard-editable settings (CFG-6). Keys defined in config.yaml always win.
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,                 -- JSON
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

-- The single Admin account (§9.1). Only a salted scrypt hash is stored.
CREATE TABLE admin (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

-- Admin sessions (AUTH-8); only a SHA-256 of the session token is stored. Never backed up.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
) STRICT;

