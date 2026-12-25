import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, existsSync, writeFileSync, chmodSync } from 'node:fs';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import path from 'node:path';

export const dataDir = path.resolve(process.env.HARBOR_DATA_DIR || 'data');
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
chmodSync(dataDir, 0o700);
export const downloadsDir = path.join(dataDir, 'downloads');
mkdirSync(downloadsDir, { recursive: true });

export const db = new DatabaseSync(path.join(dataDir, 'harbor.sqlite'));
db.exec(`
PRAGMA journal_mode=WAL;
PRAGMA synchronous=NORMAL;
PRAGMA busy_timeout=3000;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS owner (id TEXT PRIMARY KEY, password_hash TEXT NOT NULL, salt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_owner ON sessions(owner_id);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS folders (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE, name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(owner_id,name));
CREATE INDEX IF NOT EXISTS folders_owner ON folders(owner_id);
CREATE TABLE IF NOT EXISTS transfers (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE, name TEXT NOT NULL, source TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('http','torrent','magnet')), status TEXT NOT NULL CHECK(status IN ('queued','active','paused','complete','error','cancelled')), gid TEXT, folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL, completed INTEGER NOT NULL DEFAULT 0,total INTEGER NOT NULL DEFAULT 0,speed INTEGER NOT NULL DEFAULT 0, error TEXT, validator TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS transfers_owner ON transfers(owner_id);
CREATE INDEX IF NOT EXISTS transfers_status ON transfers(status);
CREATE INDEX IF NOT EXISTS transfers_folder ON transfers(folder_id);
CREATE INDEX IF NOT EXISTS transfers_gid ON transfers(gid);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);

// Additive migrations: never replace existing transfer records or download files.
const transferColumns = new Set(db.prepare('PRAGMA table_info(transfers)').all().map((c: any) => c.name));
for (const [name, definition] of [
  ['metadata_pending', 'INTEGER NOT NULL DEFAULT 0'],
  ['connections', 'INTEGER'],
  ['seeders', 'INTEGER'],
  ['peers', 'INTEGER'],
  ['upload_speed', 'INTEGER NOT NULL DEFAULT 0'],
  ['priority', 'INTEGER NOT NULL DEFAULT 0'],
  ['awaiting_selection', 'INTEGER NOT NULL DEFAULT 0'],
  ['completed_at', 'TEXT'],
  ['selection', 'TEXT'],
]) {
  if (!transferColumns.has(name)) db.exec(`ALTER TABLE transfers ADD COLUMN ${name} ${definition}`);
}

export const ownerId = 'local-owner';
const accessPath = path.join(dataDir, 'access-key.txt');
if (!db.prepare('SELECT id FROM owner').get()) {
  const key = randomBytes(18).toString('base64url');
  const salt = randomBytes(16).toString('hex');
  // Key file first: if this fails, the next start tries again instead of leaving an owner nobody can sign in as.
  writeFileSync(accessPath, key + '\n', { mode: 0o600 });
  db.prepare('INSERT INTO owner VALUES(?,?,?)').run(ownerId, scryptSync(key, salt, 64).toString('hex'), salt);
}
if (existsSync(accessPath)) chmodSync(accessPath, 0o600);
export const accessKeyPath = accessPath;

export function verifyKey(key: string) {
  const row = db.prepare('SELECT * FROM owner WHERE id=?').get(ownerId) as any;
  return typeof key === 'string' && key.length > 0 && key.length < 256
    && timingSafeEqual(scryptSync(key, row.salt, 64), Buffer.from(row.password_hash, 'hex'));
}
export const tokenHash = (s: string) => createHash('sha256').update(s).digest('hex');
const sessionToken = (cookie: string | undefined) => cookie?.match(/(?:^|;\s*)harbor_session=([a-f0-9]{64})(?:;|$)/)?.[1];
export function login() {
  const token = randomBytes(32).toString('hex');
  db.prepare('DELETE FROM sessions WHERE expires_at<?').run(Date.now());
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(tokenHash(token), ownerId, Date.now() + 30 * 86400000);
  return token;
}
export function authenticated(cookie: string | undefined) {
  const token = sessionToken(cookie);
  if (!token) return false;
  return !!db.prepare('SELECT token_hash FROM sessions WHERE token_hash=? AND expires_at>? AND owner_id=?').get(tokenHash(token), Date.now(), ownerId);
}
export function logout(cookie: string | undefined) {
  const token = sessionToken(cookie);
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash(token));
}

export type Status = 'queued' | 'active' | 'paused' | 'complete' | 'error' | 'cancelled';
export type Transfer = {
  id: string; name: string; source: string; kind: 'http' | 'torrent' | 'magnet'; status: Status; gid: string | null;
  folder_id: string | null; completed: number; total: number; speed: number; upload_speed: number; error: string | null;
  validator: string | null; created_at: string; updated_at: string; completed_at: string | null; metadata_pending: number;
  connections: number | null; seeders: number | null; peers: number | null; priority: number; awaiting_selection: number;
  selection: string | null; // chosen torrent file numbers, e.g. "1,3"; null = all
};
const selectAll = db.prepare('SELECT * FROM transfers WHERE owner_id=? ORDER BY created_at DESC');
const selectOne = db.prepare('SELECT * FROM transfers WHERE id=? AND owner_id=?');
export const rows = () => selectAll.all(ownerId) as unknown as Transfer[];
export const transfer = (id: string) => selectOne.get(id, ownerId) as Transfer | undefined;

const updatable = new Set(['name', 'status', 'gid', 'folder_id', 'completed', 'total', 'speed', 'upload_speed', 'error', 'validator', 'metadata_pending', 'connections', 'seeders', 'peers', 'priority', 'awaiting_selection', 'completed_at', 'selection']);
const statements = new Map<string, ReturnType<typeof db.prepare>>();
export function update(id: string, fields: Partial<Record<keyof Transfer, unknown>>) {
  const entries = Object.entries(fields).filter(([k, v]) => updatable.has(k) && v !== undefined);
  if (!entries.length) return;
  if (fields.status === 'complete' && fields.completed_at === undefined) entries.push(['completed_at', new Date().toISOString()]);
  const sql = `UPDATE transfers SET ${entries.map(([k]) => k + '=?').join(',')},updated_at=? WHERE id=? AND owner_id=?`;
  let statement = statements.get(sql);
  if (!statement) { statement = db.prepare(sql); statements.set(sql, statement); }
  statement.run(...entries.map(([, v]) => v) as any[], new Date().toISOString(), id, ownerId);
}

/** Writes only fields that actually changed, so a 1s engine tick doesn't churn the database. */
export function updateIfChanged(current: Transfer, fields: Partial<Record<keyof Transfer, unknown>>) {
  const changed: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && (current as any)[k] !== v) changed[k] = v;
  if (Object.keys(changed).length) update(current.id, changed);
}

export type Settings = {
  downloadLimit: number;      // bytes per second, 0 = unlimited
  uploadLimit: number;        // bytes per second, 0 = unlimited
  maxActiveTorrents: number;
  maxActiveHttp: number;
  httpConnections: number;    // parallel connections per direct download
  publicTrackers: boolean;    // add a maintained public tracker list to public torrents
};
export const defaultSettings: Settings = { downloadLimit: 0, uploadLimit: 0, maxActiveTorrents: 5, maxActiveHttp: 4, httpConnections: 8, publicTrackers: true };
const limits: Record<keyof Settings, [number, number]> = {
  downloadLimit: [0, 10 * 1024 ** 3], uploadLimit: [0, 10 * 1024 ** 3], maxActiveTorrents: [1, 50], maxActiveHttp: [1, 16], httpConnections: [1, 16], publicTrackers: [0, 1],
};
export function settings(): Settings {
  const stored = Object.fromEntries((db.prepare('SELECT key,value FROM settings').all() as any[]).map(r => [r.key, JSON.parse(r.value)]));
  return { ...defaultSettings, ...stored };
}
export function saveSettings(input: Record<string, unknown>) {
  const next = settings();
  for (const [key, value] of Object.entries(input)) {
    if (!(key in defaultSettings)) continue;
    const k = key as keyof Settings;
    if (typeof defaultSettings[k] === 'boolean') { if (typeof value === 'boolean') (next as any)[k] = value; continue; }
    const n = Number(value);
    if (!Number.isFinite(n)) continue;
    const [min, max] = limits[k];
    (next as any)[k] = Math.round(Math.min(max, Math.max(min, n)));
  }
  const put = db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  for (const [k, v] of Object.entries(next)) put.run(k, JSON.stringify(v));
  return next;
}
