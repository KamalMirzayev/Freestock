import { monthName, t, tServer } from './i18n';

export class ApiError extends Error {
  constructor(public status: number, message: string, public body?: unknown) { super(message); }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const isForm = body instanceof FormData;
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: { 'x-requested-with': 'freestock', ...(body && !isForm ? { 'content-type': 'application/json' } : {}) },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : undefined;
  if (!res.ok) {
    const msg = typeof data?.message === 'string' ? data.message : Array.isArray(data?.message) ? data.message.join(', ') : 'Xəta baş verdi';
    const issues: { message: string }[] | undefined = data?.issues;
    // Shown on the login page after this device was signed out by a sign-in elsewhere.
    if (res.status === 401 && /başqa cihazdan/.test(msg)) try { sessionStorage.setItem('fs_notice', msg); } catch { /* storage unavailable */ }
    throw new ApiError(res.status, tServer(issues?.length ? issues.map((i) => i.message).join('. ') : msg), data);
  }
  return data as T;
}

export const api = {
  get: <T>(p: string) => request<T>('GET', p),
  post: <T>(p: string, b?: unknown) => request<T>('POST', p, b ?? {}),
  patch: <T>(p: string, b: unknown) => request<T>('PATCH', p, b),
  del: <T>(p: string) => request<T>('DELETE', p),
  upload: <T>(p: string, f: FormData) => request<T>('POST', p, f),
};

export const money = (n: number) => new Intl.NumberFormat('az-AZ', { maximumFractionDigits: 0 }).format(n).replace(/,/g, ' ') + ' ₼';
/** Where the car is, from the stock file's Location column. */
export const placeLabel = (loc: string) => {
  const l = loc.trim().toLowerCase();
  if (!l) return '';
  if (l.startsWith('git')) return t('Yoldadır');
  if (l.startsWith('baku') || l.startsWith('bakı')) return t('Bakı');
  if (l.startsWith('alat')) return t('Alat');
  if (l.startsWith('tbilisi') || l.startsWith('tiflis')) return t('Tbilisi');
  if (l.startsWith('turk') || l.startsWith('türk')) return t('Türkiyə');
  return loc.trim();
};
export const dt = (s: string | Date) => new Intl.DateTimeFormat('az-AZ', { timeZone: 'Asia/Baku', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(s));
export const d = (s: string | Date) => new Intl.DateTimeFormat('az-AZ', { timeZone: 'Asia/Baku', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(s));
export const left = (until: string | Date) => {
  const ms = new Date(until).getTime() - Date.now();
  if (ms <= 0) return t('vaxtı bitib');
  const h = Math.floor(ms / 3.6e6), m = Math.floor((ms % 3.6e6) / 6e4);
  return t('{h} saat {m} dəq', { h, m });
};
export const MONTHS = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'İyun', 'İyul', 'Avqust', 'Sentyabr', 'Oktyabr', 'Noyabr', 'Dekabr'];
export const periodLabel = (p: string) => `${monthName(Number(p.slice(5, 7)) - 1)} ${p.slice(0, 4)}`;

/** One-time notice for the login page (e.g. "signed in on another device"). */
export function takeNotice(): string {
  try { const m = sessionStorage.getItem('fs_notice') ?? ''; sessionStorage.removeItem('fs_notice'); return tServer(m); } catch { return ''; }
}
