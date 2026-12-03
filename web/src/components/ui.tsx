import { t } from '../lib/i18n';
import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';

const EMBLEM = ['M10.5 114C23.5 134 46 148 71.5 148.5C58 147.5 47 140.5 40.5 129.5C29 129.5 17.5 124 10.5 114Z', 'M132 114C119.5 134 97 148 71.5 148.5C84.5 148 96 140.5 102 129.5C114 129.5 125 124 132 114Z', 'M132 34.5C119.5 14 97 0.5 71.5 0C84.5 0.5 96 8 102 19C114 19 125 24.5 132 34.5Z', 'M10.5 34.5C23.5 14 46 0.5 71.5 0C58 0.5 47 8 40.5 19C29 19 17.5 24.5 10.5 34.5Z', 'M134.5 40.5C145.5 61.5 146 88 133.5 110C140 98.5 139 85 133 74C138.5 64 139.5 51.5 134.5 40.5Z', 'M8.5 108C-2.5 87 -3 60.5 9 38.5C3 50 3.5 63.5 10 74C4 84.5 3.5 97 8.5 108Z', 'M71.5 36C74.5 31.5 78.5 27 83.5 24C89.5 20.5 96 19 102 19C109.5 31.5 109 46 102 57C90 57 78.5 63 71.5 74C78.5 59.5 77.5 46.5 71.5 36Z', 'M71.5 112.5C68.5 116.5 65 120.5 60.5 123.5C54.5 127.5 47.5 129.5 40.5 129.5C33.5 117 34 102.5 40.5 91.5C53 91.5 64.5 85 71.5 74C64 88 65 101.5 71.5 112.5Z', 'M21 63C27 59 34 57 40.5 57C47.5 68 59.5 74 71.5 74C65 74 58.5 76 53 79.5C48 82.5 43.5 86.5 40.5 91.5C35.5 91.5 30 90.5 25 88C18.5 84.5 13.5 80 10 74C12.5 70 16.5 66 21 63Z', 'M71 74C64 62.5 52.5 57 40.5 57C33.5 44.5 34 30 40.5 19C46 19 51.5 20 56.5 22.5C63 25.5 68 30.5 71.5 36C64.5 47 64 61.5 71 74Z', 'M102 129.5C96.5 129.5 90.5 128 85 125C79 122 74.5 117.5 71.5 112.5C78.5 101 78.5 86 71.5 74C78 85.5 90 91.5 102 91.5C109.5 104 109 118.5 102 129.5Z', 'M133 74C130 79 126 83 120.5 86.5C115 90 108.5 91.5 102 91.5C95.5 80.5 83.5 74 71.5 74C77.5 74 84 72.5 90 69C95 66 99 61.5 102 57C108 57 114 58.5 119.5 61.5C125 64.5 129.5 69 133 74Z'];

export const Emblem = () => (
  <svg viewBox="-3 0 148 149" aria-hidden="true"><g fill="#F24141">{EMBLEM.map((p, i) => <path key={i} d={p} />)}</g></svg>
);

export function Brand({ sub }: { sub: string }) {
  return <div className="brand"><Emblem /><div><b>GROUP<span>MOTORS</span></b><small>{sub}</small></div></div>;
}

export const LockIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4.5" y="10.5" width="15" height="10" rx="2.2" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /><circle cx="12" cy="15.5" r="1.3" fill="currentColor" /></svg>
);
export const SnowIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7M9 4l3 2 3-2M9 20l3-2 3 2" /></svg>
);

/** Real model photos as a carousel (arrows, dots, swipe); a neutral branded placeholder until one is uploaded. */
export function CarPhoto({ c }: { c: { brand: string; model: string; photoUrl: string | null; photoUrls?: string[]; photoCredit?: string | null } }) {
  const [bad, setBad] = useState<Set<string>>(new Set());
  const [i, setI] = useState(0);
  const touch = useRef<number | null>(null);
  const urls = (c.photoUrls?.length ? c.photoUrls : c.photoUrl ? [c.photoUrl] : []).filter((u) => !bad.has(u));
  const n = urls.length;
  const at = n ? ((i % n) + n) % n : 0;
  const go = (d: number) => (e?: { stopPropagation(): void; preventDefault(): void }) => { e?.stopPropagation(); e?.preventDefault(); setI(at + d); };
  return (
    <div className={`pic${n ? ' photo' : ''}`}
      onTouchStart={n > 1 ? (e) => { touch.current = e.touches[0].clientX; } : undefined}
      onTouchEnd={n > 1 ? (e) => { const s = touch.current; touch.current = null; if (s == null) return; const dx = e.changedTouches[0].clientX - s; if (Math.abs(dx) > 40) setI(at + (dx < 0 ? 1 : -1)); } : undefined}>
      {n
        ? <>
            <div className="pbg" style={{ backgroundImage: `url("${urls[at]}")` }} aria-hidden="true" />
            <img key={urls[at]} src={urls[at]} alt={`${c.brand} ${c.model}${n > 1 ? ` (${at + 1}/${n})` : ''}`} loading="lazy" decoding="async" onError={() => setBad(new Set(bad).add(urls[at]))} />
            {n > 1 && <>
              <button type="button" className="pnav prev" aria-label="‹" onClick={go(-1)}>‹</button>
              <button type="button" className="pnav next" aria-label="›" onClick={go(1)}>›</button>
              <div className="pdots" aria-hidden="true">{urls.map((u, k) => <span key={u} className={k === at ? 'on' : ''} />)}</div>
            </>}
            {at === 0 && c.photoCredit && c.photoCredit !== 'Group Motors' && <small className="credit" title={`Foto: ${c.photoCredit}`}>Foto: {c.photoCredit}</small>}
          </>
        : <div className="nophoto"><Emblem /><span>{c.brand}</span></div>}
    </div>
  );
}

