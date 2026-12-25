'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowDownToLine, ArrowUp, CircleAlert, Clock3, Folder, FolderPlus, HardDrive, Inbox, Library as LibraryIcon, LoaderCircle, Pause, Play, Plus, Search, Settings, Trash2, X, CheckCheck } from 'lucide-react';
import { api, ApiError, formatBytes, formatRate, looksLikeSource, type State, type Transfer } from './lib';
import { Dialog, Logo, Sparkline } from './parts';
import { TransferRow, DetailDrawer, type Act } from './Transfers';
import { AddDialog } from './AddDialog';
import { Library } from './Library';
import { SettingsView } from './SettingsView';

type View = 'transfers' | 'library' | 'settings';
type Filter = 'all' | 'active' | 'queued' | 'paused' | 'complete' | 'error';
type Sort = 'added' | 'name' | 'progress' | 'speed' | 'size';
const filters: [Filter, string, (t: Transfer) => boolean][] = [
  ['all', 'All', () => true],
  ['active', 'Downloading', t => t.status === 'active'],
  ['queued', 'Queued', t => t.status === 'queued'],
  ['paused', 'Paused', t => t.status === 'paused' || t.status === 'cancelled'],
  ['complete', 'Completed', t => t.status === 'complete'],
  ['error', 'Failed', t => t.status === 'error'],
];
const filterIcon: Record<Filter, typeof Inbox> = { all: Inbox, active: ArrowDown, queued: Clock3, paused: Pause, complete: CheckCheck, error: CircleAlert };

type Toast = { id: number; message: string; error?: boolean };

