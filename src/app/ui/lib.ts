import type { TransferMetrics } from '../../lib/transfer-display';
export { formatBytes, formatRate, formatEta, transferDisplay } from '../../lib/transfer-display';

export type Transfer = TransferMetrics & {
  id: string; name: string; kind: 'http' | 'torrent' | 'magnet'; status: string; folder_id: string | null;
  completed: number; total: number; speed: number; upload_speed: number; error: string | null;
  created_at: string; completed_at: string | null; priority: number; awaiting_selection: number;
};
export type Settings = { downloadLimit: number; uploadLimit: number; maxActiveTorrents: number; maxActiveHttp: number; httpConnections: number; publicTrackers: boolean };
export type State = {
  transfers: Transfer[]; folders: { id: string; name: string }[]; disk: { free: number; total: number };
  engine: { ready: boolean; message: string; trackers: number }; phoneUrls: string[]; settings: Settings;
  speed: { down: number; up: number }; history: { down: number[]; up: number[] };
};
export type DiskFile = { path: string; name: string; size: number; modified: string };
export type Details = {
  id: string; kind: string; link: string; infoHash: string | null; pieces: number; connections: number;
  files: { index: number; name: string; size: number; completed: number; selected: boolean }[];
  peers: { address: string; client: string; down: number; up: number; seeder: boolean; progress: number }[];
};

export class ApiError extends Error { constructor(message: string, public status: number) { super(message); } }
export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let value: any = {};
  try { value = await res.json(); } catch { /* empty body */ }
  if (!res.ok) throw new ApiError(value.error || 'Something went wrong. Try again.', res.status);
  return value;
}

const ext = (name: string) => name.split('.').pop()?.toLowerCase() || '';
export type FileKind = 'video' | 'audio' | 'image' | 'doc' | 'archive' | 'subtitle' | 'file';
export function fileKind(name: string): FileKind {
  const e = ext(name);
  if (['mp4', 'm4v', 'webm', 'mkv', 'mov', 'avi', 'wmv', 'ts', 'm2ts'].includes(e)) return 'video';
  if (['mp3', 'm4a', 'aac', 'wav', 'ogg', 'opus', 'flac'].includes(e)) return 'audio';
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif'].includes(e)) return 'image';
  if (['pdf', 'txt', 'md', 'nfo', 'log', 'epub'].includes(e)) return 'doc';
  if (['zip', 'rar', '7z', 'gz', 'tar', 'iso', 'dmg'].includes(e)) return 'archive';
  if (['srt', 'vtt', 'ass', 'ssa'].includes(e)) return 'subtitle';
  return 'file';
}
/** Formats a browser can usually open in place. */
export function previewable(name: string) {
  const e = ext(name);
  return ['mp4', 'm4v', 'webm', 'mkv', 'mov', 'mp3', 'm4a', 'aac', 'wav', 'ogg', 'opus', 'flac', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'pdf', 'txt', 'md', 'nfo', 'log'].includes(e);
}
export const fileURL = (id: string, p: string, o: { inline?: boolean; vtt?: boolean } = {}) =>
  `/api/file/${id}?path=${encodeURIComponent(p)}${o.inline ? '&inline=1' : ''}${o.vtt ? '&vtt=1' : ''}`;

export function looksLikeSource(text: string) {
  const t = text.trim();
  return /^magnet:\?/i.test(t) || /^https?:\/\/\S+$/i.test(t.split('\n')[0] || '');
}
export function describeSources(text: string) {
  const lines = text.split('\n').map(s => s.trim()).filter(Boolean);
  if (!lines.length) return '';
  const magnets = lines.filter(l => /^magnet:\?/i.test(l)).length;
  const links = lines.filter(l => /^https?:\/\//i.test(l)).length;
  const bad = lines.length - magnets - links;
  const parts = [magnets && `${magnets} magnet${magnets > 1 ? 's' : ''}`, links && `${links} direct link${links > 1 ? 's' : ''}`, bad && `${bad} unrecognized`].filter(Boolean);
  return parts.join(' · ');
}
export async function fileToBase64(file: File) {
  const buffer = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < buffer.length; i += 0x8000) binary += String.fromCharCode(...buffer.subarray(i, i + 0x8000));
  return btoa(binary);
}
export const relTime = (iso: string) => {
  const d = (Date.now() - new Date(iso).getTime()) / 1000;
  if (d < 60) return 'just now';
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
  if (d < 7 * 86400) return `${Math.floor(d / 86400)}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};
