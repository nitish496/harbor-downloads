import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, existsSync, writeFileSync, chmodSync, readFileSync } from 'node:fs';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import path from 'node:path';
export const dataDir=path.resolve(process.env.HARBOR_DATA_DIR||'data');
mkdirSync(dataDir,{recursive:true,mode:0o700}); chmodSync(dataDir,0o700);
export const downloadsDir=path.join(dataDir,'downloads'); mkdirSync(downloadsDir,{recursive:true});
export const db=new DatabaseSync(path.join(dataDir,'harbor.sqlite'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS owner (id TEXT PRIMARY KEY, password_hash TEXT NOT NULL, salt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_owner ON sessions(owner_id); CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS folders (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE, name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(owner_id,name));
CREATE INDEX IF NOT EXISTS folders_owner ON folders(owner_id);
CREATE TABLE IF NOT EXISTS transfers (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES owner(id) ON DELETE CASCADE, name TEXT NOT NULL, source TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('http','torrent','magnet')), status TEXT NOT NULL CHECK(status IN ('queued','active','paused','complete','error','cancelled')), gid TEXT, folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL, completed INTEGER NOT NULL DEFAULT 0,total INTEGER NOT NULL DEFAULT 0,speed INTEGER NOT NULL DEFAULT 0, error TEXT, validator TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS transfers_owner ON transfers(owner_id); CREATE INDEX IF NOT EXISTS transfers_status ON transfers(status); CREATE INDEX IF NOT EXISTS transfers_folder ON transfers(folder_id); CREATE INDEX IF NOT EXISTS transfers_gid ON transfers(gid);`);
// Add telemetry without replacing existing transfer records or download files.
const transferColumns = new Set(db.prepare('PRAGMA table_info(transfers)').all().map((c: any) => c.name));
for (const [name, definition] of [['metadata_pending', 'INTEGER NOT NULL DEFAULT 0'], ['connections', 'INTEGER'], ['seeders', 'INTEGER'], ['peers', 'INTEGER']]) {
  if (!transferColumns.has(name)) db.exec(`ALTER TABLE transfers ADD COLUMN ${name} ${definition}`);
}
export const ownerId='local-owner';
const accessPath=path.join(dataDir,'access-key.txt');
if(!db.prepare('SELECT id FROM owner').get()) {
 const key=randomBytes(18).toString('base64url');const salt=randomBytes(16).toString('hex');
 db.prepare('INSERT INTO owner VALUES(?,?,?)').run(ownerId,scryptSync(key,salt,64).toString('hex'),salt);
 writeFileSync(accessPath,key+'\n',{mode:0o600});
}
if(existsSync(accessPath)) chmodSync(accessPath,0o600);
export const accessKeyPath=accessPath;
export function verifyKey(key:string) {const row=db.prepare('SELECT * FROM owner WHERE id=?').get(ownerId) as any;return typeof key==='string'&&key.length<256&&timingSafeEqual(scryptSync(key,row.salt,64),Buffer.from(row.password_hash,'hex'));}
export const tokenHash=(s:string)=>createHash('sha256').update(s).digest('hex');
export function login() {const token=randomBytes(32).toString('hex');db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(tokenHash(token),ownerId,Date.now()+7*86400000);return token;}
export function authenticated(cookie:string|undefined) {const token=cookie?.match(/(?:^|;\s*)harbor_session=([a-f0-9]{64})(?:;|$)/)?.[1];if(!token) return false;return !!db.prepare('SELECT token_hash FROM sessions WHERE token_hash=? AND expires_at>? AND owner_id=?').get(tokenHash(token),Date.now(),ownerId);}
export function logout(cookie:string|undefined) {const token=cookie?.match(/harbor_session=([a-f0-9]{64})/)?.[1];if(token) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash(token));}
export type Transfer={id:string;name:string;source:string;kind:'http'|'torrent'|'magnet';status:string;gid:string|null;folder_id:string|null;completed:number;total:number;speed:number;error:string|null;validator:string|null;created_at:string;updated_at:string;metadata_pending:number;connections:number|null;seeders:number|null;peers:number|null};
export const rows=()=>db.prepare('SELECT * FROM transfers WHERE owner_id=? ORDER BY created_at DESC').all(ownerId) as unknown as Transfer[];
export function transfer(id:string) {return db.prepare('SELECT * FROM transfers WHERE id=? AND owner_id=?').get(id,ownerId) as Transfer|undefined;}
export function update(id:string, fields:Record<string,unknown>) {const allowed=['name','status','gid','folder_id','completed','total','speed','error','validator','metadata_pending','connections','seeders','peers'];const entries=Object.entries(fields).filter(([k])=>allowed.includes(k));if(!entries.length)return;db.prepare(`UPDATE transfers SET ${entries.map(([k])=>k+'=?').join(',')},updated_at=? WHERE id=? AND owner_id=?`).run(...entries.map(([,v])=>v) as any,new Date().toISOString(),id,ownerId);}