export default function App() {
  const [state, setState] = useState<State | null>(null);
  const [auth, setAuth] = useState<'loading' | 'login' | 'in'>('loading');
  const [offline, setOffline] = useState(false);
  const [view, setViewRaw] = useState<View>('transfers');
  const [filter, setFilter] = useState<Filter>('all');
  const [folder, setFolder] = useState('all');
  const [sort, setSort] = useState<Sort>('added');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);      // details drawer
  const [libraryId, setLibraryId] = useState<string | null>(null); // library folder
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState<{ text?: string; file?: File | null } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [confirmBox, setConfirmBox] = useState<{ title: string; message: string; action: string; run: () => Promise<unknown> } | null>(null);
  const [editor, setEditor] = useState<{ title: string; value: string; run: (v: string) => Promise<unknown> } | null>(null);
  const [mover, setMover] = useState<Transfer | null>(null);
  const [theme, setThemeRaw] = useState('system');
  const searchRef = useRef<HTMLInputElement>(null);
  const statuses = useRef<Map<string, string> | null>(null);

  const notify = useCallback((message: string, error = false) => {
    const id = Date.now() + Math.random();
    setToasts(t => [...t.slice(-2), { id, message, error }]);
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), error ? 6000 : 3200);
  }, []);

  // ── Live state: SSE first, polling fallback ───────────────────────────────
  const receive = useCallback((s: State) => {
    // Completion notifications for downloads that finish while Harbor is open.
    const prev = statuses.current;
    if (prev) for (const t of s.transfers) {
      if (t.status === 'complete' && prev.get(t.id) && prev.get(t.id) !== 'complete') {
        notify(`Finished: ${t.name}`);
        try { if (document.hidden && 'Notification' in window && Notification.permission === 'granted') new Notification('Download finished', { body: t.name, icon: '/icon-192.png' }); } catch { /* optional */ }
      }
    }
    statuses.current = new Map(s.transfers.map(t => [t.id, t.status]));
    setState(s); setAuth('in'); setOffline(false);
  }, [notify]);
  const refresh = useCallback(async () => {
    try { receive(await api<State>('/api/state')); }
    catch (e) { if (e instanceof ApiError && e.status === 401) setAuth('login'); else setOffline(true); }
  }, [receive]);
  useEffect(() => {
    if (auth === 'login') return;
    let source: EventSource | null = null, poll: ReturnType<typeof setInterval> | undefined, closed = false;
    const connect = () => {
      if (closed) return; // signed in or out while the first request was running
      source = new EventSource('/api/events');
      source.addEventListener('state', e => receive(JSON.parse((e as MessageEvent).data)));
      source.onerror = () => {
        source?.close(); source = null;
        if (closed) return;
        void refresh();
        if (!poll) poll = setInterval(() => { if (!document.hidden) void refresh(); }, 2500);
        setTimeout(() => { if (!closed && !source) { clearInterval(poll); poll = undefined; connect(); } }, 5000);
      };
    };
    void refresh().then(connect);
    return () => { closed = true; source?.close(); clearInterval(poll); };
  }, [auth, refresh, receive]);

  // ── URL routing (shareable, back button works) ────────────────────────────
  useEffect(() => {
    const read = () => { const p = new URLSearchParams(location.search); const v = p.get('view') as View; setViewRaw(['library', 'settings'].includes(v) ? v : 'transfers'); setLibraryId(p.get('id')); };
    read(); window.addEventListener('popstate', read); return () => window.removeEventListener('popstate', read);
  }, []);
  const go = useCallback((v: View, id: string | null = null) => {
    setViewRaw(v); setLibraryId(id); setOpenId(null); setChecked(new Set());
    const url = v === 'transfers' ? '/' : `/?view=${v}${id ? `&id=${id}` : ''}`;
    if (location.pathname + location.search !== url) history.pushState(null, '', url);
    window.scrollTo({ top: 0 });
  }, []);

  // ── Theme ──────────────────────────────────────────────────────────────────
  useEffect(() => { try { setThemeRaw(localStorage.getItem('harbor-theme') || 'system'); } catch { /* private mode */ } }, []);
  const setTheme = (t: string) => {
    setThemeRaw(t);
    try { localStorage.setItem('harbor-theme', t); } catch { /* ignore */ }
    if (t === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  };

  // ── Title shows live speed ─────────────────────────────────────────────────
  useEffect(() => {
    const down = state?.speed.down || 0;
    document.title = down > 0 ? `↓ ${formatRate(down)} · Harbor` : 'Harbor';
  }, [state?.speed.down]);

  // ── Keyboard, paste and drag-and-drop ──────────────────────────────────────
  useEffect(() => {
    if (auth !== 'in') return;
    const typing = (e: Event) => { const el = e.target; return (el instanceof Element && el.closest('input, textarea, select, [contenteditable]')) || document.querySelector('dialog[open]'); };
    const key = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'n' || e.key === 'a') { e.preventDefault(); setAdding({}); }
      else if (e.key === '/') { e.preventDefault(); searchRef.current?.focus(); }
      else if (e.key === '1') go('transfers'); else if (e.key === '2') go('library'); else if (e.key === '3') go('settings');
    };
    const paste = (e: ClipboardEvent) => {
      if (typing(e)) return;
      const text = e.clipboardData?.getData('text') || '';
      if (looksLikeSource(text)) { e.preventDefault(); setAdding({ text: text.trim() }); }
    };
    let depth = 0;
    const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types || [])].includes('Files');
    const enter = (e: DragEvent) => { if (hasFiles(e)) { depth++; setDragging(true); } };
    const leave = (e: DragEvent) => { if (hasFiles(e) && --depth <= 0) { depth = 0; setDragging(false); } };
    const over = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault(); };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); depth = 0; setDragging(false);
      const file = [...(e.dataTransfer?.files || [])].find(f => /\.torrent$/i.test(f.name));
      if (file) setAdding({ file }); else notify('Drop a .torrent file to add it.', true);
    };
    document.addEventListener('keydown', key); document.addEventListener('paste', paste);
    document.addEventListener('dragenter', enter); document.addEventListener('dragleave', leave); document.addEventListener('dragover', over); document.addEventListener('drop', drop);
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('paste', paste); document.removeEventListener('dragenter', enter); document.removeEventListener('dragleave', leave); document.removeEventListener('dragover', over); document.removeEventListener('drop', drop); };
  }, [auth, go, notify]);

  // ── Actions ────────────────────────────────────────────────────────────────
  const act: Act = useCallback(async (t, action, extra = {}) => {
    if (action === 'open') { go('library', t.id); return true; }
    try {
      await api(`/api/transfers/${t.id}`, { action, ...extra });
      if (action === 'prioritize') notify('Moved to the front of the queue');
      if (action === 'select') notify(extra.start ? 'Downloading the selected files' : 'Selection saved');
      void refresh();
      return true;
    } catch (e: any) { notify(e.message, true); return false; }
  }, [go, notify, refresh]);
  const bulk = async (action: 'pause' | 'resume' | 'delete', ids?: string[]) => {
    try {
      const r = await api<{ count: number }>('/api/transfers/bulk', { action, ids });
      notify(r.count ? `${action === 'pause' ? 'Paused' : action === 'resume' ? 'Resumed' : 'Deleted'} ${r.count} download${r.count === 1 ? '' : 's'}` : 'Nothing to change');
      setChecked(new Set()); void refresh();
    } catch (e: any) { notify(e.message, true); }
  };
  const menu = (t: Transfer, kind: 'rename' | 'move' | 'delete') => {
    if (kind === 'rename') setEditor({ title: 'Rename download', value: t.name, run: name => api(`/api/transfers/${t.id}`, { action: 'rename', name }) });
    if (kind === 'move') setMover(t);
    if (kind === 'delete') setConfirmBox({ title: 'Delete this download?', message: `“${t.name}” and its downloaded data will be permanently removed from your Mac.`, action: 'Delete', run: async () => { await api(`/api/transfers/${t.id}`, { action: 'delete' }); if (openId === t.id) setOpenId(null); if (libraryId === t.id) go('library'); } });
  };
  const signOut = async () => { await api('/api/logout', {}).catch(() => {}); setState(null); setAuth('login'); };
  const askNotifications = () => { try { if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission(); } catch { /* optional */ } };

  // ── Derived lists ──────────────────────────────────────────────────────────
  const all = state?.transfers || [];
  const counts = useMemo(() => Object.fromEntries(filters.map(([k, , f]) => [k, all.filter(f).length])) as Record<Filter, number>, [all]);
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const f = filters.find(([k]) => k === filter)![2];
    const list = all.filter(t => f(t) && (folder === 'all' || (folder === 'none' ? !t.folder_id : t.folder_id === folder)) && (!q || t.name.toLowerCase().includes(q)));
    const pct = (t: Transfer) => t.status === 'complete' ? 1 : t.total ? t.completed / t.total : 0;
    const by: Record<Sort, (a: Transfer, b: Transfer) => number> = {
      added: (a, b) => b.created_at.localeCompare(a.created_at), name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }),
      progress: (a, b) => pct(b) - pct(a), speed: (a, b) => b.speed - a.speed, size: (a, b) => b.total - a.total,
    };
    // Running work floats to the top in the default view.
    const rank = (t: Transfer) => sort !== 'added' ? 0 : t.status === 'active' ? 0 : t.status === 'queued' ? 1 : t.status === 'paused' || t.status === 'error' ? 2 : 3;
    return list.sort((a, b) => rank(a) - rank(b) || by[sort](a, b));
  }, [all, filter, folder, search, sort]);
  const open = all.find(t => t.id === openId) || null;
  useEffect(() => { if (openId && state && !open) setOpenId(null); }, [openId, open, state]);
  const running = counts.active + counts.queued;
  const resumable = all.filter(t => ['paused', 'error'].includes(t.status) && !t.awaiting_selection).length;

  if (auth === 'loading') return <main className="boot" aria-busy="true"><Logo size={40} /></main>;
  if (auth === 'login') return <Login onDone={() => { setAuth('loading'); void refresh(); }} />;
  if (!state) return <main className="boot"><Logo size={40} /></main>;

  const title = view === 'library' ? 'Library' : view === 'settings' ? 'Settings' : filters.find(([k]) => k === filter)![1];
  const diskUsed = state.disk.total - state.disk.free;
  const folderCount = (id: string) => all.filter(t => t.folder_id === id).length;

  return (
    <div className="shell">
      <aside className="side" aria-label="Sidebar">
        <a className="brand" href="/" onClick={e => { e.preventDefault(); go('transfers'); setFilter('all'); }}><Logo />Harbor</a>
        <button className="btn btn-primary btn-block" onClick={() => { setAdding({}); askNotifications(); }}><Plus size={16} />Add download<span className="grow" style={{ flex: 1 }} /><kbd>N</kbd></button>
        <nav className="side-group" aria-label="Transfers">
          <div className="side-label">Transfers</div>
          {filters.map(([k, label]) => {
            const Icon = filterIcon[k];
            return (
              <button key={k} className="nav" aria-current={view === 'transfers' && filter === k ? 'page' : undefined} onClick={() => { go('transfers'); setFilter(k); }}>
                <Icon size={16} />{label}<span className="count">{counts[k] || ''}</span>
              </button>
            );
          })}
        </nav>
        <nav className="side-group" aria-label="Library">
          <div className="side-label">Library<button className="ibtn" style={{ width: 22, height: 22 }} aria-label="New folder" title="New folder" onClick={() => setEditor({ title: 'New folder', value: '', run: name => api('/api/folders', { name }) })}><FolderPlus size={14} /></button></div>
          <button className="nav" aria-current={view === 'library' && folder === 'all' ? 'page' : undefined} onClick={() => { setFolder('all'); go('library'); }}><LibraryIcon size={16} />All files<span className="count">{counts.complete || ''}</span></button>
          {state.folders.map(f => (
            <button key={f.id} className="nav" aria-current={folder === f.id && view !== 'settings' ? 'page' : undefined} onClick={() => setFolder(f.id)}
              onContextMenu={e => { e.preventDefault(); setEditor({ title: 'Rename folder', value: f.name, run: name => api(`/api/folders/${f.id}`, { action: 'rename', name }) }); }}>
              <Folder size={16} /><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span><span className="count">{folderCount(f.id) || ''}</span>
            </button>
          ))}
        </nav>
        <div className="side-foot">
          <div className="meter-card" aria-label="Throughput">
            <div className="meter-row"><span><ArrowDown size={12} style={{ verticalAlign: -1, color: 'var(--accent)' }} /> <strong className="num">{formatRate(state.speed.down)}</strong></span><span className="num"><ArrowUp size={12} style={{ verticalAlign: -1 }} /> {formatRate(state.speed.up)}</span></div>
            <Sparkline down={state.history.down} up={state.history.up} />
            <div className="meter-row"><span><HardDrive size={12} style={{ verticalAlign: -1 }} /> <span className="num">{formatBytes(state.disk.free)}</span> free</span><span className="num">{state.disk.total ? Math.round(diskUsed / state.disk.total * 100) : 0}%</span></div>
            <div className="bar"><i style={{ width: `${state.disk.total ? diskUsed / state.disk.total * 100 : 0}%` }} /></div>
          </div>
          <button className="nav" aria-current={view === 'settings' ? 'page' : undefined} onClick={() => go('settings')}><Settings size={16} />Settings</button>
          <div className="status-line" role="status"><span className={`pulse${state.engine.ready && !offline ? '' : ' off'}`} />{offline ? 'Can’t reach your Mac' : state.engine.ready ? 'Engine connected' : state.engine.message}</div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <a className="mobile-only" href="/" onClick={e => { e.preventDefault(); go('transfers'); }} aria-label="Harbor home"><Logo size={28} /></a>
          <h1>{title}{view === 'transfers' && <small>{visible.length}</small>}</h1>
          <span className="grow" />
          {view !== 'settings' && (
            <label className="search desktop-only">
              <Search size={15} />
              <input ref={searchRef} className="input" placeholder={view === 'library' ? 'Search files' : 'Search downloads'} value={search} onChange={e => setSearch(e.target.value)} aria-label="Search" />
              {search ? <button className="ibtn" style={{ position: 'absolute', right: 2, width: 28, height: 28 }} aria-label="Clear search" onClick={() => setSearch('')}><X size={14} /></button> : <kbd>/</kbd>}
            </label>
          )}
          {view === 'transfers' && (
            <span className="desktop-only" style={{ display: 'inline-flex', gap: 6 }}>
              <select className="input" style={{ height: 34, width: 'auto', background: 'var(--surface)' }} value={sort} onChange={e => setSort(e.target.value as Sort)} aria-label="Sort by">
                <option value="added">Newest first</option><option value="name">Name</option><option value="progress">Progress</option><option value="speed">Speed</option><option value="size">Size</option>
              </select>
              <button className="ibtn solid" style={{ width: 34, height: 34 }} disabled={!running} onClick={() => void bulk('pause')} aria-label="Pause all" title="Pause all"><Pause size={15} /></button>
              <button className="ibtn solid" style={{ width: 34, height: 34 }} disabled={!resumable} onClick={() => void bulk('resume')} aria-label="Resume all" title="Resume all"><Play size={15} /></button>
            </span>
          )}
          <span className="speed-pill num" aria-label="Current speed"><span className="down">↓ {formatRate(state.speed.down)}</span><span className="up">↑ {formatRate(state.speed.up)}</span></span>
        </header>

        <main className="content">
          {offline && <div className="alert" role="alert">Can’t reach Harbor on your Mac. Check it’s awake and running — this page reconnects automatically.</div>}
          {!state.engine.ready && !offline && <div className="alert info" role="status"><LoaderCircle size={16} className="spin" />{state.engine.message}</div>}

          {view === 'transfers' && (
            <>
              <div className="toolbar mobile-only">
                <div className="chips" role="group" aria-label="Filter">
                  {filters.map(([k, label]) => <button key={k} className="chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>{label}{counts[k] ? <span className="num">{counts[k]}</span> : null}</button>)}
                </div>
                <label className="search" style={{ flex: 1, minWidth: 0 }}>
                  <Search size={15} /><input className="input" placeholder="Search downloads" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search downloads" />
                </label>
                <button className="ibtn solid" style={{ width: 40, height: 40 }} disabled={!running} onClick={() => void bulk('pause')} aria-label="Pause all"><Pause size={16} /></button>
                <button className="ibtn solid" style={{ width: 40, height: 40 }} disabled={!resumable} onClick={() => void bulk('resume')} aria-label="Resume all"><Play size={16} /></button>
              </div>
              {visible.length ? (
                <div className={`list${checked.size ? ' selecting' : ''}`} aria-label="Downloads">
                  <div className="list-head" aria-hidden="true">
                    <input type="checkbox" className="check" checked={checked.size > 0 && visible.every(t => checked.has(t.id))} onChange={e => setChecked(e.target.checked ? new Set(visible.map(t => t.id)) : new Set())} aria-label="Select all" tabIndex={-1} />
                    <span>Name</span><span>Speed</span><span>Time left</span><span>Peers</span><span />
                  </div>
                  {visible.map(t => (
                    <TransferRow key={t.id} t={t} selected={openId === t.id} checked={checked.has(t.id)} folders={state.folders} act={act} onMenu={menu}
                      onOpen={() => setOpenId(t.id)} onCheck={v => setChecked(s => { const n = new Set(s); if (v) n.add(t.id); else n.delete(t.id); return n; })} />
                  ))}
                </div>
              ) : (
                <div className="empty">
                  <Logo size={44} />
                  <h2>{all.length ? 'Nothing here' : 'Add your first download'}</h2>
                  <p>{all.length ? 'No downloads match this filter or search.' : 'Paste a magnet or link anywhere on this page, drop in a .torrent file, or press N. No size limits — only your disk.'}</p>
                  {!all.length && <button className="btn btn-primary" onClick={() => setAdding({})}><Plus size={15} />Add download</button>}
                </div>
              )}
            </>
          )}

          {view === 'library' && (
            <>
              {!libraryId && state.folders.length > 0 && (
                <div className="chips" role="group" aria-label="Folder">
                  {[{ id: 'all', name: 'All' }, { id: 'none', name: 'Unsorted' }, ...state.folders].map(f => <button key={f.id} className="chip" aria-pressed={folder === f.id} onClick={() => setFolder(f.id)}>{f.name}</button>)}
                  <button className="chip" onClick={() => setEditor({ title: 'New folder', value: '', run: name => api('/api/folders', { name }) })}><FolderPlus size={13} />New</button>
                </div>
              )}
              {!libraryId && <label className="search mobile-only" style={{ width: '100%' }}><Search size={15} /><input className="input" placeholder="Search files" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search files" /></label>}
              <Library state={state} openId={libraryId} setOpenId={id => go('library', id)} search={search} folder={folder} onMenu={menu} notify={notify}
                confirm={(title, message, run) => setConfirmBox({ title, message, action: 'Delete', run })}
                rename={(title, value, run) => setEditor({ title, value, run })} />
            </>
          )}

          {view === 'settings' && <SettingsView state={state} notify={notify} signOut={() => void signOut()} theme={theme} setTheme={setTheme} />}
        </main>
      </div>

      <nav className="tabbar mobile-only" aria-label="Sections">
        <button aria-current={view === 'transfers' ? 'page' : undefined} onClick={() => go('transfers')}><ArrowDownToLine size={21} />Transfers</button>
        <button aria-current={view === 'library' ? 'page' : undefined} onClick={() => go('library')}><LibraryIcon size={21} />Library</button>
        <button aria-current={view === 'settings' ? 'page' : undefined} onClick={() => go('settings')}><Settings size={21} />Settings</button>
      </nav>
      {view !== 'settings' && <button className="fab mobile-only" aria-label="Add download" onClick={() => { setAdding({}); askNotifications(); }}><Plus size={26} /></button>}

      {checked.size > 0 && (
        <div className="bulkbar" role="toolbar" aria-label="Selected downloads">
          <span>{checked.size} selected</span>
          <button className="btn btn-quiet" onClick={() => void bulk('pause', [...checked])}><Pause size={14} />Pause</button>
          <button className="btn btn-quiet" onClick={() => void bulk('resume', [...checked])}><Play size={14} />Resume</button>
          <button className="btn btn-quiet" style={{ color: 'var(--danger)' }} onClick={() => setConfirmBox({ title: `Delete ${checked.size} downloads?`, message: 'They and their downloaded data will be permanently removed from your Mac.', action: 'Delete all', run: () => bulk('delete', [...checked]) })}><Trash2 size={14} />Delete</button>
          <button className="ibtn" aria-label="Clear selection" onClick={() => setChecked(new Set())}><X size={16} /></button>
        </div>
      )}

      {open && <DetailDrawer t={open} onClose={() => setOpenId(null)} act={act} onMenu={menu} notify={notify} />}
      {adding && <AddDialog initial={adding.text} initialFile={adding.file} folders={state.folders} onClose={() => setAdding(null)} onAdded={(m, warnings) => { notify(m); warnings?.forEach(w => notify(w, true)); setFilter('all'); if (view !== 'transfers') go('transfers'); void refresh(); }} />}
      {editor && <EditDialog {...editor} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); notify('Saved'); void refresh(); }} />}
      {confirmBox && <ConfirmDialog {...confirmBox} onClose={() => setConfirmBox(null)} onDone={() => { setConfirmBox(null); void refresh(); }} />}
      {mover && (
        <Dialog title="Move to folder" onClose={() => setMover(null)}>
          <div className="dialog-body" style={{ gap: 6 }}>
            {[{ id: '', name: 'Unsorted' }, ...state.folders].map(f => (
              <button key={f.id} className="nav" aria-current={(mover.folder_id || '') === f.id ? 'page' : undefined} onClick={async () => { if (await act(mover, 'move', { folderId: f.id })) { setMover(null); notify(`Moved to ${f.name}`); } }}><Folder size={16} />{f.name}</button>
            ))}
            <button className="nav" onClick={() => { setMover(null); setEditor({ title: 'New folder', value: '', run: name => api('/api/folders', { name }) }); }}><FolderPlus size={16} />New folder…</button>
          </div>
        </Dialog>
      )}
      {dragging && <div className="drag-overlay">Drop .torrent to add</div>}
      <div className="toasts" aria-live="polite">{toasts.map(t => <div key={t.id} className={`toast${t.error ? ' error' : ''}`} role={t.error ? 'alert' : 'status'}>{t.message}</div>)}</div>
    </div>
  );
}

