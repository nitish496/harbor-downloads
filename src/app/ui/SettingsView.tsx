'use client';
import { useEffect, useState } from 'react';
import { Copy, LogOut, Minus, Plus, Smartphone } from 'lucide-react';
import { api, formatBytes, type Settings, type State } from './lib';

const MB = 1024 * 1024;
const presets = [0, 1, 5, 10, 25, 50];

function Limit({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {presets.map(p => <button key={p} aria-pressed={value === p * MB} onClick={() => onChange(p * MB)}>{p ? `${p} MB/s` : 'Unlimited'}</button>)}
    </div>
  );
}
function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (v: number) => void; label: string }) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button aria-label={`Decrease ${label}`} disabled={value <= min} onClick={() => onChange(value - 1)}><Minus size={14} /></button>
      <output aria-live="polite">{value}</output>
      <button aria-label={`Increase ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)}><Plus size={14} /></button>
    </div>
  );
}

export function SettingsView({ state, notify, signOut, theme, setTheme }: { state: State; notify: (m: string, e?: boolean) => void; signOut: () => void; theme: string; setTheme: (t: string) => void }) {
  const [s, setS] = useState<Settings>(state.settings);
  const [url, setUrl] = useState(state.phoneUrls[0] || '');
  useEffect(() => { setS(state.settings); }, [state.settings]);
  useEffect(() => { if (!state.phoneUrls.includes(url)) setUrl(state.phoneUrls[0] || ''); }, [state.phoneUrls, url]);
  async function save(patch: Partial<Settings>) {
    const next = { ...s, ...patch };
    setS(next);
    try { setS(await api<Settings>('/api/settings', patch)); notify('Saved'); } catch (e: any) { notify(e.message, true); setS(state.settings); }
  }
  const used = state.disk.total - state.disk.free;
  return (
    <div className="settings">
      <section className="card">
        <div className="card-head"><h2>Speed</h2><p>Unlimited by default. Limits apply instantly to every running download.</p></div>
        <div className="set-row"><div><b>Download limit</b><p>Cap Harbor so it doesn’t saturate your connection.</p></div><Limit label="Download limit" value={s.downloadLimit} onChange={v => void save({ downloadLimit: v })} /></div>
        <div className="set-row"><div><b>Upload limit</b><p>Torrents upload while downloading; sharing back keeps peers sending to you.</p></div><Limit label="Upload limit" value={s.uploadLimit} onChange={v => void save({ uploadLimit: v })} /></div>
      </section>
      <section className="card">
        <div className="card-head"><h2>Queue</h2><p>How many downloads run at the same time. Extra items wait in order.</p></div>
        <div className="set-row"><div><b>Active torrents</b></div><Stepper label="active torrents" value={s.maxActiveTorrents} min={1} max={50} onChange={v => void save({ maxActiveTorrents: v })} /></div>
        <div className="set-row"><div><b>Active direct downloads</b></div><Stepper label="active direct downloads" value={s.maxActiveHttp} min={1} max={16} onChange={v => void save({ maxActiveHttp: v })} /></div>
        <div className="set-row"><div><b>Connections per direct download</b><p>Large files are split into parts fetched in parallel. Lower this if a site limits connections.</p></div><Stepper label="connections per download" value={s.httpConnections} min={1} max={16} onChange={v => void save({ httpConnections: v })} /></div>
      </section>
      <section className="card">
        <div className="card-head"><h2>Torrent discovery</h2><p>{state.engine.ready ? 'Engine connected.' : state.engine.message} DHT, peer exchange and local discovery are always on.</p></div>
        <div className="set-row">
          <div><b>Add public trackers</b><p>Adds {state.engine.trackers || 'a maintained list of'} reliable trackers to public torrents so magnets find peers and metadata much faster. Never used for private torrents.</p></div>
          <label className="switch"><input type="checkbox" checked={s.publicTrackers} onChange={e => void save({ publicTrackers: e.target.checked })} aria-label="Add public trackers" /><i /></label>
        </div>
      </section>
      <section className="card">
        <div className="card-head"><h2>Your phone</h2><p>On the same Wi-Fi, scan the code or open the address, then sign in with the same key.</p></div>
        {state.phoneUrls.length ? (
          <div className="devices">
            <div className="qr"><img src={`/api/qr?text=${encodeURIComponent(url)}`} alt={`QR code for ${url}`} /></div>
            <div style={{ display: 'grid', gap: 8, width: '100%' }}>
              {state.phoneUrls.map(u => (
                <div className="addr" key={u} data-active={u === url}>
                  <code onClick={() => setUrl(u)} style={{ cursor: 'pointer' }}>{u}</code>
                  <button className="ibtn" aria-label={`Copy ${u}`} onClick={() => navigator.clipboard?.writeText(u).then(() => notify('Address copied'), () => notify('Copy failed', true))}><Copy size={15} /></button>
                </div>
              ))}
              <p className="faint" style={{ margin: 0, fontSize: 12 }}>Tip: on iPhone, Share → Add to Home Screen makes Harbor open like an app. Android users can also <a href="/android/Harbor.apk" style={{ color: 'var(--accent-text)', textDecoration: 'underline', textUnderlineOffset: 2 }}><Smartphone size={12} style={{ verticalAlign: -2 }} /> install the native app</a>.</p>
            </div>
          </div>
        ) : <div className="set-row"><p>No Wi-Fi network found on this Mac.</p></div>}
      </section>
      <section className="card">
        <div className="card-head"><h2>Storage</h2><p>No caps on file size or total storage — only your disk’s free space.</p></div>
        <div className="set-row" style={{ gridTemplateColumns: '1fr' }}>
          <div className="meter-row"><span><strong className="num">{formatBytes(state.disk.free)}</strong> free</span><span className="num">{formatBytes(used)} of {formatBytes(state.disk.total)} used</span></div>
          <div className="bar"><i style={{ width: `${state.disk.total ? used / state.disk.total * 100 : 0}%` }} /></div>
        </div>
      </section>
      <section className="card">
        <div className="card-head"><h2>Appearance & account</h2></div>
        <div className="set-row"><div><b>Theme</b></div>
          <div className="seg" role="group" aria-label="Theme">{['system', 'dark', 'light'].map(t => <button key={t} aria-pressed={theme === t} onClick={() => setTheme(t)} style={{ textTransform: 'capitalize' }}>{t}</button>)}</div>
        </div>
        <div className="set-row"><div><b>Sign out of this device</b><p>Downloads keep running on your Mac.</p></div><button className="btn btn-ghost" onClick={signOut}><LogOut size={15} />Sign out</button></div>
      </section>
      <p className="faint" style={{ fontSize: 12, margin: 0 }}>Harbor 1.0 · self-hosted · no subscription, no quota</p>
    </div>
  );
}
