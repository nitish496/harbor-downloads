'use client';
import { useEffect, useMemo, useState } from 'react';
import { Archive, ArrowDownToLine, ChevronLeft, ChevronRight, Folder, LoaderCircle, Pencil, Play, Trash2 } from 'lucide-react';
import { api, fileKind, fileURL, formatBytes, previewable, relTime, type DiskFile, type State, type Transfer } from './lib';
import { Dialog, FileIcon, Logo } from './parts';

export function Library({ state, openId, setOpenId, search, folder, onMenu, confirm, rename, notify }: {
  state: State; openId: string | null; setOpenId: (id: string | null) => void; search: string; folder: string;
  onMenu: (t: Transfer, kind: 'rename' | 'move' | 'delete') => void;
  confirm: (title: string, message: string, run: () => Promise<unknown>) => void;
  rename: (title: string, initial: string, run: (v: string) => Promise<unknown>) => void;
  notify: (m: string, e?: boolean) => void;
}) {
  const [kind, setKind] = useState('all');
  const done = state.transfers.filter(t => t.status === 'complete');
  const open = done.find(t => t.id === openId) || null;
  const [files, setFiles] = useState<DiskFile[] | null>(null);
  const [play, setPlay] = useState<DiskFile | null>(null);
  const load = (id: string) => api<{ files: DiskFile[] }>(`/api/files/${id}`).then(r => setFiles(r.files)).catch(e => { notify(e.message, true); setFiles([]); });
  useEffect(() => { setFiles(null); if (openId) void load(openId); }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps

  const q = search.toLowerCase();
  const list = done.filter(t => (folder === 'all' || (folder === 'none' ? !t.folder_id : t.folder_id === folder)) && t.name.toLowerCase().includes(q))
    .sort((a, b) => (b.completed_at || b.created_at).localeCompare(a.completed_at || a.created_at));
  const shown = useMemo(() => (files || []).filter(f => (kind === 'all' || fileKind(f.name) === kind) && f.path.toLowerCase().includes(q)), [files, kind, q]);
  const subtitles = (files || []).filter(f => fileKind(f.name) === 'subtitle' && /\.(srt|vtt)$/i.test(f.name));

  if (!open) {
    return list.length ? (
      <div className="list" aria-label="Completed downloads">
        {list.map(t => (
          <div className="lib-row" key={t.id}>
            {t.kind === 'http' ? <FileIcon name={t.name} /> : <span className="ft" aria-hidden="true"><Folder size={17} /></span>}
            <button className="name" onClick={() => setOpenId(t.id)}>
              <strong>{t.name}</strong>
              <span className="num">{formatBytes(t.total)} · {state.folders.find(f => f.id === t.folder_id)?.name || 'Unsorted'}</span>
            </button>
            <span className="faint lib-date" style={{ fontSize: 12 }}>{relTime(t.completed_at || t.created_at)}</span>
            <div className="lib-actions">
              <a className="ibtn desktop-only" href={`/api/zip/${t.id}`} aria-label={`Download ${t.name} as ZIP`} title="Download as ZIP"><Archive size={16} /></a>
              <button className="ibtn" aria-label={`Open ${t.name}`} onClick={() => setOpenId(t.id)}><ChevronRight size={17} /></button>
            </div>
          </div>
        ))}
      </div>
    ) : (
      <div className="empty"><Logo size={44} /><h3>{q || folder !== 'all' ? 'Nothing matches' : 'Finished downloads land here'}</h3><p>{q || folder !== 'all' ? 'Try another search or folder.' : 'Stream them in the browser, save them to any device, or grab a whole torrent as one ZIP.'}</p></div>
    );
  }

  return (
    <>
      <div className="toolbar">
        <div className="crumbs">
          <button onClick={() => setOpenId(null)} aria-label="Back to library" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><ChevronLeft size={16} />Library</button>
          <ChevronRight size={14} className="faint" />
          <strong title={open.name}>{open.name}</strong>
        </div>
        <span className="grow" />
        <a className="btn btn-ghost" href={`/api/zip/${open.id}`}><Archive size={15} />Download all as ZIP</a>
        <button className="ibtn solid" aria-label={`Rename ${open.name}`} onClick={() => onMenu(open, 'rename')} title="Rename"><Pencil size={15} /></button>
        <button className="ibtn solid danger" aria-label={`Delete ${open.name}`} onClick={() => onMenu(open, 'delete')} title="Delete"><Trash2 size={15} /></button>
      </div>
      <div className="chips" role="group" aria-label="File type">
        {[['all', 'All'], ['video', 'Video'], ['audio', 'Audio'], ['image', 'Images'], ['doc', 'Documents'], ['archive', 'Archives']].map(([k, label]) => (
          <button key={k} className="chip" aria-pressed={kind === k} onClick={() => setKind(k)}>{label}</button>
        ))}
      </div>
      {files === null ? <div className="empty"><LoaderCircle className="spin" size={22} /></div> : shown.length ? (
        <div className="list">
          {shown.map(f => (
            <div className="lib-row" key={f.path}>
              <FileIcon name={f.name} />
              <button className="name" onClick={() => previewable(f.name) ? setPlay(f) : (window.location.href = fileURL(open.id, f.path))}>
                <strong>{f.name}</strong>
                <span className="num">{formatBytes(f.size)}{f.path.includes('/') ? ` · ${f.path.split('/').slice(0, -1).join('/')}` : ''}</span>
              </button>
              <span className="lib-date" />
              <div className="lib-actions">
                {previewable(f.name) && <button className="btn btn-primary" onClick={() => setPlay(f)} aria-label={`Play ${f.name}`}><Play size={14} /><span className="desktop-only">{['video', 'audio'].includes(fileKind(f.name)) ? 'Play' : 'Open'}</span></button>}
                <a className="ibtn solid" href={fileURL(open.id, f.path)} aria-label={`Download ${f.name}`} title="Save to this device"><ArrowDownToLine size={16} /></a>
                <button className="ibtn desktop-only" aria-label={`Rename ${f.name}`} onClick={() => rename('Rename file', f.name, async name => { await api(`/api/file/${open.id}`, { action: 'rename', path: f.path, name }); await load(open.id); })}><Pencil size={15} /></button>
                <button className="ibtn danger desktop-only" aria-label={`Delete ${f.name}`} onClick={() => confirm('Delete this file?', `“${f.name}” will be permanently removed from your Mac.`, async () => { await api(`/api/file/${open.id}`, { action: 'delete', path: f.path }); await load(open.id); })}><Trash2 size={15} /></button>
              </div>
            </div>
          ))}
        </div>
      ) : <div className="empty"><h3>No files here</h3><p>{files.length ? 'Try another file type.' : 'The files of this download were removed.'}</p></div>}
      {play && <Player id={open.id} file={play} subtitles={subtitles} onClose={() => setPlay(null)} notify={notify} />}
    </>
  );
}

function Player({ id, file, subtitles, onClose, notify }: { id: string; file: DiskFile; subtitles: DiskFile[]; onClose: () => void; notify: (m: string, e?: boolean) => void }) {
  const kind = fileKind(file.name);
  const src = fileURL(id, file.path, { inline: true });
  const base = file.name.replace(/\.[^.]+$/, '').toLowerCase();
  const tracks = [...subtitles].sort((a, b) => Number(b.name.toLowerCase().startsWith(base)) - Number(a.name.toLowerCase().startsWith(base))).slice(0, 8);
  const failed = () => notify('Your browser can’t play this format. Use Download and open it in VLC or IINA.', true);
  return (
    <Dialog wide title={file.name} onClose={onClose} foot={<>
      <span className="grow faint num" style={{ fontSize: 12 }}>{formatBytes(file.size)} · original quality</span>
      <a className="btn btn-primary" href={fileURL(id, file.path)}><ArrowDownToLine size={15} />Download</a>
    </>}>
      <div className="player">
        {kind === 'video' ? (
          <video controls autoPlay playsInline preload="metadata" src={src} onError={failed} crossOrigin="anonymous">
            {tracks.map((s, n) => <track key={s.path} kind="subtitles" label={s.name} src={fileURL(id, s.path, { vtt: true })} default={n === 0} />)}
          </video>
        ) : kind === 'audio' ? <audio controls autoPlay src={src} onError={failed} />
          : kind === 'image' ? <img src={src} alt={file.name} />
            : <iframe title={file.name} src={src} sandbox="" />}
      </div>
    </Dialog>
  );
}
