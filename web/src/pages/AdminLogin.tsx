import { FormEvent, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Brand, ThemeSwitch } from '../components/ui';
import { LangSwitch, t, useLang } from '../lib/i18n';
import { api, takeNotice } from '../lib/api';

const ERRORS: Record<string, string> = {
  not_authorized: 'Bu Microsoft hesabı admin siyahısında yoxdur. Super admin ilə əlaqə saxlayın.',
  wrong_tenant: 'Yalnız Group Motors korporativ hesabı ilə daxil olmaq olar.',
  invalid_state: 'Giriş sessiyası etibarsızdır, yenidən cəhd edin.',
  token_exchange_failed: 'Microsoft girişi tamamlanmadı, yenidən cəhd edin.',
  invalid_request: 'Giriş tamamlanmadı, yenidən cəhd edin.',
};

export default function AdminLogin() {
  useLang();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [cfg, setCfg] = useState<{ microsoft: boolean; password?: boolean; devLogin: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(() => (ERRORS[params.get('error') ?? ''] ? t(ERRORS[params.get('error') ?? '']) : takeNotice()));

  useEffect(() => {
    api.get<{ microsoft: boolean; password?: boolean; devLogin: boolean }>('/admin/auth/config').then(setCfg).catch((e) => setErr((e as Error).message));
  }, []);

  const pwLogin = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setErr('');
    try { await api.post('/admin/auth/password-login', { email: f.get('email'), password: f.get('password') }); nav('/admin', { replace: true }); }
    catch (e2) { setErr((e2 as Error).message); setBusy(false); }
  };

  const dev = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    try { await api.post('/admin/auth/dev-login', { email: new FormData(e.currentTarget).get('email') }); nav('/admin', { replace: true }); }
    catch (e2) { setErr((e2 as Error).message); }
  };

  return (
    <div className="auth pad">
      <div className="acard">
        <div className="acorner"><LangSwitch /><ThemeSwitch dayLabel={t('Gündüz rejimi')} nightLabel={t('Gecə rejimi')} /></div>
        <Brand sub={t('Free Stock · admin paneli')} />
        <h1>{t('Admin girişi')}</h1>
        <p className="hint" style={{ fontSize: 15 }}>{cfg?.microsoft ? t('Group Motors korporativ Microsoft 365 hesabınızla və ya e-poçt və parolla daxil olun.') : t('E-poçt və parolunuzla daxil olun.')}</p>
        {err && <div className="err" role="alert">{err}</div>}
        {cfg?.microsoft && <a className="btn" href="/api/admin/auth/login" style={{ textAlign: 'center', textDecoration: 'none', display: 'block' }}>{t('Microsoft 365 ilə daxil ol')}</a>}
        {cfg?.password && (
          <form onSubmit={pwLogin} style={{ display: 'grid', gap: 10 }}>
            {cfg.microsoft && <div className="hint" style={{ textAlign: 'center' }}>{t('və ya')}</div>}
            <label>{t('E-poçt')}<input name="email" type="email" autoComplete="username" required /></label>
            <label>{t('Parol')}<input name="password" type="password" autoComplete="current-password" required /></label>
            <button className={cfg.microsoft ? 'btn ghost' : 'btn'} disabled={busy}>{busy ? t('Yoxlanılır…') : t('Daxil ol')}</button>
            <p className="hint">{t('Parolunuz yoxdursa və ya unutmusunuzsa, super admindən birdəfəlik parol istəyin.')}</p>
          </form>
        )}
        {cfg?.devLogin && (
          <form onSubmit={dev} style={{ display: 'grid', gap: 10 }}>
            <div className="demo">{t('Test rejimi: yalnız lokal mühitdə görünür.')}</div>
            <label>{t('E-poçt')}<input name="email" type="email" required defaultValue="admin.demo@groupmotors.az" /></label>
            <button className="btn ghost">{t('Test girişi')}</button>
          </form>
        )}
      </div>
    </div>
  );
}
