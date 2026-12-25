import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { AppError } from './security';

/** Supervises one private aria2 process on loopback and restarts it if it dies. */
const secret = randomBytes(24).toString('hex');
let port = Number(process.env.HARBOR_RPC_PORT || 0);
let child: ChildProcess | undefined;
let stopping = false;
let restarts = 0;
let restartTimer: NodeJS.Timeout | undefined;
export let issue = 'Starting download engine…';
let argsFactory: () => string[] = () => [];
let pidFile = '';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = (s.address() as any).port; s.close(() => resolve(p)); });
  });
}

/** A previous Harbor that was force-killed can leave aria2 running on the same session and files. */
async function killOrphan() {
  try {
    const pid = Number(readFileSync(pidFile, 'utf8'));
    if (!Number.isInteger(pid) || pid <= 1) return;
    const command = execFileSync('ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8' }).trim();
    if (!/aria2c$/.test(command)) return;
    process.kill(pid, 'SIGTERM');
    // Wait for it to let go of the session and files; kill(pid, 0) throws once it is gone.
    for (let n = 0; n < 50; n++) { await new Promise(r => setTimeout(r, 100)); process.kill(pid, 0); }
    process.kill(pid, 'SIGKILL');
  } catch { /* not running */ }
}

export function binary() {
  return process.env.ARIA2_BIN || (existsSync('/opt/homebrew/bin/aria2c') ? '/opt/homebrew/bin/aria2c' : existsSync('/usr/local/bin/aria2c') ? '/usr/local/bin/aria2c' : 'aria2c');
}

export async function start(dataDir: string, args: () => string[]) {
  argsFactory = args;
  pidFile = path.join(dataDir, 'aria2.pid');
  await killOrphan();
  await launch();
}

async function launch() {
  if (stopping) return;
  if (!process.env.HARBOR_RPC_PORT) port = await freePort();
  if (stopping) return;
  const startedAt = Date.now();
  const proc = spawn(binary(), [
    '--enable-rpc=true', '--rpc-listen-all=false', `--rpc-listen-port=${port}`, `--rpc-secret=${secret}`,
    '--rpc-max-request-size=16M', ...argsFactory(),
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  child = proc;
  // Never log engine output: it can contain private source links. Keep only a short tail for diagnostics.
  let tail = '';
  proc.stderr?.on('data', (d: Buffer) => { tail = (tail + d.toString()).slice(-2000); });
  proc.on('spawn', () => { if (proc.pid) writeFileSync(pidFile, String(proc.pid), { mode: 0o600 }); });
  proc.on('error', (e: any) => {
    issue = e?.code === 'ENOENT' ? 'aria2 is not installed. Run: brew install aria2 — then restart Harbor.' : 'The torrent engine could not start.';
  });
  proc.on('exit', (code, signal) => {
    if (child === proc) child = undefined;
    if (stopping) return;
    // Exit code only — stderr can contain private links, so it is never printed.
    console.error(`Harbor: torrent engine exited (code ${code ?? '-'}${signal ? `, ${signal}` : ''}); restarting.`);
    if (process.env.HARBOR_DEBUG_ENGINE) console.error(tail);
    if (!issue.startsWith('aria2 is not installed')) issue = 'Torrent engine stopped unexpectedly — restarting…';
    // Healthy runs reset the backoff; crash loops back off up to 30s.
    restarts = Date.now() - startedAt > 60000 ? 0 : restarts + 1;
    clearTimeout(restartTimer);
    restartTimer = setTimeout(() => void launch(), Math.min(30000, 1000 * 2 ** Math.min(restarts, 5)));
  });
}

export async function rpc(method: string, params: unknown[] = [], timeout = 5000) {
  if (!port) throw new AppError(issue, 503);
  // system.* methods take no top-level token (multicall carries it inside each call).
  const full = method.startsWith('system.') ? params : ['token:' + secret, ...params];
  const r = await fetch(`http://127.0.0.1:${port}/jsonrpc`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method, params: full }),
    signal: AbortSignal.timeout(timeout),
  });
  const b = await r.json() as any;
  if (b.error) throw new AppError(b.error.message, 409);
  return b.result;
}

/** Many RPC calls in one HTTP round-trip. Each result is either a value or an Error. */
export async function multicall(calls: [string, ...unknown[]][], timeout = 8000): Promise<unknown[]> {
  if (!calls.length) return [];
  const result = await rpc('system.multicall', [calls.map(([methodName, ...params]) => ({ methodName, params: ['token:' + secret, ...params] }))], timeout);
  return (result as any[]).map(r => Array.isArray(r) ? r[0] : new AppError(r?.faultString || 'Engine call failed.', 409));
}

export async function stop() {
  stopping = true;
  clearTimeout(restartTimer);
  const proc = child;
  if (!proc) return;
  await rpc('aria2.saveSession', [], 3000).catch(() => {});
  await rpc('aria2.shutdown', [], 2000).catch(() => {});
  await new Promise<void>(resolve => {
    const t = setTimeout(() => { proc.kill('SIGKILL'); resolve(); }, 4000);
    proc.once('exit', () => { clearTimeout(t); resolve(); });
    proc.kill('SIGTERM');
  });
  rmSync(pidFile, { force: true });
}
