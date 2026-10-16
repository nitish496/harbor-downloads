export type TransferMetrics = {
  kind: string;
  status: string;
  completed: number;
  total: number;
  speed: number;
  metadata_pending?: number;
  connections?: number | null;
  seeders?: number | null;
  peers?: number | null;
};
export function formatBytes(n: number) {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), 4);
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${['B', 'KB', 'MB', 'GB', 'TB'][i]}`;
}
export function transferDisplay(t: TransferMetrics) {
  const torrent = t.kind !== 'http';
  const metadata = torrent && !!t.metadata_pending && t.status !== 'complete';
  const percent = t.status === 'complete' ? 100 : !metadata && t.total > 0
    ? Math.max(0, Math.min(100, Math.floor(t.completed / t.total * 1000) / 10)) : null;
  let label = ({ queued: 'Queued', paused: 'Paused', complete: 'Ready', error: 'Error', cancelled: 'Cancelled' } as Record<string, string>)[t.status] || 'Downloading';
  let hint = '';
  if (t.status === 'active') {
    if (metadata) {
      label = 'Fetching metadata';
      hint = 'Waiting for torrent file details. Percentage is available once the file size is known.';
    } else if (torrent && t.speed === 0 && (t.peers === 0 || (t.peers == null && t.connections === 0))) {
      label = 'Waiting for peers';
      hint = 'No peers are connected yet. Downloading can start when a source becomes available.';
    } else if (torrent && t.speed === 0) {
      label = 'Waiting for data';
    }
  }
  return {
    label, hint, percent,
    percentageLabel: percent === null ? 'Progress pending' : `${percent.toFixed(1)}%`,
    speedLabel: `${formatBytes(t.speed)}/s`,
    bytesLabel: metadata ? 'File size pending' : `${formatBytes(t.completed)}${t.total > 0 ? ` / ${formatBytes(t.total)}` : ''}`,
    peerLabel: torrent && (typeof t.peers === 'number' || typeof t.connections === 'number')
      ? `${typeof t.peers === 'number' ? `${t.peers} connected ${t.peers === 1 ? 'peer' : 'peers'}` : `${t.connections} ${t.connections === 1 ? 'connection' : 'connections'}`}${typeof t.seeders === 'number' ? ` · ${t.seeders} ${t.seeders === 1 ? 'seeder' : 'seeders'}` : ''}` : null,
  };
}
export function torrentMetrics(kind: string, s: any) {
  // aria2 can report the magnet's display name before payload metadata is available.
  const metadataPending = kind === 'magnet' && (Number(s.totalLength || 0) === 0
    || (!s.bittorrent?.info?.name && !s.files?.some((f: any) => f.path && !f.path.endsWith('.torrent'))));
  const count = (v: unknown) => v === undefined || v === null ? null : Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : null;
  return {
    metadata_pending: metadataPending ? 1 : 0,
    total: metadataPending ? 0 : Number(s.totalLength || 0),
    completed: metadataPending ? 0 : Number(s.completedLength || 0),
    speed: Number(s.downloadSpeed || 0),
    connections: count(s.connections),
    seeders: count(s.numSeeders),
  };
}
