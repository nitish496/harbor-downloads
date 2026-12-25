'use client';
import { useRef, useState } from 'react';
import { ClipboardPaste, FileUp, LoaderCircle, Plus } from 'lucide-react';
import { api, describeSources, fileToBase64, type State } from './lib';
import { Dialog } from './parts';

export function AddDialog({ initial = '', initialFile, folders, onClose, onAdded }: {
  initial?: string; initialFile?: File | null; folders: State['folders']; onClose: () => void; onAdded: (message: string, warnings?: string[]) => void;
}) {
  const [text, setText] = useState(initial);
  const [file, setFile] = useState<File | null>(initialFile || null);
  const [chooseFiles, setChooseFiles] = useState(false);
  const [folderId, setFolderId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const summary = file ? `${file.name}` : describeSources(text);
  const canChoose = !!file || /magnet:\?/i.test(text);

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (busy) return; // ⌘Enter skips the disabled button
    setBusy(true); setError('');
    try {
      if (file) {
        if (file.size > 4 * 1024 * 1024) throw new Error('That .torrent file is over 4 MB, which isn’t a valid torrent. (Downloads themselves have no size limit.)');
        await api('/api/torrent', { base64: await fileToBase64(file), name: file.name, chooseFiles, folderId: folderId || null });
        onAdded(chooseFiles ? 'Torrent added — choose its files to start' : 'Torrent added');
      } else {
        const r = await api<{ ids: string[]; errors: string[] }>('/api/transfers', { source: text, chooseFiles, folderId: folderId || null });
        onAdded(r.ids.length > 1 ? `${r.ids.length} downloads added` : 'Download added', r.errors);
      }
      onClose();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }
  async function paste() {
    try { const v = await navigator.clipboard.readText(); if (v) { setText(v.trim()); setFile(null); } }
    catch { setError('Clipboard access was blocked — paste with ⌘V / Ctrl+V instead.'); }
  }

  return (
    <Dialog title="Add download" onClose={onClose} foot={<>
      <span className="detect grow">{summary}</span>
      <button className="btn btn-quiet" type="button" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" form="add-form" disabled={busy || (!file && !text.trim())}>
        {busy ? <LoaderCircle size={15} className="spin" /> : <Plus size={15} />}Add
      </button>
    </>}>
      <form id="add-form" className="dialog-body" onSubmit={submit}>
        {error && <div className="alert" role="alert">{error}</div>}
        {!file && (
          <label className="field">
            <span>Magnet links or direct download URLs — one per line</span>
            <textarea className="input" data-autofocus value={text} placeholder={'magnet:?xt=urn:btih:…\nhttps://example.com/file.iso'} onChange={e => setText(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit(); }} aria-label="Download links" spellCheck={false} />
          </label>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {!file && <button type="button" className="btn btn-ghost" onClick={paste}><ClipboardPaste size={15} />Paste</button>}
          <button type="button" className="dropzone" style={{ flex: 1, minWidth: 200 }} onClick={() => picker.current?.click()}>
            <FileUp size={18} />{file ? <span><b>{file.name}</b><br /><span className="faint">Tap to choose a different file</span></span> : <span>Choose a .torrent file<br /><span className="faint">or drop it anywhere in Harbor</span></span>}
          </button>
          <input ref={picker} type="file" accept=".torrent,application/x-bittorrent" className="sr-only" aria-label="Torrent file" onChange={e => { const f = e.target.files?.[0]; if (f) { setFile(f); setText(''); } e.target.value = ''; }} />
          {file && <button type="button" className="btn btn-quiet" onClick={() => setFile(null)}>Use a link instead</button>}
        </div>
        <div className="option-row">
          <div><b style={{ fontWeight: 560 }}>Choose files before downloading</b><p>{canChoose ? 'Harbor fetches the file list first, then waits for you to pick.' : 'For torrents and magnets.'}</p></div>
          <label className="switch"><input type="checkbox" checked={chooseFiles && canChoose} disabled={!canChoose} onChange={e => setChooseFiles(e.target.checked)} aria-label="Choose files before downloading" /><i /></label>
        </div>
        {folders.length > 0 && (
          <label className="field"><span>Folder</span>
            <select className="input" value={folderId} onChange={e => setFolderId(e.target.value)}>
              <option value="">Unsorted</option>
              {folders.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </label>
        )}
      </form>
    </Dialog>
  );
}
