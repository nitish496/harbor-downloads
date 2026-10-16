PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS owner (id TEXT PRIMARY KEY, password_hash TEXT NOT NULL, salt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_owner ON sessions(owner_id); CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS folders (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE, name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(owner_id,name));
CREATE INDEX IF NOT EXISTS folders_owner ON folders(owner_id);
CREATE TABLE IF NOT EXISTS transfers (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE, name TEXT NOT NULL, source TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('http','torrent','magnet')), status TEXT NOT NULL CHECK(status IN ('queued','active','paused','complete','error','cancelled')), gid TEXT, folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL, completed INTEGER NOT NULL DEFAULT 0,total INTEGER NOT NULL DEFAULT 0,speed INTEGER NOT NULL DEFAULT 0, error TEXT, validator TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS transfers_owner ON transfers(owner_id); CREATE INDEX IF NOT EXISTS transfers_status ON transfers(status); CREATE INDEX IF NOT EXISTS transfers_folder ON transfers(folder_id); CREATE INDEX IF NOT EXISTS transfers_gid ON transfers(gid);
