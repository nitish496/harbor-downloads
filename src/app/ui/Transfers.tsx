'use client';
import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Check, ChevronsUp, Copy, FolderInput, FolderOpen, MoreHorizontal, Pause, Pencil, Play, RotateCcw, Trash2, X, Archive } from 'lucide-react';
import { api, formatBytes, formatRate, relTime, transferDisplay, type Details, type State, type Transfer } from './lib';
import { Badge, KindIcon, Progress, useOutside } from './parts';

export type Act = (t: Transfer, action: string, extra?: Record<string, unknown>) => Promise<boolean>;

export function primaryAction(t: Transfer): { action: string; label: string } | null {
  if (t.awaiting_selection === 1 && t.status === 'paused') return { action: 'choose', label: 'Choose files' };
  if (['active', 'queued'].includes(t.status)) return { action: 'pause', label: 'Pause' };
  if (t.status === 'paused') return { action: 'resume', label: 'Resume' };
  if (['error', 'cancelled'].includes(t.status)) return { action: 'retry', label: 'Retry' };
  return null;
}

export function TransferRow({ t, selected, checked, onOpen, onCheck, act, folders, onMenu }: {
  t: Transfer; selected: boolean; checked: boolean; onOpen: () => void; onCheck: (v: boolean) => void; act: Act;
  folders: State['folders']; onMenu: (t: Transfer, kind: 'rename' | 'move' | 'delete') => void;
}) {
  const d = transferDisplay(t);
  const primary = primaryAction(t);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useOutside(menuRef, () => setMenu(false), menu);
  const folder = folders.find(f => f.id === t.folder_id)?.name;
  const PrimaryIcon = primary?.action === 'pause' ? Pause : primary?.action === 'retry' ? RotateCcw : Play;
  return (
    <article className="row" aria-selected={selected} onClick={onOpen} aria-label={t.name}>
      <div className="sel-cell" onClick={e => e.stopPropagation()}>
        <input type="checkbox" className="check sel" checked={checked} onChange={e => onCheck(e.target.checked)} aria-label={`Select ${t.name}`} />
      </div>
      <div className="row-main">
        <div className="row-title">
          <strong title={t.name}>{t.name}</strong>
          <Badge tone={d.tone}>{d.label}</Badge>
        </div>
        {t.status !== 'complete' && <Progress percent={d.percent} tone={d.tone} label={`${t.name} progress`} />}
        <div className="row-meta">
          <span className="num">{t.status === 'complete' ? formatBytes(t.total) : d.bytesLabel}</span>
          {t.status !== 'complete' && d.percent !== null && <><span className="sep">·</span><span className="num">{d.percentageLabel}</span></>}
          {t.status === 'active' && t.speed > 0 && <><span className="sep mobile-only">·</span><span className="num mobile-only" style={{ color: 'var(--text)' }}>{d.speedLabel}</span></>}
          {t.status === 'active' && d.eta !== null && <><span className="sep mobile-only">·</span><span className="num mobile-only">{d.etaLabel} left</span></>}
          {d.peerLabel && t.status === 'active' && <><span className="sep desktop-only">·</span><span className="desktop-only">{d.peerLabel}</span></>}
          {folder && <><span className="sep">·</span><span>{folder}</span></>}
          {t.status === 'complete' && <><span className="sep">·</span><span>{relTime(t.completed_at || t.created_at)}</span></>}
        </div>
        {t.error ? <p className="row-error" style={{ margin: 0 }}>{t.error}</p> : d.hint && t.status === 'active' ? <p className="row-hint" style={{ margin: 0 }}>{d.hint}</p> : null}
      </div>
      <div className="cell speed num">{t.status === 'active' && t.speed > 0 ? d.speedLabel : <span className="faint">—</span>}</div>
      <div className="cell num">{t.status === 'active' && d.eta !== null ? d.etaLabel : <span className="faint">—</span>}</div>
      <div className="cell num">{t.kind !== 'http' && t.status === 'active' ? `${t.peers ?? 0}/${t.seeders ?? 0}` : <span className="faint">—</span>}</div>
      <div className="row-actions" onClick={e => e.stopPropagation()}>
        {primary && primary.action !== 'choose' && (
          <button className={`ibtn primary-act${primary.action !== 'pause' ? ' go' : ''}`} aria-label={`${primary.label} ${t.name}`} title={primary.label} onClick={() => void act(t, primary.action)}>
            <PrimaryIcon size={16} />
          </button>
        )}
        {primary?.action === 'choose' && <button className="ibtn primary-act go" aria-label={`Choose files for ${t.name}`} title="Choose files" onClick={onOpen}><Check size={16} /></button>}
        {t.status === 'complete' && <a className="ibtn primary-act" href={`/?view=library&id=${t.id}`} onClick={e => { e.preventDefault(); act(t, 'open'); }} aria-label={`Open files of ${t.name}`} title="Open files"><FolderOpen size={16} /></a>}
        <div className="anchor" ref={menuRef}>
          <button className="ibtn" aria-label={`More actions for ${t.name}`} aria-expanded={menu} onClick={() => setMenu(!menu)}><MoreHorizontal size={16} /></button>
          {menu && (
            <div className="menu" role="menu">
              {t.status === 'queued' && <button role="menuitem" onClick={() => { setMenu(false); void act(t, 'prioritize'); }}><ChevronsUp size={15} />Download next</button>}
              {t.status === 'complete' && <a role="menuitem" href={`/api/zip/${t.id}`} onClick={() => setMenu(false)}><Archive size={15} />Download as ZIP</a>}
              <button role="menuitem" onClick={() => { setMenu(false); onMenu(t, 'rename'); }}><Pencil size={15} />Rename</button>
              <button role="menuitem" onClick={() => { setMenu(false); onMenu(t, 'move'); }}><FolderInput size={15} />Move to folder</button>
              <hr />
              <button role="menuitem" className="danger" onClick={() => { setMenu(false); onMenu(t, 'delete'); }}><Trash2 size={15} />Delete</button>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

export function DetailDrawer({ t, onClose, act, onMenu, notify }: {
  t: Transfer; onClose: () => void; act: Act; onMenu: (t: Transfer, kind: 'rename' | 'move' | 'delete') => void; notify: (m: string, error?: boolean) => void;
}) {
  const d = transferDisplay(t);
  const [details, setDetails] = useState<Details | null>(null);
  const [tab, setTab] = useState<'files' | 'peers' | 'info'>('files');
  const [choice, setChoice] = useState<Set<number> | null>(null);
  const live = ['active', 'queued', 'paused'].includes(t.status);
  useEffect(() => {
    let stop = false;
    const load = () => api<Details>(`/api/transfers/${t.id}`).then(v => { if (!stop) setDetails(v); }).catch(() => {});
    void load();
    const timer = live ? setInterval(load, 2000) : undefined;
    return () => { stop = true; clearInterval(timer); };
  }, [t.id, live, t.status, t.metadata_pending]);
  useEffect(() => { if (t.awaiting_selection === 1 && details?.files.length && !choice) setChoice(new Set(details.files.map(f => f.index))); }, [details, t.awaiting_selection, choice]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, [onClose]);
  const primary = primaryAction(t);
  const canSelect = t.kind !== 'http' && live && !!details?.files.length && details.files.length > 1;
  const files = details?.files || [];
  const picked = choice || new Set(files.filter(f => f.selected).map(f => f.index));
  const pickedSize = files.filter(f => picked.has(f.index)).reduce((n, f) => n + f.size, 0);
  const selectionChanged = !!choice && (files.some(f => f.selected !== choice.has(f.index)) || t.awaiting_selection === 1);
  const toggle = (i: number) => { const n = new Set(picked); if (n.has(i)) n.delete(i); else n.add(i); setChoice(n); };
  const copy = (text: string, what: string) => navigator.clipboard?.writeText(text).then(() => notify(`${what} copied`), () => notify('Copy failed — select and copy manually.', true));

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
        <div className="drawer-head">
          <div className="drawer-top">
            <div style={{ justifyItems: 'start' }}>
              <Badge tone={d.tone}>{d.label}</Badge>
              <h2 id="drawer-title">{t.name}</h2>
            </div>
            <button className="ibtn" onClick={onClose} aria-label="Close details"><X size={18} /></button>
          </div>
          {t.status !== 'complete' && (
            <>
              <div className="big-progress"><strong>{d.percent === null ? '—' : `${d.percent.toFixed(1)}%`}</strong><span className="muted num">{d.bytesLabel}</span></div>
              <Progress percent={d.percent} tone={d.tone} label="Progress" large />
            </>
          )}
          {t.error && <div className="alert">{t.error}</div>}
          {d.hint && t.status !== 'complete' && !t.error && <p className="row-hint" style={{ margin: 0 }}>{d.hint}</p>}
        </div>
        <div className="drawer-body">
          <div className="stats">
            <div className="stat"><span>Down</span><strong>{t.status === 'active' ? formatRate(t.speed) : '—'}</strong></div>
            <div className="stat"><span>Up</span><strong>{t.status === 'active' && t.kind !== 'http' ? formatRate(t.upload_speed) : '—'}</strong></div>
            <div className="stat"><span>Time left</span><strong>{d.etaLabel}</strong></div>
            <div className="stat"><span>Size</span><strong>{t.total ? formatBytes(t.total) : '—'}</strong></div>
            <div className="stat"><span>{t.kind === 'http' ? 'Connections' : 'Peers / seeds'}</span><strong>{t.kind === 'http' ? (t.status === 'active' ? t.connections ?? 0 : '—') : `${t.peers ?? 0} / ${t.seeders ?? 0}`}</strong></div>
            <div className="stat"><span>Added</span><strong>{relTime(t.created_at)}</strong></div>
          </div>
          <div className="tabs" role="tablist">
            {(['files', ...(t.kind !== 'http' ? ['peers'] : []), 'info'] as const).map(k => (
              <button key={k} role="tab" className="tab" aria-selected={tab === k} onClick={() => setTab(k as typeof tab)}>
                {k === 'files' ? `Files${files.length ? ` · ${files.length}` : ''}` : k === 'peers' ? `Peers${details?.peers.length ? ` · ${details.peers.length}` : ''}` : 'Info'}
              </button>
            ))}
          </div>
          {tab === 'files' && (
            files.length ? (
              <>
                {canSelect && <div className="option-row"><span className="muted" style={{ fontSize: 12.5 }}>{picked.size} of {files.length} selected · <span className="num">{formatBytes(pickedSize)}</span></span>
                  <span style={{ display: 'flex', gap: 4 }}>
                    <button className="btn btn-quiet" onClick={() => setChoice(new Set(files.map(f => f.index)))}>All</button>
                    <button className="btn btn-quiet" onClick={() => setChoice(new Set())}>None</button>
                  </span></div>}
                <div className="file-list">
                  {files.map(f => {
                    const pct = f.size ? Math.min(100, f.completed / f.size * 100) : 100;
                    return (
                      <label className="file-item" key={f.index}>
                        {canSelect ? <input type="checkbox" className="check" checked={picked.has(f.index)} onChange={() => toggle(f.index)} aria-label={`Download ${f.name}`} /> : <span />}
                        <span className="name">
                          <span>{f.name}</span>
                          {t.status !== 'complete' && f.selected && <Progress percent={pct} tone={d.tone === 'paused' ? 'paused' : 'active'} label={`${f.name} progress`} />}
                        </span>
                        <small>{t.status !== 'complete' && f.selected ? `${pct.toFixed(0)}% · ` : ''}{formatBytes(f.size)}</small>
                      </label>
                    );
                  })}
                </div>
              </>
            ) : <p className="muted" style={{ margin: 0 }}>{t.metadata_pending ? 'The file list appears once the torrent’s metadata arrives.' : t.kind === 'http' ? 'One file — it appears in Library when finished.' : 'No files to show yet.'}</p>
          )}
          {tab === 'peers' && (
            details?.peers.length ? (
              <div className="file-list">
                {details.peers.map(p => (
                  <div className="peer" key={p.address}>
                    <span><b>{p.client}{p.seeder ? ' · seed' : ''}</b><small>{p.address}</small></span>
                    <small style={{ textAlign: 'right' }}>{Math.round(p.progress * 100)}%</small>
                    <small style={{ textAlign: 'right', color: 'var(--text)' }}>{formatRate(p.down)}</small>
                  </div>
                ))}
              </div>
            ) : <p className="muted" style={{ margin: 0 }}>{t.status === 'active' ? 'Looking for peers through trackers, DHT and peer exchange…' : 'Peers are shown while the torrent is downloading.'}</p>
          )}
          {tab === 'info' && (
            <dl className="kv">
              <div><dt>Type</dt><dd>{t.kind === 'http' ? 'Direct link' : t.kind === 'magnet' ? 'Magnet' : 'Torrent file'}</dd><span /></div>
              {details?.link && <div><dt>{t.kind === 'http' ? 'Source' : 'Magnet'}</dt><dd style={{ display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{details.link}</dd><button className="ibtn" aria-label="Copy link" onClick={() => copy(details.link, 'Link')}><Copy size={15} /></button></div>}
              {details?.infoHash && <div><dt>Info hash</dt><dd>{details.infoHash}</dd><button className="ibtn" aria-label="Copy info hash" onClick={() => copy(details.infoHash!, 'Info hash')}><Copy size={15} /></button></div>}
              {!!details?.pieces && <div><dt>Pieces</dt><dd>{details.pieces.toLocaleString()}</dd><span /></div>}
              <div><dt>Added</dt><dd>{new Date(t.created_at).toLocaleString()}</dd><span /></div>
              {t.completed_at && <div><dt>Finished</dt><dd>{new Date(t.completed_at).toLocaleString()}</dd><span /></div>}
            </dl>
          )}
        </div>
        <div className="drawer-foot">
          {selectionChanged && picked.size > 0 && (
            <button className="btn btn-primary" onClick={async () => { if (await act(t, 'select', { indices: [...picked].sort((a, b) => a - b), start: t.awaiting_selection === 1 || t.status !== 'paused' })) setChoice(null); }}>
              <Play size={15} />{t.awaiting_selection === 1 ? `Download ${picked.size} file${picked.size > 1 ? 's' : ''}` : 'Save selection'}
            </button>
          )}
          {primary && primary.action !== 'choose' && !selectionChanged && (
            <button className={primary.action === 'pause' ? 'btn btn-ghost' : 'btn btn-primary'} onClick={() => void act(t, primary.action)}>
              {primary.action === 'pause' ? <Pause size={15} /> : primary.action === 'retry' ? <RotateCcw size={15} /> : <Play size={15} />}{primary.label}
            </button>
          )}
          {t.status === 'complete' && <button className="btn btn-primary" onClick={() => void act(t, 'open')}><FolderOpen size={15} />Open files</button>}
          {t.status === 'complete' && <a className="btn btn-ghost" href={`/api/zip/${t.id}`}><Archive size={15} />ZIP</a>}
          {t.status === 'queued' && <button className="btn btn-ghost" onClick={() => void act(t, 'prioritize')}><ArrowUp size={15} />Download next</button>}
          <span className="grow" />
          <button className="ibtn" aria-label="Rename" title="Rename" onClick={() => onMenu(t, 'rename')}><Pencil size={16} /></button>
          <button className="ibtn" aria-label="Move to folder" title="Move to folder" onClick={() => onMenu(t, 'move')}><FolderInput size={16} /></button>
          <button className="ibtn danger" aria-label="Delete" title="Delete" onClick={() => onMenu(t, 'delete')}><Trash2 size={16} /></button>
        </div>
      </aside>
    </>
  );
}