function EditDialog({ title, value, run, onClose, onSaved }: { title: string; value: string; run: (v: string) => Promise<unknown>; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState(value);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={title} onClose={onClose} foot={<><button className="btn btn-quiet" onClick={onClose}>Cancel</button><button className="btn btn-primary" form="edit-form" disabled={busy || !v.trim()}>Save</button></>}>
      <form id="edit-form" className="dialog-body" onSubmit={async e => { e.preventDefault(); setBusy(true); setError(''); try { await run(v.trim()); onSaved(); } catch (err: any) { setError(err.message); } finally { setBusy(false); } }}>
        {error && <div className="alert" role="alert">{error}</div>}
        <label className="field"><span>Name</span><input className="input" data-autofocus value={v} maxLength={240} onChange={e => setV(e.target.value)} onFocus={e => { const dot = e.target.value.lastIndexOf('.'); e.target.setSelectionRange(0, dot > 0 ? dot : e.target.value.length); }} /></label>
      </form>
    </Dialog>
  );
}

function ConfirmDialog({ title, message, action, run, onClose, onDone }: { title: string; message: string; action: string; run: () => Promise<unknown>; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Dialog title={title} onClose={onClose} foot={<><button className="btn btn-quiet" onClick={onClose}>Keep</button><button className="btn btn-danger" disabled={busy} onClick={async () => { setBusy(true); try { await run(); onDone(); } catch (e: any) { setError(e.message); setBusy(false); } }}>{busy && <LoaderCircle size={14} className="spin" />}{action}</button></>}>
      <div className="dialog-body">{error && <div className="alert" role="alert">{error}</div>}<p style={{ margin: 0 }} className="muted">{message}</p></div>
    </Dialog>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <main className="login">
      <div className="login-card">
        <header>
          <Logo size={48} />
          <h1>Sign in to Harbor</h1>
          <p>Enter the access key from <code>data/access-key.txt</code> in the Harbor folder on your Mac.</p>
        </header>
        <form onSubmit={async e => { e.preventDefault(); setBusy(true); setError(''); try { await api('/api/login', { key: key.trim() }); onDone(); } catch (err: any) { setError(err.message); } finally { setBusy(false); } }}>
          {error && <div className="alert" role="alert">{error}</div>}
          <label className="field"><span>Access key</span><input className="input" type="password" autoFocus autoComplete="current-password" value={key} onChange={e => setKey(e.target.value)} required /></label>
          <button className="btn btn-primary btn-block" disabled={busy || !key.trim()}>{busy ? <LoaderCircle size={16} className="spin" /> : 'Sign in'}</button>
        </form>
        <p className="login-foot"><span className="pulse" />Runs on your Mac · no caps · no subscription</p>
      </div>
    </main>
  );
}
