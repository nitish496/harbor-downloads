import path from 'node:path';
type Rpc = (method: string, params?: unknown[]) => Promise<any>;
export function missingTorrentTask(error: unknown) {
  return error instanceof Error && /GID.*not found/i.test(error.message);
}
/** Reattach by the private per-transfer directory, never by torrent name. */
export async function findTorrentTask(directory: string, rpc: Rpc) {
  const active = await rpc('aria2.tellActive');
  const waiting = await rpc('aria2.tellWaiting', [0, 1000]);
  const stopped = await rpc('aria2.tellStopped', [0, 1000]);
  for (const task of [...active, ...waiting, ...stopped]) {
    if (task.followedBy?.length || task.status === 'removed') continue;
    const options = await rpc('aria2.getOption', [task.gid]).catch(() => null);
    if (options?.dir && path.resolve(options.dir) === path.resolve(directory)) return task;
  }
  return null;
}
