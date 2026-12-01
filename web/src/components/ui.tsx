import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';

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

const PAINT: Record<string, string> = { 'Ağ': '#f3f4f4', 'Boz': '#8a8f94', 'Qara': '#262626', 'Gümüşü': '#c4c8cc', 'Qırmızı': '#c8282d', 'Mavi': '#2f5c9a', 'Yaşıl': '#3f6b4f', 'Bej': '#d6c6a5' };
export function CarArt({ color }: { color: string }) {
  const f = PAINT[color] ?? '#9aa0a6';
  return (
    <svg viewBox="0 0 200 70" aria-hidden="true">
      <ellipse cx="100" cy="64" rx="92" ry="4" fill="#000" opacity=".12" />
      <path d="M8 52 L9 38 Q11 31 24 29 L54 25 L74 11 Q79 8 87 8 L140 8 Q149 8 155 14 L171 28 Q187 30 191 38 L193 52 Z" fill={f} stroke="rgba(0,0,0,.18)" />
      <path d="M80 13 L136 13 Q142 13 146 18 L156 27 L66 27 Z" fill="#1e1e1e" opacity=".55" />
      <path d="M108 13 L110 27" stroke={f} strokeWidth="3" />
      <path d="M10 42 L192 42" stroke="rgba(0,0,0,.12)" />
      {[50, 155].map((x) => <g key={x}><circle cx={x} cy="53" r="12" fill="#1e1e1e" /><circle cx={x} cy="53" r="5" fill="#9a9a9a" /></g>)}
      <rect x="183" y="33" width="8" height="4" rx="2" fill="#F24141" opacity=".8" />
    </svg>
  );
}

export const Spinner = () => <div className="center"><div className="spinner" role="status" aria-label="Yüklənir" /></div>;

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
export function Modal({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  return <dialog ref={ref} onClose={onClose} onCancel={onClose}>{open && children}</dialog>;
}

/** Re-renders every `ms` so countdowns stay current. */
export function useTick(ms = 30_000) {
  const [, set] = useState(0);
  useEffect(() => { const i = setInterval(() => set((x) => x + 1), ms); return () => clearInterval(i); }, [ms]);
}
