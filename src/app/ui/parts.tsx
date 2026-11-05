'use client';
import { useEffect, useRef, type ReactNode } from 'react';
import { Archive, File, FileAudio, FileImage, FileText, FileVideo, Captions, Magnet, Link2, X } from 'lucide-react';
import { fileKind, type Transfer } from './lib';
import type { Tone } from '../../lib/transfer-display';

export const Logo = ({ size = 26 }: { size?: number }) => <img src="/icon.svg" alt="" width={size} height={size} />;

export function Dialog({ title, children, onClose, wide, foot }: { title: ReactNode; children: ReactNode; onClose: () => void; wide?: boolean; foot?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    // showModal focuses the first control (the close button); prefer the field the dialog is for.
    d?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => d?.close();
  }, []);
  return (
    <dialog ref={ref} className={wide ? 'dialog wide' : 'dialog'} onCancel={e => { e.preventDefault(); onClose(); }} onClick={e => { if (e.target === ref.current) onClose(); }} aria-labelledby="dialog-title">
      <div className="dialog-head">
        <h2 id="dialog-title">{title}</h2>
        <button className="ibtn" onClick={onClose} aria-label="Close"><X size={18} /></button>
      </div>
      {children}
      {foot && <div className="dialog-foot">{foot}</div>}
    </dialog>
  );
}

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`badge tone-${tone}`}>{children}</span>;
}

export function Progress({ percent, tone, label, large }: { percent: number | null; tone: Tone; label: string; large?: boolean }) {
  return (
    <div className={`progress ${large ? 'lg ' : ''}tone-${tone}${percent === null ? ' indeterminate' : ''}`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined}>
      <i style={{ width: `${percent ?? 0}%` }} />
    </div>
  );
}

export function KindIcon({ t }: { t: Pick<Transfer, 'kind'> }) {
  return <span className="kind-icon" aria-hidden="true">{t.kind === 'http' ? <Link2 size={15} /> : <Magnet size={15} />}</span>;
}

export function FileIcon({ name }: { name: string }) {
  const kind = fileKind(name);
  const Icon = { video: FileVideo, audio: FileAudio, image: FileImage, doc: FileText, archive: Archive, subtitle: Captions, file: File }[kind];
  return <span className={`ft ${kind === 'subtitle' ? 'doc' : kind}`} aria-hidden="true"><Icon size={17} /></span>;
}

/** Live throughput sparkline (download filled, upload line). */
export function Sparkline({ down, up }: { down: number[]; up: number[] }) {
  const w = 200, h = 36, n = 60;
  const d = down.slice(-n), u = up.slice(-n);
  const max = Math.max(1, ...d, ...u);
  const pts = (arr: number[]) => arr.map((v, i) => `${(i / (n - 1)) * w},${h - 2 - (v / max) * (h - 6)}`).join(' ');
  const offset = (n - d.length) / (n - 1) * w;
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <g transform={`translate(${offset} 0)`}>
        {d.length > 1 && <polygon points={`0,${h} ${pts(d)} ${((d.length - 1) / (n - 1)) * w},${h}`} fill="var(--accent)" opacity=".16" />}
        {d.length > 1 && <polyline points={pts(d)} fill="none" stroke="var(--accent)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />}
        {u.length > 1 && <polyline points={pts(u)} fill="none" stroke="var(--text-3)" strokeWidth="1" vectorEffect="non-scaling-stroke" strokeDasharray="2 2" />}
      </g>
    </svg>
  );
}

export function useOutside(ref: React.RefObject<HTMLElement | null>, onOutside: () => void, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const f = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onOutside(); };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onOutside(); };
    document.addEventListener('pointerdown', f);
    document.addEventListener('keydown', k);
    return () => { document.removeEventListener('pointerdown', f); document.removeEventListener('keydown', k); };
  }, [ref, onOutside, active]);
}
