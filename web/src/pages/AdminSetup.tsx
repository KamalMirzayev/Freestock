import { FormEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Brand, Spinner } from '../components/ui';
import { LangSwitch, t, useLang } from '../lib/i18n';
import { api } from '../lib/api';

/**
 * One-time setup link from the server log (/admin/setup#<token>): creates the first super admin,
 * allows the current IP and signs in, so Microsoft 365 and the rest can be set up in "Parametrlər".
 */
export default function AdminSetup() {
  useLang();
  const nav = useNavigate();
  // Kept for this tab only, so a reload after the hash is cleared still works.
  const [token] = useState(() => {
    const h = location.hash.slice(1);
    try { if (h) sessionStorage.setItem('fs_setup', h); return h || sessionStorage.getItem('fs_setup') || ''; } catch { return h; }
  });
  const [info, setInfo] = useState<{ ip: string; ipAllowed: boolean; ipUsable: boolean } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    history.replaceState(null, '', location.pathname); // keep the link out of the address bar and history
    if (!token) { setErr(t('Quraşdırma linki tam deyil. Serverdəki linki bütöv açın.')); return; }
    api.post<{ ip: string; ipAllowed: boolean; ipUsable: boolean }>('/setup/check', { token }).then(setInfo).catch((e) => setErr((e as Error).message));
  }, [token]);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setErr('');
    try { await api.post('/setup/complete', { token, name: f.get('name'), email: f.get('email') }); try { sessionStorage.removeItem('fs_setup'); } catch { /* ignore */ } nav('/admin#settings', { replace: true }); }
    catch (e2) { setErr((e2 as Error).message); setBusy(false); }
  };

  return (
    <div className="auth pad">
      <div className="acard">
        <div className="acorner"><LangSwitch /></div>
        <Brand sub={t('Free Stock · admin paneli')} />
        <h1>{t('İlk quraşdırma')}</h1>
        {err && <div className="err" role="alert">{err}</div>}
        {!info && !err && <Spinner />}
        {info && (
          <form onSubmit={submit} style={{ display: 'grid', gap: 10 }}>
            <p className="hint" style={{ fontSize: 15 }}>{t('Super admin hesabını yaradın. Sonra "Parametrlər" bölməsində SMS, Microsoft 365, e-poçt və Teams-i qurun.')}</p>
            <label>{t('Ad, soyad')}<input name="name" required minLength={2} maxLength={120} autoComplete="name" /></label>
            <label>{t('Korporativ e-poçt')}<input name="email" type="email" required autoComplete="email" placeholder={t('ad.soyad@groupmotors.az')} /></label>
            <p className="hint">{t('Microsoft 365 qurulandan sonra bu e-poçtun hesabı ilə daxil olacaqsınız.')}</p>
            <div className="demo">
              {t('Hazırkı IP ünvanınız:')}{' '}<b className="mono">{info.ip}</b>.{' '}
              {info.ipAllowed ? t('Bu ünvan artıq icazəli siyahıdadır.') : info.ipUsable ? t('Admin panelinə giriş üçün icazəli siyahıya əlavə olunacaq.') : t('Bu daxili ünvandır, real IP görünmür. Proksi ayarını yoxlayın.')}
            </div>
            <button className="btn" disabled={busy || (!info.ipAllowed && !info.ipUsable)}>{t('Yarat və daxil ol')}</button>
            <p className="hint">{t('Link yalnız bir dəfə işləyir.')}</p>
          </form>
        )}
      </div>
    </div>
  );
}