export const Spinner = () => <div className="center"><div className="spinner" role="status" aria-label={t('Yüklənir')} /></div>;

// ---- toast ----
const ToastCtx = createContext<(msg: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<string | null>(null);
  const t = useRef<number | undefined>(undefined);
  const show = useCallback((m: string) => { setMsg(m); clearTimeout(t.current); t.current = window.setTimeout(() => setMsg(null), 4000); }, []);
  return <ToastCtx.Provider value={show}>{children}{msg && <div className="toast" role="status">{msg}</div>}</ToastCtx.Provider>;
}

// ---- modal ----
export function Modal({ open, onClose, children, wide }: { open: boolean; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  return <dialog ref={ref} className={wide ? 'wide' : undefined} onClose={onClose} onCancel={onClose}>{open && children}</dialog>;
}

/** Re-renders every `ms` so countdowns stay current. */
export function useTick(ms = 30_000) {
  const [, set] = useState(0);
  useEffect(() => { const i = setInterval(() => set((x) => x + 1), ms); return () => clearInterval(i); }, [ms]);
}

// ---- day / night mode ----
type Theme = 'light' | 'dark';
const themeListeners = new Set<() => void>();
const systemDark = () => typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
function savedTheme(): Theme | null { try { const v = localStorage.getItem('fs_theme'); return v === 'light' || v === 'dark' ? v : null; } catch { return null; } }
/** Applies the saved choice (or the system setting) before the first render. */
export function initTheme() {
  const t = savedTheme();
  if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  if (typeof matchMedia === 'function') matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => themeListeners.forEach((f) => f()));
}
const currentTheme = (): Theme => (document.documentElement.dataset.theme as Theme | undefined) ?? (systemDark() ? 'dark' : 'light');
function setTheme(t: Theme) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('fs_theme', t); } catch { /* storage unavailable */ }
  themeListeners.forEach((f) => f());
}
/** Sun / moon button; labels come from the caller so the admin panel stays in Azerbaijani. */
export function ThemeSwitch({ dayLabel = 'Gündüz rejimi', nightLabel = 'Gecə rejimi' }: { dayLabel?: string; nightLabel?: string }) {
  const theme = useSyncExternalStore((f) => { themeListeners.add(f); return () => themeListeners.delete(f); }, currentTheme);
  const label = theme === 'dark' ? dayLabel : nightLabel;
  return (
    <button type="button" className="themesw" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label={label} title={label}>
      {theme === 'dark'
        ? <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.5" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
        : <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z" /></svg>}
    </button>
  );
}

/** Splits a long list into pages; goes back to page 1 when `resetKey` changes (filters, search). */
export function Paged<T>({ items, size, resetKey, children }: { items: T[]; size: number; resetKey?: unknown; children: (page: T[]) => ReactNode }) {
  const [page, setPage] = useState(0);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => setPage(0), [resetKey]);
  const pages = Math.max(1, Math.ceil(items.length / size));
  const p = Math.min(page, pages - 1);
  const go = (n: number) => { setPage(n); top.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); };
  const nums: (number | null)[] = [];
  for (let i = 0; i < pages; i++) {
    if (i === 0 || i === pages - 1 || Math.abs(i - p) <= 1) nums.push(i);
    else if (nums[nums.length - 1] !== null) nums.push(null);
  }
  return (
    <>
      <div ref={top} style={{ scrollMarginTop: 80 }} />
      {children(items.slice(p * size, p * size + size))}
      {pages > 1 && (
        <nav className="pager" aria-label={t('Səhifələr')}>
          <button className="btn sm ghost" disabled={p === 0} onClick={() => go(p - 1)}>‹ {t('Əvvəlki')}</button>
          {nums.map((n, i) => n === null ? <span key={`g${i}`} className="hint">…</span> : <button key={n} className={`btn sm ${n === p ? '' : 'ghost'}`} aria-current={n === p ? 'page' : undefined} onClick={() => go(n)}>{n + 1}</button>)}
          <button className="btn sm ghost" disabled={p === pages - 1} onClick={() => go(p + 1)}>{t('Növbəti')} ›</button>
          <span className="hint">{t('{a}–{b}, cəmi {n}', { a: p * size + 1, b: Math.min(items.length, (p + 1) * size), n: items.length })}</span>
        </nav>
      )}
    </>
  );
}
