import { FormEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError, takeNotice } from '../lib/api';
import { LangSwitch, t, useLang } from '../lib/i18n';
import { ThemeSwitch } from '../components/ui';

type Step = 'login' | 'otp' | 'setpw';
interface ChallengeInfo { maskedPhone: string; otpExpiresIn: number; resendIn: number }

const RULES: [(v: string, voen: string) => boolean, string][] = [
  [(v) => v.length >= 10, 'Ən azı 10 simvol'],
  [(v) => /[a-z]/.test(v) && /[A-Z]/.test(v), 'Böyük və kiçik hərf'],
  [(v) => /\d/.test(v), 'Rəqəm'],
  [(v) => /[^A-Za-z0-9]/.test(v), 'Xüsusi simvol (!#@…)'],
  [(v, voen) => v.length > 0 && (!voen || !v.includes(voen)), 'VÖEN-i ehtiva etməsin'],
];

export function PasswordRules({ value, voen }: { value: string; voen: string }) {
  return <ul className="pwl">{RULES.map(([f, x]) => <li key={x} className={f(value, voen) ? 'ok' : ''}>{t(x)}</li>)}</ul>;
}

export default function DealerAuth({ initial = 'login' as Step }) {
  const nav = useNavigate();
  useLang();
  const [step, setStep] = useState<Step>(initial);
  const [voen, setVoen] = useState('');
  const [err, setErr] = useState(takeNotice);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<ChallengeInfo | null>(null);
  const [deadline, setDeadline] = useState(0);
  const [resendAt, setResendAt] = useState(0);
  const [, tick] = useState(0);
  const [pw, setPw] = useState('');

  useEffect(() => { const i = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(i); }, []);

  const run = async (fn: () => Promise<void>) => {
    setErr(''); setBusy(true);
    try { await fn(); } catch (e) {
      const ae = e as ApiError;
      setErr(ae.message);
      if (step === 'otp' && ae.status === 401) { setStep('login'); setInfo(null); }
    } finally { setBusy(false); }
  };

  const applyInfo = (i: ChallengeInfo) => { setInfo(i); setDeadline(Date.now() + i.otpExpiresIn * 1000); setResendAt(Date.now() + i.resendIn * 1000); };

  const login = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    run(async () => {
      const i = await api.post<ChallengeInfo>('/auth/login', { voen: String(f.get('voen')).trim(), password: f.get('password') });
      setVoen(String(f.get('voen')).trim()); applyInfo(i); setStep('otp');
    });
  };
  const verify = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code')).trim();
    run(async () => {
      const r = await api.post<{ mustChangePassword: boolean }>('/auth/otp/verify', { code });
      if (r.mustChangePassword) setStep('setpw'); else nav('/', { replace: true });
    });
  };
  const resend = () => run(async () => applyInfo(await api.post<ChallengeInfo>('/auth/otp/resend')));
  const setPassword = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get('pw') !== f.get('pw2')) { setErr(t('Parollar eyni deyil')); return; }
    run(async () => { await api.post('/auth/password', { newPassword: f.get('pw') }); nav('/', { replace: true }); });
  };

  const secs = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  const wait = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
  const n = step === 'login' ? 1 : step === 'otp' ? 2 : 3;

  return (
    <div className="auth pad">
      <div className="acard">
        <div className="acorner"><LangSwitch /><ThemeSwitch dayLabel={t('Gündüz rejimi')} nightLabel={t('Gecə rejimi')} /></div>
        <div className="steps3" aria-hidden="true">{[1, 2, 3].map((i) => <i key={i} className={i <= n ? 'on' : ''} />)}</div>
        {step === 'login' && <>
          <h1>{t('Diler girişi')}</h1>
          <p className="hint" style={{ fontSize: 15 }}>{t('Group Motors free stock portalı')}</p>
          {err && <div className="err" role="alert">{err}</div>}
          <form onSubmit={login} style={{ display: 'grid', gap: 12 }}>
            <label>{t('VÖEN')}<input name="voen" inputMode="numeric" maxLength={10} pattern="[0-9]{10}" required autoComplete="username" placeholder={t('10 rəqəm')} defaultValue={voen} /></label>
            <label>{t('Parol')}<input name="password" type="password" required autoComplete="current-password" /></label>
            <button className="btn" disabled={busy}>{busy ? t('Yoxlanılır…') : t('Davam et')}</button>
          </form>
          <p className="hint">{t('Parolu unutmusunuz? Account menecerinizə müraciət edin, o sizə yeni birdəfəlik parol verəcək.')}</p>
        </>}
        {step === 'otp' && info && <>
          <h1>{t('SMS təsdiqi')}</h1>
          <p className="hint" style={{ fontSize: 15 }}>{t('6 rəqəmli kod bu nömrəyə göndərildi:')} <b style={{ color: 'var(--ink)', whiteSpace: 'nowrap' }}>{info.maskedPhone}</b></p>
          {err && <div className="err" role="alert">{err}</div>}
          <form onSubmit={verify} style={{ display: 'grid', gap: 12 }}>
            <input className="otp" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}" required aria-label={t('SMS kodu')} autoFocus />
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: 'var(--mute)', gap: 8, flexWrap: 'wrap' }}>
              <span>{secs > 0 ? t('Kod {t} ərzində etibarlıdır', { t: `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` }) : t('Kodun vaxtı bitib')}</span>
              <button type="button" className="linkb" onClick={resend} disabled={wait > 0 || busy}>{wait > 0 ? t('Yenidən göndər ({n} san)', { n: wait }) : t('Yenidən göndər')}</button>
            </div>
            <button className="btn" disabled={busy}>{t('Təsdiqlə')}</button>
          </form>
          <button type="button" className="linkb" onClick={() => { setStep('login'); setErr(''); }}>{t('Geri')}</button>
        </>}
        {step === 'setpw' && <>
          <h1>{t('Yeni parol təyin edin')}</h1>
          <p className="hint" style={{ fontSize: 15 }}>{t('Bu ilk girişinizdir. Birdəfəlik parol artıq etibarsızdır, öz parolunuzu yaradın.')}</p>
          {err && <div className="err" role="alert">{err}</div>}
          <form onSubmit={setPassword} style={{ display: 'grid', gap: 12 }}>
            <label>{t('Yeni parol')}<input name="pw" type="password" required autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
            <PasswordRules value={pw} voen={voen} />
            <label>{t('Parolu təkrarlayın')}<input name="pw2" type="password" required autoComplete="new-password" /></label>
            <button className="btn" disabled={busy}>{t('Parolu saxla və daxil ol')}</button>
          </form>
        </>}
      </div>
    </div>
  );
}
