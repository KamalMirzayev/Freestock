import { FormEvent, ReactNode, useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Brand, Modal, Paged, Spinner, ThemeSwitch, useTick, useToast } from '../components/ui';
import { api, ApiError, d, dt, left, money, periodLabel, placeLabel } from '../lib/api';
import { AdminMe, Permission, PERMISSIONS, tierLabel, TierId, unlockText } from '../lib/types';
import { LangSwitch, t, tServer, useLang } from '../lib/i18n';

type Tab = 'res' | 'reports' | 'dealers' | 'stock' | 'orders' | 'photos' | 'news' | 'users' | 'network' | 'integration' | 'settings' | 'audit' | 'rules';
const can = (me: AdminMe, p: Permission) => me.role === 'SUPER_ADMIN' || me.permissions.includes(p);

/** Loads data and re-loads on demand; redirects to login when the admin session ends. */
function useData<T>(path: string | null) {
  const nav = useNavigate();
  const toast = useToast();
  const [data, setData] = useState<T | null>(null);
  const load = useCallback(async () => {
    if (!path) return;
    try { setData(await api.get<T>(path)); }
    catch (e) { if ((e as ApiError).status === 401) nav('/admin/login', { replace: true }); else toast((e as Error).message); }
  }, [path, nav, toast]);
  useEffect(() => { load(); }, [load]);
  return [data, load] as const;
}

/** Runs an action, shows its error as a toast, returns true on success. */
function useAction() {
  const toast = useToast();
  return async (fn: () => Promise<unknown>, ok?: string) => {
    try { await fn(); if (ok) toast(ok); return true; } catch (e) { toast((e as Error).message); return false; }
  };
}

export default function Admin({ me }: { me: AdminMe }) {
  useLang();
  const nav = useNavigate();
  const [tab, setTab] = useState<Tab>(() => (location.hash.slice(1) as Tab) || 'res');
  useEffect(() => { history.replaceState(null, '', `#${tab}`); }, [tab]);
  const [pending, reloadPending] = useData<unknown[]>('/admin/reservations?status=ACTIVE');
  const tabs: [Tab, ReactNode, boolean][] = [
    ['res', <>{t('Rezerv sorğuları')}{pending?.length ? <span className="badge">{pending.length}</span> : null}</>, true],
    ['reports', t('Analitika'), can(me, 'REPORTS_VIEW')],
    ['dealers', t('Dilerlər'), true],
    ['stock', t('Stok'), true],
    ['orders', t('Xüsusi sifarişlər'), true],
    ['photos', t('Model şəkilləri'), true],
    ['news', t('Elanlar'), true],
    ['users', t('İstifadəçilər'), true],
    ['network', t('IP ağ siyahısı'), true],
    ['integration', t('İnteqrasiya (1C)'), me.role === 'SUPER_ADMIN'],
    ['settings', t('Parametrlər'), me.role === 'SUPER_ADMIN'],
    ['audit', t('Audit'), can(me, 'AUDIT_VIEW')],
    ['rules', t('Qaydalar'), true],
  ];
  const logout = async () => { await api.post('/admin/auth/logout').catch(() => {}); nav('/admin/login', { replace: true }); };
  const [digest, setDigest] = useState<Digest | null>(null);
  useEffect(() => { api.get<Digest | null>('/admin/digest').then((d) => d && setDigest(d)).catch(() => {}); }, []);
  const closeDigest = () => { setDigest(null); api.post('/admin/digest/seen').catch(() => {}); };
  const [pwOpen, setPwOpen] = useState(!!me.mustChangePassword);
  const [pwForced] = useState(!!me.mustChangePassword);

  return (
    <>
      <header className="top pad"><div className="wrap">
        <Brand sub={t('Free Stock · admin paneli')} />
        <div className="user" style={{ marginLeft: 'auto' }}>
          <span>{me.name} · {me.role === 'SUPER_ADMIN' ? t('Super admin') : t('Account menecer')}</span>
          <button className="btn sm ghost" onClick={() => api.get<Digest>('/admin/digest?all=1').then(setDigest).catch(() => {})}>{t('Gündəlik xülasə')}</button>
          <button className="btn sm ghost" onClick={() => setPwOpen(true)}>{me.hasPassword ? t('Parolu dəyiş') : t('Parol təyin et')}</button>
          <button className="btn sm ghost" onClick={logout}>{t('Çıxış')}</button>
          <LangSwitch />
          <ThemeSwitch dayLabel={t('Gündüz rejimi')} nightLabel={t('Gecə rejimi')} />
        </div>
      </div></header>
      <PasswordModal open={pwOpen} forced={pwForced} hasPassword={!!me.hasPassword || pwForced} onDone={() => { if (pwForced) { location.reload(); return; } setPwOpen(false); }} onClose={() => { if (!pwForced) setPwOpen(false); }} />
      <main className="pad"><div className="wrap">
        <h1 style={{ fontSize: 'clamp(28px,4vw,40px)', marginBottom: 16 }}>{t('Admin paneli')}</h1>
        <div className="tabs" role="tablist">
          {tabs.filter((tq) => tq[2]).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
        </div>
        {tab === 'res' && <Reservations me={me} onChange={reloadPending} />}
        {tab === 'reports' && <Reports />}
        {tab === 'dealers' && <Dealers me={me} />}
        {tab === 'stock' && <Stock me={me} />}
        {tab === 'orders' && <Orders me={me} />}
        {tab === 'photos' && <Photos me={me} />}
        {tab === 'news' && <News me={me} />}
        {tab === 'users' && <Users me={me} />}
        {tab === 'network' && <Network me={me} />}
        {tab === 'integration' && <Integration />}
        {tab === 'settings' && <Settings goNetwork={() => setTab('network')} />}
        {tab === 'audit' && <Audit />}
        {tab === 'rules' && <Rules />}
      </div></main>
      <Modal open={!!digest} onClose={closeDigest} wide>
        {digest && <DigestView d={digest} onStock={() => { closeDigest(); setTab('stock'); }} onRes={() => { closeDigest(); setTab('res'); }} onClose={closeDigest} />}
      </Modal>
    </>
  );
}

// ---------------- Daily ageing summary ----------------
interface DigestCar { id: string; vin: string; brand: string; model: string; trim: string; year: number; age: number; price: number; status: string; tier?: TierId | null }
interface Digest {
  date: string; days: number; newlyFree: DigestCar[]; olderTier: DigestCar[]; alerts: DigestCar[]; oldest: DigestCar[];
  over: { age: number; count: number }[]; byTier: { tier: TierId; count: number; value: number }[]; pendingReservations: number; expiringSoon: number;
}
function DigestList({ title, hint, cars, tone }: { title: string; hint: string; cars: DigestCar[]; tone?: 'red' }) {
  if (!cars.length) return null;
  return (
    <section style={{ display: 'grid', gap: 6 }}>
      <h3 style={{ fontSize: 16, color: tone === 'red' ? 'var(--acc)' : undefined }}>{title} <span className="hint" style={{ fontWeight: 400 }}>· {cars.length}{' '}{t('maşın')}</span></h3>
      <p className="hint" style={{ margin: 0 }}>{hint}</p>
      <table style={{ fontSize: 13 }}><tbody>{cars.slice(0, 12).map((c) => (
        <tr key={c.id}><td><b>{c.brand} {c.model}</b> {c.trim} · {c.year}<br /><span className="hint mono">{c.vin}</span></td><td className="n">{c.age}{' '}{t('gün')}{c.tier ? <><br /><span className="hint">{tierLabel(c.tier)}</span></> : null}</td><td className="n">{money(c.price)}{c.status === 'RESERVED' && <><br /><span className="tag res">{t('Rezervdə')}</span></>}</td></tr>
      ))}</tbody></table>
      {cars.length > 12 && <span className="hint">{t('və daha')}{' '}{cars.length - 12}{' '}{t('maşın')}</span>}
    </section>
  );
}
function DigestView({ d: g, onStock, onRes, onClose }: { d: Digest; onStock: () => void; onRes: () => void; onClose: () => void }) {
  const since = g.days === 1 ? t('dünəndən bəri') : t('son {n} gündə', { n: g.days });
  const nothing = !g.newlyFree.length && !g.olderTier.length && !g.alerts.length;
  return (
    <div className="sheet">
      <div><h2 style={{ fontSize: 24 }}>{t('Stok köhnəlməsi · gündəlik xülasə')}</h2><p className="hint" style={{ margin: '4px 0 0' }}>{d(g.date)}{' '}{t('· dəyişikliklər')}{' '}{since}</p></div>
      <div className="kpis" style={{ margin: 0 }}>{g.byTier.map((tq) => <div key={tq.tier} className="kpi"><b>{tq.count}</b><span>{tierLabel(tq.tier)} · {money(tq.value)}</span></div>)}</div>
      {g.over.some((o) => o.count) && <div className="banner">{t('Uzun müddət satılmayan:')}{' '}{g.over.filter((o) => o.count).map((o) => t('{a}+ gün: {n} maşın', { a: o.age, n: o.count })).join(' · ')}</div>}
      {nothing && <p style={{ margin: 0 }}>{since[0].toUpperCase() + since.slice(1)}{' '}{t('bölmələr arasında dəyişiklik olmayıb.')}</p>}
      <DigestList title={t('Yeni köhnələnlər: free stock-a düşdü')} hint="30 günü keçdi, dilerlərə 30–50 gün bölməsində göründü." cars={g.newlyFree} />
      <DigestList title={t('Daha köhnə bölməyə keçdi')} hint="Məsələn 89 → 90 gün: indi daha çox dilerə açıqdır." cars={g.olderTier} />
      <DigestList title={t('Kritik yaş həddi')} hint="120, 150 və ya 180 günü keçdi. Qiymət və ya elan barədə qərar verin." cars={g.alerts} tone="red" />
      <DigestList title={t('Ən köhnə 10 açıq maşın')} hint="Hələ heç kim rezerv etməyib." cars={g.oldest} />
      {g.pendingReservations > 0 && <div className="banner">{t('Təsdiq gözləyən rezerv:')}{' '}<b>{g.pendingReservations}</b>{g.expiringSoon ? t(', {n}-nin vaxtı 6 saatdan az qalıb', { n: g.expiringSoon }) : ''}. <button className="btn sm" style={{ marginLeft: 8 }} onClick={onRes}>{t('Rezervlərə keç')}</button></div>}
      <div className="acts"><button className="btn ghost" onClick={onClose}>{t('Bağla')}</button><button className="btn" onClick={onStock}>{t('Stoka keç')}</button></div>
    </div>
  );
}

// ---------------- Reservations ----------------
interface Res { id: string; status: string; createdAt: string; expiresAt: string; decidedAt?: string; decidedBy?: string; note?: string; extensionRequestedAt: string | null; extendedAt: string | null; escalatedAt: string | null; fromQueue: boolean; queue: number; overdue: boolean; dealer: { name: string }; ageAtReserve: number; tier: TierId | null; car: { vin: string; brand: string; model: string; trim: string; year: number; price: number; promo1Price: number; promo2Price: number; promo3Price: number | null } }
interface Sale { id: string; soldAt: string; dealer: string; ageAtSale: number; dealerPrice: number; car: { vin: string; brand: string; model: string; trim: string } }

function Reservations({ me, onChange }: { me: AdminMe; onChange: () => void }) {
  useTick(30_000);
  const [status, setStatus] = useState('ACTIVE');
  const [list, reload] = useData<Res[]>(`/admin/reservations?status=${status}`);
  const [sales, reloadSales] = useData<Sale[]>('/admin/sales');
  const [reject, setReject] = useState<Res | null>(null);
  const act = useAction();
  const toast = useToast();
  const refresh = () => { reload(); reloadSales(); onChange(); };
  const approve = async (r: Res) => {
    try {
      const out = await api.post<{ unlocked: TierId[] }>(`/admin/reservations/${r.id}/approve`);
      toast(out.unlocked.length ? t('Satış təsdiqləndi. {d} üçün {tiers} açıldı.', { d: r.dealer.name, tiers: out.unlocked.map((tq) => tierLabel(tq)).join(', ') }) : t('Satış təsdiqləndi: {d}', { d: r.dealer.name }));
    } catch (e) { toast((e as Error).message); }
    refresh();
  };
  const decide = can(me, 'RESERVATIONS_DECIDE');
  return (
    <>
      <div className="hd"><h2>{t('Rezervlər')}</h2>
        <select className="sel" value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('Status')}>
          <option value="ACTIVE">{t('Təsdiq gözləyən')}</option><option value="APPROVED">{t('Təsdiqlənmiş')}</option><option value="REJECTED">{t('Rədd edilmiş')}</option><option value="EXPIRED">{t('Vaxtı bitmiş')}</option><option value="CANCELLED">{t('Ləğv edilmiş')}</option>
        </select>
      </div>
      {!list ? <Spinner /> : !list.length ? <div className="empty">{t('Bu statusda rezerv yoxdur')}</div> : (
        <div className="scroll"><table className="stack"><thead><tr><th>{t('Diler')}</th><th>{t('Maşın')}</th><th>{t('Yaş')}</th><th>{t('Bölmə')}</th><th>{t('Promo 2')}</th>{me.role === 'SUPER_ADMIN' || can(me, 'COST_VIEW') ? <th>{t('Promo 3')}</th> : null}<th>{status === 'ACTIVE' ? t('Qalan vaxt') : t('Qərar')}</th><th /></tr></thead>
          <tbody>{list.map((r) => (
            <tr key={r.id}>
              <td data-l={t('Diler')}><b>{r.dealer.name}</b>{status === 'ACTIVE' && (r.overdue || r.fromQueue || r.queue > 0) && <div className="chips" style={{ marginTop: 4 }}>
                {r.overdue && <span className="tag res" title={r.escalatedAt ? t('Rəhbərliyə {at} bildirilib', { at: dt(r.escalatedAt) }) : t('Təsdiq gecikir')}>{t('Gecikir')}{r.escalatedAt ? t(' · rəhbərliyə bildirildi') : ''}</span>}
                {r.fromQueue && <span className="tag">{t('Növbədən keçib')}</span>}
                {r.queue > 0 && <span className="tag">{t('Növbədə')}{' '}{r.queue}{' '}{t('diler')}</span>}
              </div>}</td>
              <td data-l={t('Maşın')}>{r.car.brand} {r.car.model} {r.car.trim} · {r.car.year}<br /><span className="mono hint">{r.car.vin}</span></td>
              <td className="n" data-l={t('Yaş')}>{r.ageAtReserve}{' '}{t('gün')}</td>
              <td data-l={t('Bölmə')}>{r.tier ? tierLabel(r.tier) : '—'}</td>
              <td className="n" data-l={t('Promo 2')}>{money(r.car.promo2Price)}</td>
              {r.car.promo3Price !== null && <td className="n" data-l={t('Promo 3')}>{money(r.car.promo3Price)}</td>}
              <td className="n" data-l={status === 'ACTIVE' ? t('Qalan vaxt') : t('Qərar')}>{status === 'ACTIVE' ? <>{left(r.expiresAt)}{r.extendedAt ? <><br /><span className="tag sold">{t('24 saat uzadılıb')}</span></> : r.extensionRequestedAt ? <><br /><span className="tag res">{t('Diler uzatma istəyir')}</span></> : null}</> : <>{r.decidedAt ? dt(r.decidedAt) : '—'}{r.decidedBy ? <><br /><span className="hint">{r.decidedBy}</span></> : null}{r.note ? <><br /><span className="hint">{r.note}</span></> : null}</>}</td>
              <td data-l="">{status === 'ACTIVE' && decide && <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                <button className="btn sm ok" onClick={() => approve(r)}>{t('Satışı təsdiqlə')}</button>
                {!r.extendedAt && <button className={`btn sm${r.extensionRequestedAt ? '' : ' ghost'}`} title={t('Rezervi bir dəfə 24 saat uzadır')} onClick={() => act(() => api.post(`/admin/reservations/${r.id}/extend`), t('{d}: rezerv 24 saat uzadıldı', { d: r.dealer.name })).then(refresh)}>{t('24 saat uzat')}</button>}
                <button className="btn sm ghost" onClick={() => setReject(r)}>{t('Rədd et')}</button>
              </div>}</td>
            </tr>
          ))}</tbody></table></div>
      )}
      <h2 style={{ fontSize: 22, margin: '32px 0 10px' }}>{t('Bu ayın satışları')}</h2>
      {!sales ? <Spinner /> : !sales.length ? <div className="empty">{t('Bu ay hələ satış yoxdur')}</div> : (
        <div className="scroll"><table className="stack"><thead><tr><th>{t('Tarix')}</th><th>{t('Diler')}</th><th>{t('Maşın')}</th><th>{t('Yaş')}</th><th>{t('Diler qiyməti')}</th></tr></thead>
          <tbody>{sales.map((s) => <tr key={s.id}><td className="n" data-l={t('Tarix')}>{dt(s.soldAt)}</td><td data-l={t('Diler')}>{s.dealer}</td><td data-l={t('Maşın')}>{s.car.brand} {s.car.model} {s.car.trim} <span className="mono hint">{s.car.vin}</span></td><td className="n" data-l={t('Yaş')}>{s.ageAtSale}{' '}{t('gün')}</td><td className="n" data-l={t('Qiymət')}>{money(s.dealerPrice)}</td></tr>)}</tbody></table></div>
      )}
      <Modal open={!!reject} onClose={() => setReject(null)}>
        {reject && <form onSubmit={async (e) => { e.preventDefault(); const note = String(new FormData(e.currentTarget).get('note') || ''); if (await act(() => api.post(`/admin/reservations/${reject.id}/reject`, { note: note || undefined }), t('Rezerv rədd edildi, maşın yenidən açıqdır'))) { setReject(null); refresh(); } }}>
          <h2 style={{ fontSize: 22 }}>{t('Rezervi rədd et')}</h2>
          <p style={{ margin: 0 }}>{reject.dealer.name} · {reject.car.brand} {reject.car.model}</p>
          <label className="field">{t('Səbəb (dilerə görünmür, auditdə qalır)')}<textarea name="note" maxLength={500} /></label>
          <div className="acts"><button type="button" className="btn ghost" onClick={() => setReject(null)}>{t('Ləğv et')}</button><button className="btn danger">{t('Rədd et')}</button></div>
        </form>}
      </Modal>
    </>
  );
}

// ---------------- Analytics ----------------
interface Report {
  from: string; to: string;
  kpi: { sales: number; salesValue: number; margin: number | null; avgAgeAtSale: number | null; reservations: number; conversion: number | null; cancelled: number; expired: number; rejected: number; blockedHours: number; riskyDealers: number; freeStock: number; freeStockValue: number };
  byTier: { tier: TierId; stock: number; sold: number }[];
  models: { brand: string; model: string; sold: number; value: number }[];
  trend: { period: string; sold: number; value: number; reservations: number; failed: number }[];
  dealers: { dealerId: string; dealer: string; voen: string; active: boolean; reservations: number; sold: number; cancelled: number; expired: number; rejected: number; active_: number; conversion: number | null; blockedHours: number; avgHoursToCancel: number | null; salesValue: number; risk: boolean }[];
  failed: { id: string; dealer: string; car: string; year: number; vin: string; status: 'CANCELLED' | 'EXPIRED' | 'REJECTED'; createdAt: string; heldHours: number; note: string | null; decidedBy: string | null }[];
  sales: { soldAt: string; dealer: string; car: string; year: number; vin: string; ageAtSale: number; tier: TierId | null; price: number; dealerPrice: number; margin: number | null }[];
  risk: { minFailed: number; maxConversion: number };
  ranking: { dealerId: string; dealer: string; sold: number; avgAge: number | null; failed: number; target: number | null; targetPct: number | null; rank: number }[];
}
const FAILED: Record<string, [string, string]> = { CANCELLED: ['Diler ləğv etdi', 'tag res'], EXPIRED: ['Vaxtı bitdi (48 saat)', 'tag'], REJECTED: ['Rədd edildi', 'tag'] };
const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n * 100)}%`);

function Reports() {
  const cur = new Date().toISOString().slice(0, 7);
  const [from, setFrom] = useState(cur);
  const [to, setTo] = useState(cur);
  const q = `from=${from}&to=${to < from ? from : to}`;
  const [r] = useData<Report>(`/admin/reports?${q}`);
  const maxT = Math.max(1, ...(r?.trend.map((tq) => Math.max(tq.sold, tq.failed)) ?? [1]));
  return (
    <>
      <div className="hd"><h2>{t('Analitika və hesabat')}</h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input className="sel" type="month" value={from} max={cur} onChange={(e) => e.target.value && setFrom(e.target.value)} aria-label={t('Başlanğıc ay')} />
          <span className="hint">–</span>
          <input className="sel" type="month" value={to} min={from} max={cur} onChange={(e) => e.target.value && setTo(e.target.value)} aria-label={t('Son ay')} />
          <a className="btn" href={`/api/admin/reports/export?${q}`} download>{t('Excel-ə çıxar')}</a>
        </div>
      </div>
      {!r ? <Spinner /> : <>
        <div className="kpis">
          <div className="kpi"><b>{r.kpi.sales}</b><span>{t('Satış ·')}{' '}{money(r.kpi.salesValue)}</span></div>
          {r.kpi.margin !== null && <div className="kpi"><b>{money(r.kpi.margin).replace(' ₼', '')}</b><span>{t('Marja (Promo 2 − Promo 3), ₼')}</span></div>}
          <div className="kpi"><b>{r.kpi.conversion === null ? '—' : `${r.kpi.conversion}%`}</b><span>{t('Rezervdən satışa çevrilmə ·')}{' '}{r.kpi.reservations}{' '}{t('rezerv')}</span></div>
          <div className="kpi"><b>{r.kpi.cancelled + r.kpi.expired + r.kpi.rejected}</b><span>{t('Satışsız rezerv:')}{' '}{r.kpi.cancelled}{' '}{t('ləğv,')}{' '}{r.kpi.expired}{' '}{t('vaxtı bitdi,')}{' '}{r.kpi.rejected}{' '}{t('rədd')}</span></div>
          <div className="kpi"><b>{Math.round(r.kpi.blockedHours)}</b><span>{t('Stokun satışsız məşğul saxlandığı saat')}</span></div>
          <div className="kpi"><b style={{ color: r.kpi.riskyDealers ? 'var(--acc)' : undefined }}>{r.kpi.riskyDealers}</b><span>{t('Riskli diler')}</span></div>
          <div className="kpi"><b>{r.kpi.avgAgeAtSale ?? '—'}</b><span>{t('Satışda orta yaş, gün')}</span></div>
          <div className="kpi"><b>{r.kpi.freeStock}</b><span>{t('Hazırda free stock ·')}{' '}{money(r.kpi.freeStockValue)}</span></div>
        </div>

        <div className="split">
          <section className="rule">
            <h3 style={{ fontSize: 18, marginBottom: 12 }}>{t('Son 6 ay')}</h3>
            <div className="bars" role="img" aria-label={t('Son 6 ayda satış və satışsız rezervlər')}>
              {r.trend.map((tq) => (
                <div key={tq.period} className="tbar">
                  <div className="cols">
                    <i style={{ height: `${(tq.sold / maxT) * 100}%`, background: 'var(--acc)' }} title={t('{n} satış', { n: tq.sold })} />
                    <i style={{ height: `${(tq.failed / maxT) * 100}%`, background: '#a3a3a3' }} title={t('{n} satışsız rezerv', { n: tq.failed })} />
                  </div>
                  <b>{tq.sold}</b><span>{periodLabel(tq.period).slice(0, 3)}</span>
                </div>
              ))}
            </div>
            <div className="legend"><span><i style={{ background: 'var(--acc)' }} />{t('Satış')}</span><span><i style={{ background: '#a3a3a3' }} />{t('Satışsız rezerv (ləğv, vaxtı bitən, rədd)')}</span></div>
          </section>
          <section className="rule">
            <h3 style={{ fontSize: 18, marginBottom: 12 }}>{t('Bölmələr üzrə')}</h3>
            <table><thead><tr><th>{t('Bölmə')}</th><th className="n">{t('Hazırda stokda')}</th><th className="n">{t('Dövrdə satılıb')}</th></tr></thead>
              <tbody>{r.byTier.map((tq) => <tr key={tq.tier}><td>{tierLabel(tq.tier)}</td><td className="n">{tq.stock}</td><td className="n">{tq.sold}</td></tr>)}</tbody></table>
            {r.models.length > 0 && <>
              <h3 style={{ fontSize: 18, margin: '18px 0 8px' }}>{t('Ən çox satılan modellər')}</h3>
              <table><tbody>{r.models.slice(0, 5).map((m) => <tr key={m.brand + m.model}><td>{m.brand} {m.model}</td><td className="n">{m.sold}</td><td className="n">{money(m.value)}</td></tr>)}</tbody></table>
            </>}
          </section>
        </div>

        <h2 style={{ fontSize: 22, margin: '28px 0 6px' }}>{t('Diler reytinqi və hədəflər')}</h2>
        <p className="hint" style={{ marginBottom: 10 }}>{t('Sıralama: satış sayı, bərabər olduqda daha köhnə stok satan, sonra daha az uğursuz rezervi olan diler öndədir. Aylıq hədəf "Dilerlər" tabında təyin olunur')}{r.from !== r.to ? t(', bir neçə ay seçiləndə hədəf aylara vurulur') : ''}.</p>
        {!r.ranking.length ? <div className="empty">{t('Aktiv diler yoxdur')}</div> : (
          <div className="scroll"><table className="stack"><thead><tr><th className="n">{t('Yer')}</th><th>{t('Diler')}</th><th className="n">{t('Satış')}</th><th className="n">{t('Orta yaş')}</th><th className="n">{t('Uğursuz rezerv')}</th><th>{t('Hədəf')}</th></tr></thead>
            <tbody>{r.ranking.map((x) => (
              <tr key={x.dealerId}>
                <td className="n" data-l={t('Yer')}><b style={{ color: x.rank <= 3 && x.sold ? 'var(--acc)' : undefined }}>{x.rank}</b></td>
                <td data-l={t('Diler')}><b>{x.dealer}</b></td>
                <td className="n" data-l={t('Satış')}>{x.sold}</td>
                <td className="n" data-l={t('Orta yaş')}>{x.avgAge !== null ? t('{n} gün', { n: x.avgAge }) : '—'}</td>
                <td className="n" data-l={t('Uğursuz')}>{x.failed}</td>
                <td data-l={t('Hədəf')}>{x.target ? <div style={{ display: 'grid', gap: 4, minWidth: 140 }}><span className="n" style={{ fontSize: 13 }}>{x.sold} / {x.target} · {x.targetPct}%</span><div className="bar"><b style={{ width: `${Math.min(100, x.targetPct ?? 0)}%`, background: (x.targetPct ?? 0) >= 100 ? '#1f9d55' : undefined }} /></div></div> : <span className="hint">{t('Təyin edilməyib')}</span>}</td>
              </tr>
            ))}</tbody></table></div>
        )}

        <h2 style={{ fontSize: 22, margin: '28px 0 6px' }}>{t('Dilerlər üzrə davranış')}</h2>
        <p className="hint" style={{ marginBottom: 10 }}>{t('"Riskli": dövrdə')}{' '}{r.risk.minFailed}{' '}{t('və ya daha çox satışsız rezerv və çevrilmə')}{' '}{Math.round(r.risk.maxConversion * 100)}{t('%-dən az. Belə dilerlər stoku tez-tez məşğul saxlayır.')}</p>
        {!r.dealers.length ? <div className="empty">{t('Bu dövrdə aktivlik yoxdur')}</div> : (
          <div className="scroll"><table className="stack"><thead><tr><th>{t('Diler')}</th><th className="n">{t('Rezerv')}</th><th className="n">{t('Satış')}</th><th className="n">{t('Ləğv')}</th><th className="n">{t('Vaxtı bitdi')}</th><th className="n">{t('Rədd')}</th><th className="n">{t('Çevrilmə')}</th><th className="n">{t('Satışsız məşğul')}</th><th className="n">{t('Satış dəyəri')}</th><th /></tr></thead>
            <tbody>{r.dealers.map((d) => (
              <tr key={d.dealerId}>
                <td data-l={t('Diler')}><b>{d.dealer}</b><br /><span className="hint mono">{d.voen}</span></td>
                <td className="n" data-l={t('Rezerv')}>{d.reservations}{d.active_ ? <span className="hint"> ({d.active_}{' '}{t('aktiv)')}</span> : null}</td>
                <td className="n" data-l={t('Satış')}>{d.sold}</td>
                <td className="n" data-l={t('Ləğv')}>{d.cancelled}{d.avgHoursToCancel !== null && <><br /><span className="hint">{t('orta')}{' '}{d.avgHoursToCancel}{' '}{t('saat sonra')}</span></>}</td>
                <td className="n" data-l={t('Vaxtı bitdi')}>{d.expired}</td>
                <td className="n" data-l={t('Rədd')}>{d.rejected}</td>
                <td className="n" data-l={t('Çevrilmə')}>{pct(d.conversion)}</td>
                <td className="n" data-l={t('Satışsız məşğul')}>{Math.round(d.blockedHours)}{' '}{t('saat')}</td>
                <td className="n" data-l={t('Satış dəyəri')}>{money(d.salesValue)}</td>
                <td data-l="">{d.risk ? <span className="tag res">{t('Riskli')}</span> : !d.active ? <span className="tag">{t('Bloklanıb')}</span> : null}</td>
              </tr>
            ))}</tbody></table></div>
        )}

        <h2 style={{ fontSize: 22, margin: '28px 0 10px' }}>{t('Stoku satışsız məşğul saxlayan rezervlər')}</h2>
        {!r.failed.length ? <div className="empty">{t('Bu dövrdə yoxdur')}</div> : (
          <div className="scroll"><table className="stack"><thead><tr><th>{t('Rezerv vaxtı')}</th><th>{t('Diler')}</th><th>{t('Maşın')}</th><th>{t('Nəticə')}</th><th className="n">{t('Məşğul saat')}</th><th>{t('Qeyd')}</th></tr></thead>
            <tbody>{r.failed.map((f) => (
              <tr key={f.id}>
                <td className="n" data-l={t('Vaxt')}>{dt(f.createdAt)}</td>
                <td data-l={t('Diler')}>{f.dealer}</td>
                <td data-l={t('Maşın')}>{f.car} · {f.year}<br /><span className="hint mono">{f.vin}</span></td>
                <td data-l={t('Nəticə')}><span className={FAILED[f.status][1]}>{t(FAILED[f.status][0])}</span></td>
                <td className="n" data-l={t('Məşğul')}>{f.heldHours}</td>
                <td data-l={t('Qeyd')} className="hint">{[f.note, f.decidedBy].filter(Boolean).join(' · ')}</td>
              </tr>
            ))}</tbody></table></div>
        )}

        <h2 style={{ fontSize: 22, margin: '28px 0 10px' }}>{t('Satışlar')}</h2>
        {!r.sales.length ? <div className="empty">{t('Bu dövrdə satış yoxdur')}</div> : (
          <div className="scroll"><table className="stack"><thead><tr><th>{t('Tarix')}</th><th>{t('Diler')}</th><th>{t('Maşın')}</th><th className="n">{t('Yaş')}</th><th className="n">{t('Satış qiyməti')}</th><th className="n">{t('Diler qiyməti')}</th>{r.kpi.margin !== null && <th className="n">{t('Marja')}</th>}</tr></thead>
            <tbody>{r.sales.map((s) => (
              <tr key={s.vin}>
                <td className="n" data-l={t('Tarix')}>{dt(s.soldAt)}</td><td data-l={t('Diler')}>{s.dealer}</td>
                <td data-l={t('Maşın')}>{s.car} · {s.year}<br /><span className="hint mono">{s.vin}</span></td>
                <td className="n" data-l={t('Yaş')}>{s.ageAtSale}{' '}{t('gün')}</td><td className="n" data-l={t('Satış')}>{money(s.price)}</td><td className="n" data-l={t('Diler')}>{money(s.dealerPrice)}</td>
                {s.margin !== null && <td className="n" data-l={t('Marja')} style={{ color: s.margin < 0 ? 'var(--acc)' : undefined }}>{money(s.margin)}</td>}
              </tr>
            ))}</tbody></table></div>
        )}
      </>}
    </>
  );
}

// ---------------- Dealers ----------------
interface DealerRow { id: string; name: string; voen: string; contactName: string; phone: string; active: boolean; monthlyTarget: number | null; riskExempt: boolean; limits: { restricted: boolean; risky: boolean; max: number; hours: number; failed: number; conversion: number | null }; lastLoginAt: string | null; blockedAt: string | null; blockedReason: string | null; accountManager: { id: string; name: string }; pendingFirstLogin: boolean; locked: boolean; monthSales: number; activeReservations: number; progress: { open: Record<TierId, boolean>; highestOpen: TierId } }
interface AdminRow { id: string; name: string; email: string; role: AdminMe['role']; permissions: Permission[]; active: boolean; digestEmail: boolean; escalations: boolean }
interface TempPw { name: string; voen: string; tempPassword: string; tempPasswordExpiresAt: string }

function Dealers({ me }: { me: AdminMe }) {
  const [list, reload] = useData<DealerRow[]>('/admin/dealers');
  const [admins] = useData<AdminRow[]>('/admin/admins');
  const [edit, setEdit] = useState<DealerRow | 'new' | null>(null);
  const [block, setBlock] = useState<DealerRow | null>(null);
  const [pw, setPw] = useState<TempPw | null>(null);
  const [q, setQ] = useState('');
  const act = useAction();
  const toast = useToast();
  const manage = can(me, 'DEALERS_MANAGE');
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const raw = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const f: Record<string, unknown> = { ...raw, monthlyTarget: raw.monthlyTarget ? Number(raw.monthlyTarget) : null, riskExempt: raw.riskExempt === 'on' };
    try {
      if (edit === 'new') { setPw(await api.post<TempPw>('/admin/dealers', f)); }
      else if (edit) { const { voen, ...rest } = f; await api.patch(`/admin/dealers/${edit.id}`, me.role === 'SUPER_ADMIN' && voen !== edit.voen ? f : rest); toast(t('Məlumatlar yeniləndi')); }
      setEdit(null); reload();
    } catch (e2) { toast((e2 as Error).message); }
  };
  const rows = (list ?? []).filter((x) => !q || `${x.name} ${x.voen}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <div className="hd"><h2>{t('Dilerlər')}</h2>{manage && <button className="btn" onClick={() => setEdit('new')}>{t('+ Diler əlavə et')}</button>}</div>
      <div className="filters"><input className="sel" placeholder={t('Ad və ya VÖEN axtar')} value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: '1 1 240px' }} /></div>
      {!list ? <Spinner /> : (
        <div className="scroll"><table className="stack"><thead><tr><th>{t('Diler')}</th><th>{t('VÖEN')}</th><th>{t('Əlaqə')}</th><th>{t('Account menecer')}</th><th>{t('Bu ay')}</th><th>{t('Açıq bölmələr')}</th><th>{t('Hesab')}</th><th /></tr></thead>
          <tbody>{rows.map((x) => (
            <tr key={x.id}>
              <td data-l={t('Diler')}><b>{x.name}</b></td>
              <td className="n mono" data-l={t('VÖEN')}>{x.voen}</td>
              <td data-l={t('Əlaqə')}>{x.contactName}<br /><span className="hint" style={{ whiteSpace: 'nowrap' }}>{x.phone}</span></td>
              <td data-l={t('Menecer')}>{x.accountManager.name}</td>
              <td className="n" data-l={t('Bu ay')}>{x.monthSales}{x.monthlyTarget ? ` / ${x.monthlyTarget}` : ''}{' '}{t('satış ·')}{' '}{x.activeReservations}{' '}{t('rezerv')}{x.monthlyTarget ? <><br /><span className="hint">{t('hədəf')}{' '}{x.monthlyTarget}</span></> : null}</td>
              <td data-l={t('Bölmələr')}><div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><div className="mini">{([90, 70, 50, 30] as TierId[]).map((tq) => <i key={tq} className={x.progress.open[tq] ? 'on' : ''} />)}</div><span className="n" style={{ fontSize: 13 }}>{x.progress.highestOpen}+</span></div></td>
              <td data-l={t('Hesab')}>{!x.active ? <span className="tag res" title={x.blockedReason ?? ''}>{t('Bloklanıb')}</span> : x.locked ? <span className="tag res">{t('Müvəqqəti kilid')}</span> : x.pendingFirstLogin ? <span className="tag">{t('İlk giriş gözlənilir')}</span> : <span className="tag sold">{t('Aktiv')}</span>}{x.active && x.limits?.risky && <><br /><span className={`tag${x.limits.restricted ? ' res' : ''}`} title={`Son 30 gündə ${x.limits.failed} rezerv satışsız bitib, çevrilmə ${Math.round((x.limits.conversion ?? 0) * 100)}%`}>{x.limits.restricted ? `Limit: ${x.limits.max} rezerv, ${x.limits.hours} saat` : t('Riskli · istisna')}</span></>}{x.lastLoginAt && <div className="hint">{t('Son giriş')}{' '}{dt(x.lastLoginAt)}</div>}{!x.active && x.blockedReason && <div className="hint" style={{ maxWidth: 220 }}>{x.blockedReason}</div>}</td>
              <td data-l=""><div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                {manage && <button className="btn sm ghost" onClick={() => setEdit(x)}>{t('Düzəliş')}</button>}
                {manage && <button className="btn sm ghost" onClick={() => act(async () => { setPw(await api.post<TempPw>(`/admin/dealers/${x.id}/reset-password`)); reload(); })}>{t('Parolu sıfırla')}</button>}
                {can(me, 'DEALERS_BLOCK') && (x.active
                  ? <button className="btn sm danger" onClick={() => setBlock(x)}>{t('Blokla')}</button>
                  : <button className="btn sm ghost" onClick={() => act(() => api.post(`/admin/dealers/${x.id}/unblock`), t('{d} blokdan çıxarıldı', { d: x.name })).then(reload)}>{t('Blokdan çıxar')}</button>)}
              </div></td>
            </tr>
          ))}</tbody></table></div>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)}>
        {edit && <form onSubmit={save}>
          <h2 style={{ fontSize: 22 }}>{edit === 'new' ? t('Yeni diler qeydiyyatı') : edit.name}</h2>
          <label className="field">{t('Şirkət adı')}<input name="name" required minLength={2} defaultValue={edit !== 'new' ? edit.name : ''} /></label>
          <label className="field">{t('VÖEN (giriş adı)')}<input name="voen" required inputMode="numeric" pattern="[0-9]{10}" maxLength={10} defaultValue={edit !== 'new' ? edit.voen : ''} disabled={edit !== 'new' && me.role !== 'SUPER_ADMIN'} title={edit !== 'new' && me.role !== 'SUPER_ADMIN' ? t('VÖEN-i yalnız super admin dəyişə bilər') : undefined} /></label>
          <label className="field">{t('Əlaqədar şəxs')}<input name="contactName" required defaultValue={edit !== 'new' ? edit.contactName : ''} /></label>
          <label className="field">{t('Mobil nömrə (SMS OTP)')}<input name="phone" required placeholder="+994 50 555 00 00" defaultValue={edit !== 'new' ? edit.phone : ''} /></label>
          <label className="field">{t('Account menecer')}<select name="accountManagerId" required defaultValue={edit !== 'new' ? edit.accountManager.id : me.id}>{admins?.filter((a) => a.active).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
          <label className="field">{t('Aylıq satış hədəfi (istəyə görə)')}<input name="monthlyTarget" type="number" min={1} max={500} step={1} placeholder={t('məs. 3')} defaultValue={edit !== 'new' && edit.monthlyTarget ? edit.monthlyTarget : ''} /></label>
          <label className="chk"><input type="checkbox" name="riskExempt" defaultChecked={edit !== 'new' && edit.riskExempt} /><span>{t('Avtomatik limitdən azad et')}<small>{t('Son 30 gündə 3+ rezerv satışsız bitib və çevrilmə 40%-dən aşağıdırsa, limit avtomatik 1 rezerv və 24 saata enir. Bu dilerə tətbiq olunmasın.')}</small></span></label>
          {edit === 'new' && <p className="hint">{t('Sistem birdəfəlik parol yaradacaq. İlk girişdə diler öz parolunu təyin edəcək.')}</p>}
          {edit !== 'new' && <p className="hint">{t('Nömrə dəyişsə, dilerin açıq sessiyaları bağlanır.')}</p>}
          <div className="acts"><button type="button" className="btn ghost" onClick={() => setEdit(null)}>{t('Ləğv et')}</button><button className="btn">{edit === 'new' ? t('Qeydiyyatdan keçir') : 'Saxla'}</button></div>
        </form>}
      </Modal>
      <Modal open={!!block} onClose={() => setBlock(null)}>
        {block && <form onSubmit={async (e) => { e.preventDefault(); const reason = String(new FormData(e.currentTarget).get('reason')); if (await act(() => api.post(`/admin/dealers/${block.id}/block`, { reason }), t('{d} bloklandı', { d: block.name }))) { setBlock(null); reload(); } }}>
          <h2 style={{ fontSize: 22 }}>{block.name}{' '}{t('bloklansın?')}</h2>
          <p className="hint">{t('Diler dərhal sistemdən çıxarılacaq, yenidən daxil ola bilməyəcək. Aktiv rezervləri (')}{block.activeReservations}{t(') ləğv olunacaq və maşınlar digər dilerlər üçün açılacaq.')}</p>
          <label className="field">{t('Səbəb (məcburi)')}<textarea name="reason" required minLength={3} maxLength={500} /></label>
          <div className="acts"><button type="button" className="btn ghost" onClick={() => setBlock(null)}>{t('Ləğv et')}</button><button className="btn danger">{t('Blokla')}</button></div>
        </form>}
      </Modal>
      <Modal open={!!pw} onClose={() => setPw(null)}>
        {pw && <form method="dialog">
          <h2 style={{ fontSize: 22 }}>{t('Birdəfəlik parol')}</h2>
          <p style={{ margin: 0 }}>{pw.name}{' '}{t('· giriş adı (VÖEN):')}{' '}<b className="mono">{pw.voen}</b></p>
          <div style={{ font: '500 26px/1 ui-monospace,Menlo,monospace', letterSpacing: '.08em', background: 'var(--panel)', padding: 16, borderRadius: 10, textAlign: 'center', userSelect: 'all' }}>{pw.tempPassword}</div>
          <p className="hint">{t('Parol yalnız indi göstərilir və')}{' '}{dt(pw.tempPasswordExpiresAt)}{t('-ə qədər etibarlıdır. Dilerə ayrıca kanalla (şəxsən və ya zəng ilə) çatdırın, e-poçt və ya mesajla göndərməyin.')}</p>
          <div className="acts"><button className="btn">{t('Bağla')}</button></div>
        </form>}
      </Modal>
    </>
  );
}

// ---------------- Stock ----------------
interface CarRow { id: string; vin: string; brand: string; model: string; trim: string; year: number; color: string; location?: string; condition?: string; arrivalDate: string; price: number; promo1Price: number; promo2Price: number; promo3Price: number | null; previousPromo2Price: number | null; status: string; age: number; tier: TierId | null; dealer: string | null; pendingPrice?: boolean }
interface Summary { available: number; reserved: number; soldThisMonth: number; value: number; byTier: Record<TierId, number>; lastImport: { at: string; fileName: string; mode: string; added: number; updated: number; removed: number } | null; fx?: { currency: 'USD' | 'AZN'; rate: number } }
const STATUS: Record<string, [string, string]> = { AVAILABLE: ['Açıq', 'tag'], RESERVED: ['Rezerv', 'tag res'], SOLD: ['Satılıb', 'tag sold'], REMOVED: ['Stokdan çıxıb', 'tag'] };

function Stock({ me }: { me: AdminMe }) {
  const [tier, setTier] = useState('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [list, reload] = useData<CarRow[]>(`/admin/stock?${new URLSearchParams({ ...(tier && { tier }), ...(status && { status }), ...(q && { q }) })}`);
  const [sum, reloadSum] = useData<Summary>('/admin/stock/summary');
  const [mode, setMode] = useState('DAILY');
  const [result, setResult] = useState<{ added: number; updated: number; removed: number; errors: { row: number; message: string; warning?: boolean }[]; fx?: { currency: 'USD' | 'AZN'; rate: number } } | null>(null);
  const [price, setPrice] = useState<CarRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [requests, reloadRequests] = useData<PriceReq[]>('/admin/price-requests');
  const toast = useToast();
  const cost = can(me, 'COST_VIEW');
  const upload = async (file: File) => {
    const f = new FormData(); f.append('file', file); f.append('mode', mode);
    setBusy(true);
    try { setResult(await api.upload('/admin/stock/import', f)); reload(); reloadSum(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const col = ['#F24141', '#1e1e1e', '#6b6b6b', '#a3a3a3'];
  const tiers: TierId[] = [90, 70, 50, 30];
  const total = sum ? tiers.reduce((a, tq) => a + sum.byTier[tq], 0) || 1 : 1;
  return (
    <>
      {sum && <div className="kpis">
        <div className="kpi"><b>{sum.available}</b><span>{t('Satışa açıq')}</span></div>
        <div className="kpi"><b>{sum.reserved}</b><span>{t('Rezervdə')}</span></div>
        <div className="kpi"><b>{sum.soldThisMonth}</b><span>{t('Bu ay satılıb')}</span></div>
        <div className="kpi"><b>{money(sum.value).replace(' ₼', '')}</b><span>{t('Free stock dəyəri (satış qiyməti), ₼')}</span></div>
      </div>}
      {can(me, 'STOCK_IMPORT') && (
        <div className="rule" style={{ marginBottom: 24, display: 'grid', gap: 10 }}>
          <h3 style={{ fontSize: 18 }}>{t('Excel ilə stok yükləmə')}</h3>
          <p>{sum?.lastImport ? <>{t('Son yükləmə:')}{' '}{dt(sum.lastImport.at)} · {sum.lastImport.fileName} · {sum.lastImport.added}{' '}{t('yeni,')}{' '}{sum.lastImport.updated}{' '}{t('yenilənən')}{sum.lastImport.removed ? t(', {n} çıxarılan', { n: sum.lastImport.removed }) : ''}.</> : t('Hələ yükləmə edilməyib.')}</p>
          <p>{t('Sütunlar:')}{' '}<b>{t('VIN, Brand, Model, Grade, Produc. Year, Color, Days in stock, Promo 1, Promo 3')}</b>{t('. İstəyə bağlı: Satış qiyməti (yoxdursa Promo 1 götürülür), Promo 2 (yoxdursa Promo 1 − 1%), Location, Status (Damaged olanlar "Zədəli" nişanı ilə göstərilir). Marka: Toyota, Mazda, Mitsubishi və ya BYD; trade-in maşınlar yüklənmir. Eyni VIN yenidən yüklənəndə məlumatlar yenilənir.')}</p>
          {sum?.fx && <p>{sum.fx.currency === 'USD' ? <b>{t('Fayldakı qiymətlər dollarla qəbul edilir və yükləmə anında 1 USD = {r} AZN kursu ilə manata çevrilir.', { r: sum.fx.rate })}</b> : <b>{t('Fayldakı qiymətlər manatla qəbul edilir.')}</b>}{me.role === 'SUPER_ADMIN' && <>{' '}{t('Valyuta və kurs "Parametrlər" bölməsindədir.')}</>}</p>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <select className="sel" value={mode} onChange={(e) => setMode(e.target.value)} aria-label={t('Yükləmə növü')}>
              <option value="DAILY">{t('Gündəlik: əlavə et və yenilə')}</option>
              {me.role === 'SUPER_ADMIN' && <option value="FULL">{t('Tam: faylda olmayan açıq maşınları çıxar')}</option>}
            </select>
            <label className="btn" style={{ cursor: busy ? 'default' : 'pointer' }}>{busy ? t('Yüklənir…') : t('Excel faylı seç (.xlsx)')}<input type="file" accept=".xlsx" hidden disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f); }} /></label>
          </div>
          <div><button className="btn sm ghost" onClick={() => setHistoryOpen(true)}>{t('Yükləmə tarixçəsi və geri qaytarma')}</button></div>
          {result && <div className="banner">
            <b>{result.added}{' '}{t('yeni,')}{' '}{result.updated}{' '}{t('yenilənən')}{result.removed ? t(', {n} stokdan çıxarılan', { n: result.removed }) : ''}.</b>{result.fx?.currency === 'USD' && <>{' '}{t('Kurs: 1 USD = {r} AZN.', { r: result.fx.rate })}</>}
            {result.errors.length > 0 && <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{result.errors.slice(0, 20).map((x, i) => <li key={i}>{t('Sətir')}{' '}{x.row}: {x.message}{x.warning ? '' : t(' (yüklənmədi)')}</li>)}{result.errors.length > 20 && <li>{t('və daha')}{' '}{result.errors.length - 20}{' '}{t('sətir…')}</li>}</ul>}
          </div>}
        </div>
      )}
      {requests && requests.length > 0 && <PriceRequests me={me} list={requests} onDone={() => { reloadRequests(); reload(); }} />}
      <div className="hd"><h2>{t('Ageing üzrə stok')}</h2></div>
      {sum && <>
        <div className="dist">{tiers.map((tq, i) => sum.byTier[tq] ? <div key={tq} style={{ width: `${(sum.byTier[tq] / total) * 100}%`, background: col[i] }}>{sum.byTier[tq]}</div> : null)}</div>
        <div className="legend">{tiers.map((tq, i) => <span key={tq}><i style={{ background: col[i] }} />{tierLabel(tq)}</span>)}</div>
      </>}
      <div className="filters">
        <input className="sel" placeholder={t('VIN, marka, model və ya komplektasiya')} value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: '1 1 220px' }} />
        <select className="sel" value={tier} onChange={(e) => setTier(e.target.value)} aria-label={t('Bölmə')}><option value="">{t('Bütün bölmələr')}</option>{tiers.map((tq) => <option key={tq} value={tq}>{tierLabel(tq)}</option>)}</select>
        <select className="sel" value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('Status')}><option value="">{t('Aktiv stok')}</option><option value="AVAILABLE">{t('Açıq')}</option><option value="RESERVED">{t('Rezerv')}</option><option value="SOLD">{t('Satılıb')}</option><option value="REMOVED">{t('Stokdan çıxıb')}</option></select>
      </div>
      {!list ? <Spinner /> : !list.length ? <div className="empty">{t('Nəticə yoxdur')}</div> : (
        <Paged items={list} size={50} resetKey={`${q}|${tier}|${status}`}>{(rows) => <div className="scroll"><table className="stack"><thead><tr><th>{t('Maşın')}</th><th>{t('VIN')}</th><th>{t('Stokda')}</th><th>{t('Satış')}</th><th>{t('Promo 1')}</th><th>{t('Promo 2')}</th>{cost && <th>{t('Promo 3')}</th>}<th>{t('Status')}</th><th /></tr></thead>
          <tbody>{rows.map((c) => (
            <tr key={c.id}>
              <td data-l={t('Maşın')}><b>{c.brand} {c.model}</b> · {c.year}{c.condition === 'DAMAGED' && <>{' '}<span className="tag dmg">{t('Zədəli')}</span></>}<br /><span className="hint">{[c.trim, c.color, placeLabel(c.location ?? '')].filter((x) => x && x !== '—').join(' · ')}</span></td>
              <td className="n mono" data-l={t('VIN')}>{c.vin}</td>
              <td className="n" data-l={t('Stokda')}>{c.age}{' '}{t('gün')}<br /><span className="hint">{c.tier ? tierLabel(c.tier) : t('30 gündən az')}</span></td>
              <td className="n" data-l={t('Satış')}>{money(c.price)}</td>
              <td className="n" data-l={t('Promo 1')}>{money(c.promo1Price)}</td>
              <td className="n" data-l={t('Promo 2')}>{c.previousPromo2Price && <s className="hint">{money(c.previousPromo2Price)}</s>} {money(c.promo2Price)}</td>
              {cost && <td className="n" data-l={t('Promo 3')}>{c.promo3Price !== null ? money(c.promo3Price) : '—'}</td>}
              <td data-l={t('Status')}><span className={STATUS[c.status][1]}>{t(STATUS[c.status][0])}{c.dealer ? ` · ${c.dealer}` : ''}</span>{c.pendingPrice && <><br /><span className="tag res">{t('Qiymət təsdiq gözləyir')}</span></>}</td>
              <td data-l="">{can(me, 'STOCK_IMPORT') && c.status !== 'SOLD' && <button className="btn sm ghost" onClick={() => setPrice(c)}>{t('Qiymət')}</button>}</td>
            </tr>
          ))}</tbody></table></div>}</Paged>
      )}
      <Modal open={!!price} onClose={() => setPrice(null)}>
        {price && <form onSubmit={async (e) => {
          e.preventDefault();
          const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
          const body = { price: Number(f.price), promo1Price: Number(f.promo1Price), ...(cost ? { promo3Price: Number(f.promo3Price) } : {}) };
          try {
            const out = await api.patch<{ pending: boolean }>(`/admin/stock/${price.id}/prices`, body);
            toast(out.pending ? t('Promo 2 maya dəyərindən aşağı düşür. Dəyişiklik ikinci adminin təsdiqini gözləyir.') : t('Qiymətlər yeniləndi'));
            setPrice(null); reload(); reloadRequests();
          } catch (e2) { toast((e2 as Error).message); }
        }}>
          <h2 style={{ fontSize: 22 }}>{price.brand} {price.model} {price.trim}</h2>
          <p className="hint mono">{price.vin}</p>
          <label className="field">{t('Satış qiyməti (salon), ₼')}<input name="price" type="number" min={1} step={1} required defaultValue={price.price} /></label>
          <label className="field">{t('Promo 1 (müştəri üçün maksimum endirim), ₼')}<input name="promo1Price" type="number" min={1} step={1} required defaultValue={price.promo1Price} /></label>
          <p className="hint">{t('Promo 2 avtomatik: Promo 1 − 1%. Promo 2 azalanda dilerlərə "Endirim" kimi göstərilir, maşını seçilmişlərə əlavə edən dilerlərə SMS gedir. Promo 2 maya dəyərindən (Promo 3) aşağı düşərsə, dəyişiklik ikinci admin təsdiqləyənə qədər tətbiq olunmur.')}</p>
          {cost && <label className="field">{t('Promo 3 (maya + landed cost), ₼')}<input name="promo3Price" type="number" min={1} step={1} required defaultValue={price.promo3Price ?? undefined} /></label>}
          <div className="acts"><button type="button" className="btn ghost" onClick={() => setPrice(null)}>{t('Ləğv et')}</button><button className="btn">{t('Saxla')}</button></div>
        </form>}
      </Modal>
      <Modal open={historyOpen} onClose={() => setHistoryOpen(false)} wide>
        {historyOpen && <ImportHistory me={me} onClose={() => setHistoryOpen(false)} onRolledBack={() => { reload(); reloadSum(); }} />}
      </Modal>
    </>
  );
}

// ---------------- Price approvals (four-eyes) ----------------
interface PriceReq { id: string; status: string; createdAt: string; requestedBy: string; requestedById: string; car: { id: string; vin: string; brand: string; model: string; trim: string; year: number; age: number; price: number; promo1Price: number; promo2Price: number }; price: number; promo1Price: number; promo2Price: number; promo3Price: number | null; belowCostBy: number | null }

// ---------------- Special orders (dealers see their own under "Sifarişlərim") ----------------
interface OrderRow { id: string; orderNo: string; orderDate: string; dealerName: string; dealerVoen: string; brand: string; model: string; trim: string; year: number | null; color: string; vin: string; location: string; status: string; eta: string | null; note: string }
const ORDER_ST: [string, string][] = [['ORDERED', 'Sifariş verildi'], ['IN_PRODUCTION', 'İstehsalda'], ['IN_TRANSIT', 'Yoldadır'], ['ARRIVED', 'Gəldi'], ['DELIVERED', 'Təhvil verildi'], ['CANCELLED', 'Ləğv edildi']];
function Orders({ me }: { me: AdminMe }) {
  const [q, setQ] = useState('');
  const [list, reload] = useData<OrderRow[]>(`/admin/orders${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  const [result, setResult] = useState<{ added: number; updated: number; errors: { row: number; message: string }[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState<OrderRow | null>(null);
  const toast = useToast();
  const act = useAction();
  const edit = can(me, 'STOCK_IMPORT');
  const upload = async (file: File) => {
    const f = new FormData(); f.append('file', file);
    setBusy(true);
    try { setResult(await api.upload('/admin/orders/import', f)); reload(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const patch = async (o: OrderRow, body: Record<string, unknown>) => { if (await act(() => api.patch(`/admin/orders/${o.id}`, body), t('Saxlanıldı'))) reload(); };
  return (
    <>
      {edit && (
        <div className="rule" style={{ marginBottom: 24, display: 'grid', gap: 10 }}>
          <h3 style={{ fontSize: 18 }}>{t('Excel ilə xüsusi sifariş yükləmə')}</h3>
          <p>{t('Fayl stok faylı kimidir:')}{' '}<b>{t('Diler VÖEN, VIN, Brand, Model, Grade, Produc. Year, Color, Location')}</b>{t('. İstəyə bağlı: Sifariş №, Sifariş tarixi, Təxmini gəliş, Sifariş statusu (Sifariş verildi / İstehsalda / Yoldadır / Gəldi / Təhvil verildi / Ləğv edildi), Qeyd. Sifariş № yoxdursa, VIN açar kimi götürülür. Eyni sifariş yenidən yüklənəndə məlumatlar yenilənir. Hər diler yalnız öz VÖEN-inə aid sifarişləri "Sifarişlərim" bölməsində görür.')}</p>
          <div><label className="btn" style={{ cursor: busy ? 'default' : 'pointer' }}>{busy ? t('Yüklənir…') : t('Excel faylı seç (.xlsx)')}<input type="file" accept=".xlsx" hidden disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f); }} /></label></div>
          {result && <div className="banner">
            <b>{result.added}{' '}{t('yeni,')}{' '}{result.updated}{' '}{t('yenilənən')}.</b>
            {result.errors.length > 0 && <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{result.errors.slice(0, 20).map((x, i) => <li key={i}>{x.row ? <>{t('Sətir')}{' '}{x.row}: </> : null}{x.message}</li>)}{result.errors.length > 20 && <li>{t('və daha')}{' '}{result.errors.length - 20}{' '}{t('sətir…')}</li>}</ul>}
          </div>}
        </div>
      )}
      <div className="filters"><input className="sel" placeholder={t('Sifariş №, VIN, model, diler və ya VÖEN')} value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: '1 1 260px' }} /></div>
      {!list ? <Spinner /> : !list.length ? <div className="empty">{t('Xüsusi sifariş yoxdur')}</div> : (
        <Paged items={list} size={50} resetKey={q}>{(rows) => <div className="scroll"><table className="stack"><thead><tr><th>{t('Sifariş')}</th><th>{t('Diler')}</th><th>{t('Maşın')}</th><th>{t('Status')}</th><th>{t('Təxmini gəliş')}</th><th /></tr></thead>
          <tbody>{rows.map((o) => <tr key={o.id}>
            <td className="n" data-l={t('Sifariş')}>{d(o.orderDate)}<br /><span className="hint mono">{o.orderNo}</span></td>
            <td data-l={t('Diler')}>{o.dealerName}<br /><span className="hint mono">{o.dealerVoen}</span></td>
            <td data-l={t('Maşın')}>{[o.brand, o.model, o.trim].filter(Boolean).join(' ')}{o.year ? ` · ${o.year}` : ''}{o.color && ` · ${o.color}`}{o.vin && o.vin !== o.orderNo && <><br /><span className="hint mono">{o.vin}</span></>}{o.location && <><br /><span className="hint">{o.location}</span></>}</td>
            <td data-l={t('Status')}>{edit ? <select className="sel" value={o.status} onChange={(e) => patch(o, { status: e.target.value })} aria-label={t('Status')}>{ORDER_ST.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select> : t(ORDER_ST.find(([k]) => k === o.status)?.[1] ?? o.status)}</td>
            <td data-l={t('Təxmini gəliş')}>{edit ? <input className="sel" type="date" defaultValue={o.eta?.slice(0, 10) ?? ''} onBlur={(e) => { const v = e.target.value || null; if (v !== (o.eta?.slice(0, 10) ?? null)) patch(o, { eta: v }); }} aria-label={t('Təxmini gəliş')} /> : o.eta ? d(o.eta) : '—'}</td>
            <td>{edit && <button className="btn sm ghost" onClick={() => setDel(o)}>{t('Sil')}</button>}</td>
          </tr>)}</tbody></table></div>}</Paged>
      )}
      <Modal open={!!del} onClose={() => setDel(null)}>
        {del && <div className="sheet">
          <h2 style={{ fontSize: 22 }}>{t('Sifarişi silək?')}</h2>
          <p>{[del.brand, del.model, del.trim].filter(Boolean).join(' ')} · {del.dealerName} · № {del.orderNo}. {t('Sifariş dilerin "Sifarişlərim" bölməsindən də silinəcək.')}</p>
          <div className="acts"><button className="btn ghost" onClick={() => setDel(null)}>{t('Ləğv et')}</button><button className="btn" onClick={async () => { if (await act(() => api.del(`/admin/orders/${del.id}`), t('Silindi'))) { setDel(null); reload(); } }}>{t('Sil')}</button></div>
        </div>}
      </Modal>
    </>
  );
}

function PriceRequests({ me, list, onDone }: { me: AdminMe; list: PriceReq[]; onDone: () => void }) {
  const act = useAction();
  const approver = can(me, 'PRICE_APPROVE');
  return (
    <section className="rule" style={{ marginBottom: 24, borderColor: 'var(--acc)' }}>
      <h3 style={{ fontSize: 18 }}>{t('Təsdiq gözləyən qiymətlər')}{' '}<span className="badge">{list.length}</span></h3>
      <p className="hint" style={{ margin: '4px 0 10px' }}>{t('Bu dəyişikliklər Promo 2-ni maya dəyərindən aşağı salır. İkinci admin təsdiqləyənə qədər köhnə qiymət qüvvədədir. Öz sorğunuzu təsdiq edə bilməzsiniz.')}</p>
      <div className="scroll"><table className="stack"><thead><tr><th>{t('Maşın')}</th><th className="n">{t('Satış')}</th><th className="n">{t('Promo 1')}</th><th className="n">{t('Promo 2')}</th>{list[0].promo3Price !== null && <th className="n">{t('Maya altında')}</th>}<th>{t('Sorğu')}</th><th /></tr></thead>
        <tbody>{list.map((r) => (
          <tr key={r.id}>
            <td data-l={t('Maşın')}><b>{r.car.brand} {r.car.model}</b> {r.car.trim} · {r.car.year}<br /><span className="hint mono">{r.car.vin} · {r.car.age}{' '}{t('gün')}</span></td>
            <td className="n" data-l={t('Satış')}><s className="hint">{money(r.car.price)}</s><br />{money(r.price)}</td>
            <td className="n" data-l={t('Promo 1')}><s className="hint">{money(r.car.promo1Price)}</s><br />{money(r.promo1Price)}</td>
            <td className="n" data-l={t('Promo 2')}><s className="hint">{money(r.car.promo2Price)}</s><br /><b>{money(r.promo2Price)}</b></td>
            {r.promo3Price !== null && <td className="n" data-l={t('Maya altında')} style={{ color: 'var(--acc)' }}>−{money(r.belowCostBy ?? 0)}</td>}
            <td data-l={t('Sorğu')}>{r.requestedBy}<br /><span className="hint">{dt(r.createdAt)}</span></td>
            <td data-l="">{approver && r.requestedById !== me.id ? <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
              <button className="btn sm ok" onClick={() => act(() => api.post(`/admin/price-requests/${r.id}/approve`), t('Qiymət təsdiqləndi və tətbiq olundu')).then(onDone)}>{t('Təsdiqlə')}</button>
              <button className="btn sm ghost" onClick={() => act(() => api.post(`/admin/price-requests/${r.id}/reject`), t('Sorğu rədd edildi')).then(onDone)}>{t('Rədd et')}</button>
            </div> : <span className="hint">{r.requestedById === me.id ? t('Başqa admin təsdiqləməlidir') : t('Təsdiq icazəsi yoxdur')}</span>}</td>
          </tr>
        ))}</tbody></table></div>
    </section>
  );
}

// ---------------- Import history ----------------
interface Batch { id: string; at: string; fileName: string; mode: 'DAILY' | 'FULL'; source: 'EXCEL' | 'API'; createdBy: string; added: number; updated: number; removed: number; errors: number; rolledBackAt: string | null; rolledBackBy: string | null; canRollback: boolean }
interface Change { vin: string; kind: 'ADDED' | 'UPDATED' | 'REMOVED'; before: Record<string, string | number> | null; after: Record<string, string | number> | null }
const FIELD: Record<string, string> = { brand: 'Marka', model: 'Model', trim: 'Komplektasiya', year: 'İl', color: 'Rəng', mileageKm: 'Yürüş', location: 'Yer', condition: 'Vəziyyət', arrivalDate: 'Giriş tarixi', price: 'Satış', promo1Price: 'Promo 1', promo2Price: 'Promo 2', promo3Price: 'Promo 3', status: 'Status' };
const fmtVal = (k: string, v: string | number | undefined) => (v === undefined ? '—' : /Price$|^price$/.test(k) ? money(Number(v)) : k === 'status' ? t(STATUS[String(v)]?.[0] ?? String(v)) : String(v));

function ImportHistory({ me, onClose, onRolledBack }: { me: AdminMe; onClose: () => void; onRolledBack: () => void }) {
  const [list, reload] = useData<Batch[]>('/admin/stock/imports');
  const [sel, setSel] = useState<Batch | null>(null);
  const [changes] = useData<{ changes: Change[] }>(sel ? `/admin/stock/imports/${sel.id}` : null);
  const [confirm, setConfirm] = useState(false);
  const toast = useToast();
  const rollback = async (b: Batch) => {
    try {
      const out = await api.post<{ restored: number; skipped: { vin: string; reason: string }[] }>(`/admin/stock/imports/${b.id}/rollback`);
      toast(t('Geri qaytarıldı: {n} maşın', { n: out.restored }) + (out.skipped.length ? t('. {n} maşına toxunulmadı (satılıb və ya rezervdədir)', { n: out.skipped.length }) : ''));
      setConfirm(false); setSel(null); reload(); onRolledBack();
    } catch (e) { toast((e as Error).message); }
  };
  return (
    <div className="sheet">
      <div><h2 style={{ fontSize: 24 }}>{sel ? t('Yükləmə: {f}', { f: sel.fileName }) : t('Yükləmə tarixçəsi')}</h2>
        <p className="hint" style={{ margin: '4px 0 0' }}>{sel ? `${dt(sel.at)} · ${sel.createdBy} · ${sel.mode === 'FULL' ? t('tam') : t('gündəlik')}` : t('Hər Excel və ya 1C yükləməsinin nəyi dəyişdiyi. Ən son yükləməni 7 gün ərzində geri qaytarmaq olar (yalnız super admin).')}</p></div>
      {!sel ? (!list ? <Spinner /> : !list.length ? <div className="empty">{t('Hələ yükləmə yoxdur')}</div> : (
        <div className="scroll"><table className="stack"><thead><tr><th>{t('Vaxt')}</th><th>{t('Fayl')}</th><th>{t('Mənbə')}</th><th className="n">{t('Yeni')}</th><th className="n">{t('Dəyişən')}</th><th className="n">{t('Çıxan')}</th><th className="n">{t('Xəta')}</th><th /></tr></thead>
          <tbody>{list.map((b) => (
            <tr key={b.id}>
              <td className="n" data-l={t('Vaxt')}>{dt(b.at)}</td>
              <td data-l={t('Fayl')}>{b.fileName}<br /><span className="hint">{b.createdBy} · {b.mode === 'FULL' ? 'tam' : t('gündəlik')}</span></td>
              <td data-l={t('Mənbə')}><span className="tag">{b.source === 'API' ? t('1C / API') : 'Excel'}</span></td>
              <td className="n" data-l={t('Yeni')}>{b.added}</td><td className="n" data-l={t('Dəyişən')}>{b.updated}</td><td className="n" data-l={t('Çıxan')}>{b.removed}</td><td className="n" data-l={t('Xəta')}>{b.errors}</td>
              <td data-l=""><div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                <button className="btn sm ghost" onClick={() => setSel(b)}>{t('Dəyişikliklər')}</button>
                {b.rolledBackAt ? <span className="tag res" title={b.rolledBackBy ?? ''}>{t('Geri qaytarılıb')}</span> : b.canRollback && me.role === 'SUPER_ADMIN' ? <button className="btn sm danger" onClick={() => { setSel(b); setConfirm(true); }}>{t('Geri qaytar')}</button> : null}
              </div></td>
            </tr>
          ))}</tbody></table></div>
      )) : (!changes ? <Spinner /> : <>
        {confirm && <div className="banner" style={{ borderColor: 'var(--acc)' }}>
          <b>{t('Bu yükləmə geri qaytarılsın?')}</b>{' '}{t('Yeni əlavə olunan maşınlar stokdan çıxarılacaq, dəyişən maşınların əvvəlki məlumatı və qiyməti bərpa olunacaq, çıxarılanlar geri qayıdacaq. Bu arada satılan və ya rezerv olunan maşınlara toxunulmur. Yükləmədən sonra əl ilə edilən qiymət dəyişiklikləri də əvvəlki dəyərə qayıdır.')}
          <div className="acts" style={{ marginTop: 8 }}><button className="btn ghost" onClick={() => setConfirm(false)}>{t('İmtina')}</button><button className="btn danger" onClick={() => rollback(sel)}>{t('Geri qaytar')}</button></div>
        </div>}
        {!changes.changes.length ? <div className="empty">{t('Bu yükləmə heç nəyi dəyişməyib')}</div> : (
          <div className="scroll"><table className="stack" style={{ fontSize: 13 }}><thead><tr><th>{t('VIN')}</th><th>{t('Nə oldu')}</th><th>{t('Dəyişiklik')}</th></tr></thead>
            <tbody>{changes.changes.slice(0, 500).map((c, i) => (
              <tr key={i}>
                <td className="mono" data-l={t('VIN')}>{c.vin}</td>
                <td data-l={t('Nə oldu')}><span className={c.kind === 'ADDED' ? 'tag sold' : c.kind === 'REMOVED' ? 'tag res' : 'tag'}>{c.kind === 'ADDED' ? 'Yeni' : c.kind === 'REMOVED' ? t('Stokdan çıxdı') : t('Dəyişdi')}</span></td>
                <td data-l={t('Dəyişiklik')}>{c.kind === 'ADDED' ? `${c.after?.brand} ${c.after?.model} ${c.after?.trim ?? ''} · ${c.after?.year} · ${fmtVal('price', c.after?.price)}` : c.kind === 'REMOVED' ? t('Faylda yox idi') : Object.keys(c.after ?? {}).map((k) => <div key={k}>{t(FIELD[k] ?? k)}: <s className="hint">{fmtVal(k, c.before?.[k])}</s> → <b>{fmtVal(k, c.after?.[k])}</b></div>)}</td>
              </tr>
            ))}</tbody></table></div>
        )}
        {changes.changes.length > 500 && <p className="hint">{t('İlk 500 dəyişiklik göstərilir.')}</p>}
      </>)}
      <div className="acts">{sel && <button className="btn ghost" onClick={() => { setSel(null); setConfirm(false); }}>{t('← Siyahıya qayıt')}</button>}<button className="btn" onClick={onClose}>{t('Bağla')}</button></div>
    </div>
  );
}

// ---------------- Model photos ----------------
interface SpResult { folder: string; model?: string; years?: number[]; photo?: string; status: 'done' | 'kept' | 'no_match' | 'no_photo' | 'failed'; note?: string }
interface SpStatus { running: boolean; results: SpResult[]; error?: string }
/** Imports Group Motors' own photos from a SharePoint/OneDrive folder: one photo per model folder. */
function SharepointImport({ onDone }: { onDone: () => void }) {
  const [link, setLink] = useState('');
  const [st, setSt] = useState<SpStatus | null>(null);
  const act = useAction();
  useEffect(() => {
    let stop = false, timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const s = await api.get<SpStatus>('/admin/photos/sharepoint');
        if (stop) return;
        setSt((prev) => { if (prev?.running && !s.running) onDone(); return s; });
        if (s.running) timer = setTimeout(poll, 4000);
      } catch { /* not allowed or offline */ }
    };
    void poll();
    return () => { stop = true; clearTimeout(timer); };
  }, [st?.running, onDone]);
  const start = async (e: FormEvent) => {
    e.preventDefault();
    if (await act(() => api.post('/admin/photos/sharepoint', { link }), t('İdxal başladı. Hər model bir neçə saniyə çəkir.'))) setSt({ running: true, results: [] });
  };
  const label: Record<SpResult['status'], string> = { done: t('Yükləndi'), kept: t('Əl ilə yüklənmiş saxlanıldı'), no_match: t('Stokda uyğun model yoxdur'), no_photo: t('Qovluqda foto yoxdur'), failed: t('Alınmadı') };
  return (
    <details style={{ marginBottom: 16, padding: 12, border: "1px solid var(--line)", borderRadius: 10, background: "var(--card)" }} open={!!st?.running || !!st?.results.length}>
      <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{t('Öz fotolarımızı SharePoint-dən götür')}</summary>
      <p className="hint">{t('Brend və model qovluqları olan SharePoint/OneDrive qovluğunun linkini yapışdırın (məsələn "Turbo.az çəkilişləri"). Hər model qovluğundan bir foto götürülür, fonu silinir və həmin modelin bütün illərinə qoyulur. Əl ilə yüklənmiş şəkillərə toxunulmur.')}</p>
      <form onSubmit={start} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input className="sel" style={{ flex: 1, minWidth: 240 }} value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://…sharepoint.com/…" required />
        <button className="btn" disabled={!!st?.running || !link}>{st?.running ? t('Gedir…') : t('İdxal et')}</button>
      </form>
      {st?.error && <p className="hint" style={{ color: 'var(--danger, #c33)' }}>{st.error}</p>}
      {!!st?.results.length && <ul className="hint" style={{ margin: '10px 0 0', paddingLeft: 18 }}>{st.results.map((r, i) => (
        <li key={i}><b>{r.folder}</b>{r.model ? ` → ${r.model}${r.years?.length ? ` (${r.years.join(', ')})` : ''}` : ''}: {label[r.status]}{r.note ? ` · ${r.note}` : ''}</li>
      ))}</ul>}
    </details>
  );
}

/** Scales a photo down to at most 2400 px on the long side (JPEG). Small files are sent unchanged. */
async function shrinkPhoto(file: File): Promise<Blob> {
  if (file.size <= 3 * 1024 * 1024 || typeof createImageBitmap !== 'function') return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    const out = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', 0.92));
    return out ?? file;
  } catch { return file; }
}
interface PhotoRow { brand: string; model: string; year: number; fallback: boolean; source: 'UPLOAD' | 'AUTO' | null; credit: string | null; sourceUrl: string | null; cars: number; photoId: string | null; url: string | null; updatedAt: string | null; updatedBy: string | null }

function Photos({ me }: { me: AdminMe }) {
  const [list, reload] = useData<PhotoRow[]>('/admin/photos');
  const [busy, setBusy] = useState<string | null>(null);
  const toast = useToast();
  const act = useAction();
  const edit = can(me, 'STOCK_IMPORT');
  const upload = async (r: PhotoRow, original: File) => {
    if (original.size > 60 * 1024 * 1024) return toast(t('Şəkil 60 MB-dan böyük olmamalıdır'));
    setBusy(`${r.brand}|${r.model}|${r.year}`);
    try {
      // Large camera originals (10-30 MB) are shrunk in the browser first, so the upload stays small.
      const file = await shrinkPhoto(original);
      if (file.size > 8 * 1024 * 1024) throw new Error(t('Şəkil 8 MB-dan böyük olmamalıdır'));
      const f = new FormData(); f.append('brand', r.brand); f.append('model', r.model); f.append('year', String(r.year)); f.append('file', file);
      await api.upload('/admin/photos', f); toast(t('{m}: şəkil yeniləndi', { m: `${r.brand} ${r.model} ${r.year}` })); reload(); } catch (e) { toast((e as Error).message); } finally { setBusy(null); }
  };
  const missing = list?.filter((r) => !r.photoId && r.cars > 0).length ?? 0;
  const auto = async (r: PhotoRow) => {
    const k = `${r.brand}|${r.model}|${r.year}`;
    setBusy(k);
    try { await api.post('/admin/photos/auto-one', { brand: r.brand, model: r.model, year: r.year, next: !!r.photoId }); toast(t('{m}: yeni şəkil tapıldı', { m: `${r.brand} ${r.model} ${r.year}` })); reload(); }
    catch (e) { toast((e as Error).message); } finally { setBusy(null); }
  };
  const autoAll = async () => {
    if (await act(() => api.post('/admin/photos/auto'), t('Axtarış başladı. Şəkillər bir neçə dəqiqəyə görünəcək.'))) setTimeout(reload, 15_000);
  };
  return (
    <>
      <div className="hd"><h2>{t('Model şəkilləri')}</h2>{edit && missing > 0 && <button className="btn" onClick={autoAll}>{t('Çatmayanları avtomatik tap')}</button>}</div>
      <p className="hint" style={{ marginBottom: 16 }}>{t('Hər marka, model və istehsal ili üçün real foto yükləyin. Excel ilə yeni model və ya il gələndə burada avtomatik görünür. Dəqiq il üçün şəkil yoxdursa, həmin modelin ən yaxın ilinin şəkli müvəqqəti göstərilir. JPG, PNG və ya WebP; böyük orijinal fotolar (60 MB-a qədər) özü kiçildilir, şaquli foto avtomobil görünən hissədən 16:10 kəsilir. Excel ilə gələn yeni model-illər üçün sistem açıq lisenziyalı foto (Wikimedia Commons) avtomatik tapır, fonunu silib vahid fona qoyur. Bəyənmədiyiniz şəkli "Başqa şəkil" ilə dəyişin və ya rəsmi fotonu yükləyin, yüklənmiş foto avtomatik dəyişdirilmir.')}{missing ? <> <b style={{ color: 'var(--acc)' }}>{missing}{' '}{t('model-ildə öz şəkli yoxdur.')}</b></> : null}</p>
      {edit && <SharepointImport onDone={reload} />}
      {!list ? <Spinner /> : !list.length ? <div className="empty">{t('Stokda model yoxdur')}</div> : (
        <div className="grid">{list.map((r) => {
          const k = `${r.brand}|${r.model}|${r.year}`;
          return (
            <article key={k} className="car" style={{ gap: 8 }}>
              <div className={`pic${r.url ? ' photo' : ''}`} style={{ aspectRatio: '16/10', height: 'auto' }}>{r.url ? <img src={r.url} alt={`${r.brand} ${r.model}`} loading="lazy" /> : <div className="nophoto"><span>{t('Şəkil yoxdur')}</span></div>}</div>
              <h3>{r.brand} {r.model} · {r.year}</h3>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{r.fallback && <span className="tag res">{t('Başqa ilin şəkli göstərilir')}</span>}{r.source === 'AUTO' && <span className="tag">{t('Avtomatik')}</span>}{r.source === 'UPLOAD' && <span className="tag sold">{t('Rəsmi foto')}</span>}</div>
              {r.credit && <div className="hint" style={{ fontSize: 11 }}>{t('Foto:')}{' '}{r.sourceUrl ? <a href={r.sourceUrl} target="_blank" rel="noreferrer noopener">{r.credit}</a> : r.credit}</div>}
              <div className="meta">{r.cars ? t('Stokda {n} maşın', { n: r.cars }) : t('Hazırda stokda yoxdur')}{r.updatedAt ? ` · ${d(r.updatedAt)}, ${r.updatedBy}` : ''}</div>
              {edit && <div style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
                <label className={`btn sm${r.photoId ? ' ghost' : ''}`} style={{ cursor: 'pointer', flex: 1, textAlign: 'center' }}>{busy === k ? t('Yüklənir…') : r.photoId ? t('Dəyiş') : t('{y} şəkli yüklə', { y: r.year })}
                  <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={!!busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(r, f); }} />
                </label>
                <button className="btn sm ghost" disabled={!!busy} onClick={() => auto(r)} title={t('Açıq lisenziyalı foto axtar')}>{busy === k ? '…' : r.photoId ? t('Başqa şəkil') : t('Avtomatik tap')}</button>
                {r.photoId && <button className="btn sm danger" onClick={() => act(() => api.del(`/admin/photos/${r.photoId}`), t('Şəkil silindi')).then(reload)}>{t('Sil')}</button>}
              </div>}
            </article>
          );
        })}</div>
      )}
    </>
  );
}

// ---------------- Announcements ----------------
interface NewsRow { id: string; title: string; body: string; toAll: boolean; sms: boolean; createdBy: string; createdAt: string; cars: { id: string; brand: string; model: string; trim: string; vin: string }[]; recipients: number; read: number }

function News({ me }: { me: AdminMe }) {
  const [list, reload] = useData<NewsRow[]>('/admin/announcements');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<NewsRow | null>(null);
  const [del, setDel] = useState<NewsRow | null>(null);
  const [carsTouched, setCarsTouched] = useState(false);
  const close = () => { setOpen(false); setEditing(null); setCarsTouched(false); };
  const [dealers] = useData<DealerRow[]>(open && !editing ? '/admin/dealers' : null);
  const [cars] = useData<CarRow[]>(open ? '/admin/stock?status=AVAILABLE' : null);
  const [segments] = useData<{ id: string; label: string; count: number }[]>(open ? '/admin/announcements/segments' : null);
  const [target, setTarget] = useState('ALL');
  const act = useAction();
  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (editing) {
      const patch = { title: f.get('title'), body: f.get('body'), ...(carsTouched ? { carIds: f.getAll('carIds').map(String) } : {}) };
      if (await act(() => api.patch(`/admin/announcements/${editing.id}`, patch), t('Elan yeniləndi'))) { close(); reload(); }
      return;
    }
    const body = {
      title: f.get('title'), body: f.get('body'), sms: f.get('sms') === 'on',
      carIds: f.getAll('carIds').map(String), dealerIds: target === 'PICK' ? f.getAll('dealerIds').map(String) : target,
    };
    if (await act(() => api.post('/admin/announcements', body), t('Elan göndərildi'))) { close(); reload(); }
  };
  return (
    <>
      <div className="hd"><h2>{t('Elanlar')}</h2>{can(me, 'ANNOUNCEMENTS_SEND') && <button className="btn" onClick={() => setOpen(true)}>{t('+ Yeni elan')}</button>}</div>
      {!list ? <Spinner /> : !list.length ? <div className="empty">{t('Hələ elan göndərilməyib')}</div> : (
        <div className="rules">{list.map((a) => (
          <article key={a.id} className="rule">
            <h3 style={{ fontSize: 18 }}>{a.title}</h3>
            <p>{dt(a.createdAt)} · {a.createdBy === 'Sistem' ? t('Avtomatik bildiriş') : a.createdBy} · {a.toAll ? t('bütün dilerlər') : `${a.recipients} diler`}{a.sms ? t(' · SMS') : ''}</p>
            <p style={{ color: 'var(--ink)', margin: '8px 0', whiteSpace: 'pre-wrap' }}>{a.body}</p>
            {a.cars.length > 0 && <p>{a.cars.map((c) => `${c.brand} ${c.model} ${c.trim}`.trim()).join(', ')}</p>}
            <p>{t('Oxunub:')}{' '}{a.read} / {a.recipients}</p>
            {can(me, 'ANNOUNCEMENTS_SEND') && a.createdBy !== 'Sistem' && <div className="acts" style={{ justifyContent: 'flex-start', marginTop: 6 }}>
              <button className="btn sm ghost" onClick={() => { setEditing(a); setOpen(true); }}>{t('Düzəliş')}</button>
              <button className="btn sm danger" onClick={() => setDel(a)}>{t('Sil')}</button>
            </div>}
          </article>
        ))}</div>
      )}
      <Modal open={!!del} onClose={() => setDel(null)}>
        {del && <div>
          <h2 style={{ fontSize: 22 }}>{t('Elan silinsin?')}</h2>
          <p><b>{del.title}</b></p>
          <p className="hint">{t('Elan bütün dilerlərin siyahısından çıxacaq. Göndərilmiş SMS-lər geri alınmır. Bu əməliyyat geri qaytarılmır.')}</p>
          <div className="acts"><button className="btn ghost" onClick={() => setDel(null)}>{t('İmtina')}</button><button className="btn danger" onClick={async () => { if (await act(() => api.del(`/admin/announcements/${del.id}`), t('Elan silindi'))) { setDel(null); reload(); } }}>{t('Sil')}</button></div>
        </div>}
      </Modal>
      <Modal open={open} onClose={close}>
        {open && <form onSubmit={send} style={{ maxHeight: '85vh', overflow: 'auto' }}>
          <h2 style={{ fontSize: 22 }}>{editing ? t('Elana düzəliş') : t('Yeni elan')}</h2>
          <label className="field">{t('Başlıq')}<input name="title" required minLength={3} maxLength={120} defaultValue={editing?.title} data-typed={editing ? '1' : undefined} placeholder={t('Məs. Camry 2.5 Hybrid-ə əlavə endirim')} onInput={(e) => { e.currentTarget.dataset.typed = e.currentTarget.value ? '1' : ''; }} /></label>
          <label className="field">{t('Mətn')}<textarea name="body" required minLength={3} maxLength={2000} defaultValue={editing?.body} /></label>
          <label className="field">{t('Maşınlar (istəyə görə, Ctrl ilə bir neçəsini seçin)')}
            <select name="carIds" multiple size={6} defaultValue={editing?.cars.map((c) => c.id)} onChange={(e) => {
              setCarsTouched(true);
              // Picking cars fills the title with their names, until the admin types a title of their own.
              const title = e.currentTarget.form?.elements.namedItem('title') as HTMLInputElement | null;
              if (!title || title.dataset.typed) return;
              const names = [...new Set([...e.currentTarget.selectedOptions].map((o) => cars?.find((c) => c.id === o.value)).filter(Boolean).map((c) => `${c!.brand} ${c!.model}${e.currentTarget.selectedOptions.length === 1 ? ` ${c!.trim}` : ''}`.replace(/\s+/g, ' ').trim()))];
              title.value = names.join(', ').slice(0, 120);
            }}>{cars?.filter((c) => c.tier).map((c) => <option key={c.id} value={c.id}>{c.brand} {c.model} {c.trim} · {c.age}{' '}{t('gün · …')}{c.vin.slice(-6)}</option>)}</select>
          </label>
          {editing && <p className="hint">{t('Alıcılar dəyişmir və SMS yenidən göndərilmir. Dilerlər elanı yenidən oxunmamış kimi görəcək.')}</p>}
          {!editing && <>
          <label className="field">{t('Kimə')}
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              {segments?.map((g) => <option key={g.id} value={g.id} disabled={!g.count}>{t(g.label)} · {g.count}{' '}{t('diler')}</option>)}
              <option value="PICK">{t('Dilerləri özüm seçim')}</option>
            </select>
          </label>
          {target !== 'PICK' && target !== 'ALL' && <p className="hint" style={{ marginTop: -6 }}>{t('Seqment göndərmə anında bu ayın satış və rezervlərinə görə hesablanır.')}</p>}
          {target === 'PICK' && <label className="field">{t('Dilerlər')}<select name="dealerIds" multiple size={6} required>{dealers?.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
          <label className="chk"><input type="checkbox" name="sms" /><span>{t('SMS bildirişi də göndər')}<small>{t('Hər dilerə qısa SMS gedir, SMS balansından istifadə olunur')}</small></span></label>
          </>}
          <div className="acts"><button type="button" className="btn ghost" onClick={close}>{t('Ləğv et')}</button><button className="btn">{editing ? t('Yadda saxla') : t('Göndər')}</button></div>
        </form>}
      </Modal>
    </>
  );
}

// ---------------- Users & permissions ----------------
function Users({ me }: { me: AdminMe }) {
  const [list, reload] = useData<AdminRow[]>('/admin/admins');
  const [adminPw, setAdminPw] = useState<{ email: string; tempPassword: string } | null>(null);
  const toast = useToast();
  const alertErr = (m: string) => toast(m);
  const [edit, setEdit] = useState<AdminRow | 'new' | null>(null);
  const [role, setRole] = useState<AdminMe['role']>('ACCOUNT_MANAGER');
  const act = useAction();
  const manage = can(me, 'USERS_MANAGE');
  const openEdit = (x: AdminRow | 'new') => { setRole(x === 'new' ? 'ACCOUNT_MANAGER' : x.role); setEdit(x); };
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const self = edit !== 'new' && edit?.id === me.id;
    const body = { name: f.get('name'), role, permissions: f.getAll('perm').map(String), digestEmail: f.get('digestEmail') === 'on', escalations: f.get('escalations') === 'on', ...(edit === 'new' ? { email: f.get('email') } : self ? {} : { active: f.get('active') === 'on' }) };
    const ok = await act(() => (edit === 'new' ? api.post('/admin/admins', body) : api.patch(`/admin/admins/${(edit as AdminRow).id}`, body)), t('Yadda saxlanıldı'));
    if (ok) { setEdit(null); reload(); }
  };
  return (
    <>
      <div className="hd"><h2>{t('İstifadəçilər və icazələr')}</h2>{manage && <button className="btn" onClick={() => openEdit('new')}>{t('+ İstifadəçi əlavə et')}</button>}</div>
      <p className="hint" style={{ marginBottom: 12 }}>{t('Admin istifadəçiləri korporativ Microsoft 365 hesabı və ya e-poçt və parolla daxil olur. Parolu super admin "Parol ver" ilə birdəfəlik verir, istifadəçi ilk girişdə dəyişir.')}</p>
      {!list ? <Spinner /> : (
        <div className="scroll"><table className="stack"><thead><tr><th>{t('Ad')}</th><th>{t('E-poçt')}</th><th>{t('Rol')}</th><th>{t('İcazələr')}</th><th>{t('Status')}</th><th /></tr></thead>
          <tbody>{list.map((x) => (
            <tr key={x.id}>
              <td data-l={t('Ad')}><b>{x.name}</b></td>
              <td data-l={t('E-poçt')}>{x.email}</td>
              <td data-l={t('Rol')}>{x.role === 'SUPER_ADMIN' ? t('Super admin') : t('Account menecer')}</td>
              <td data-l={t('İcazələr')}><div className="chips">{x.role === 'SUPER_ADMIN' ? <span className="tag sold">{t('Bütün icazələr')}</span> : x.permissions.length ? x.permissions.map((p) => <span key={p} className="tag">{t(PERMISSIONS.find((q) => q.id === p)?.label ?? '')}</span>) : <span className="hint">{t('Yalnız baxış')}</span>}</div></td>
              <td data-l={t('Status')}>{x.active ? <span className="tag sold">{t('Aktiv')}</span> : <span className="tag">{t('Deaktiv')}</span>}{x.digestEmail && <><br /><span className="hint">{t('Səhər xülasəsi e-poçtla')}</span></>}{x.escalations && <><br /><span className="hint">{t('Gecikən təsdiqlər e-poçtla')}</span></>}</td>
              <td data-l="">{manage && <button className="btn sm ghost" onClick={() => openEdit(x)}>{x.id === me.id ? t('Profilim') : t('Düzəliş')}</button>}{me.role === 'SUPER_ADMIN' && x.id !== me.id && <>{' '}<button className="btn sm ghost" onClick={async () => { try { const r = await api.post<{ email: string; tempPassword: string }>(`/admin/admins/${x.id}/password`); setAdminPw(r); } catch (e) { alertErr((e as Error).message); } }}>{t('Parol ver')}</button></>}</td>
            </tr>
          ))}</tbody></table></div>
      )}
      <Modal open={!!adminPw} onClose={() => setAdminPw(null)}>
        {adminPw && <div style={{ display: 'grid', gap: 12 }}>
          <h3>{t('Birdəfəlik parol')}</h3>
          <p>{adminPw.email}</p>
          <div style={{ font: '500 26px/1 ui-monospace,Menlo,monospace', letterSpacing: '.08em', background: 'var(--panel)', padding: 16, borderRadius: 10, textAlign: 'center', userSelect: 'all' }}>{adminPw.tempPassword}</div>
          <p className="hint">{t('Parol yalnız indi göstərilir. İstifadəçi ilk girişdə onu dəyişəcək. Şəxsən və ya zənglə çatdırın.')}</p>
          <div><button className="btn" onClick={() => setAdminPw(null)}>{t('Bağla')}</button></div>
        </div>}
      </Modal>
      <Modal open={!!edit} onClose={() => setEdit(null)}>
        {edit && <form onSubmit={save} style={{ maxHeight: '85vh', overflow: 'auto' }}>
          <h2 style={{ fontSize: 22 }}>{edit === 'new' ? t('Yeni istifadəçi') : edit.name}</h2>
          <label className="field">{t('Ad Soyad')}<input name="name" required minLength={2} defaultValue={edit !== 'new' ? edit.name : ''} /></label>
          {edit === 'new' && <label className="field">{t('Korporativ e-poçt (Microsoft 365)')}<input name="email" type="email" required placeholder={t('ad.soyad@groupmotors.az')} /></label>}
          {edit !== 'new' && edit.id === me.id && <p className="hint">{t('Öz hesabınızın rolunu və statusunu dəyişə bilməzsiniz. Bunu başqa super admin edə bilər.')}</p>}
          <label className="field">{t('Rol')}<select value={role} disabled={edit !== 'new' && edit.id === me.id} onChange={(e) => setRole(e.target.value as AdminMe['role'])}>
            <option value="ACCOUNT_MANAGER">{t('Account menecer (seçilmiş icazələr)')}</option>
            {me.role === 'SUPER_ADMIN' && <option value="SUPER_ADMIN">{t('Super admin (bütün icazələr)')}</option>}
          </select></label>
          {role !== 'SUPER_ADMIN' && <fieldset style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '6px 12px' }}>
            <legend className="hint" style={{ padding: '0 4px' }}>{t('İcazələr')}</legend>
            {PERMISSIONS.map((p) => (
              <label key={p.id} className="chk"><input type="checkbox" name="perm" value={p.id} defaultChecked={edit !== 'new' && edit.permissions.includes(p.id)} disabled={me.role !== 'SUPER_ADMIN' && !me.permissions.includes(p.id)} /><span>{t(p.label)}<small>{t(p.hint)}</small></span></label>
            ))}
          </fieldset>}
          <label className="chk"><input type="checkbox" name="digestEmail" defaultChecked={edit !== 'new' && edit.digestEmail} /><span>{t('Səhər xülasəsi e-poçtla')}<small>{t('Hər gün saat 09:00-da stok köhnəlməsi xülasəsi bu ünvana göndərilir')}</small></span></label>
          <label className="chk"><input type="checkbox" name="escalations" defaultChecked={edit !== 'new' && edit.escalations} /><span>{t('Gecikən təsdiqlər (rəhbərlik)')}<small>{t('Rezerv 8 saatdan çox təsdiqsiz qalanda e-poçt və Teams bildirişi alır')}</small></span></label>
          {edit !== 'new' && edit.id !== me.id && <label className="chk"><input type="checkbox" name="active" defaultChecked={edit.active} /><span>{t('Aktiv')}<small>{t('Deaktiv edilən istifadəçinin sessiyaları dərhal bağlanır')}</small></span></label>}
          <div className="acts"><button type="button" className="btn ghost" onClick={() => setEdit(null)}>{t('Ləğv et')}</button><button className="btn">{t('Saxla')}</button></div>
        </form>}
      </Modal>
    </>
  );
}

// ---------------- IP allow-list ----------------
function Network({ me }: { me: AdminMe }) {
  const [data, reload] = useData<{ yourIp: string; bootstrap: string[]; rules: { id: string; cidr: string; label: string; createdAt: string }[] }>('/admin/network');
  const act = useAction();
  const manage = can(me, 'NETWORK_MANAGE');
  return (
    <>
      <div className="hd"><h2>{t('IP ağ siyahısı')}</h2></div>
      <p className="hint" style={{ marginBottom: 12 }}>{t('Admin paneli yalnız bu siyahıdakı şəbəkələrdən açılır. Diler paneli bütün internetdən açıqdır. Sizin hazırkı IP:')}{' '}<b className="mono">{data?.yourIp}</b></p>
      {manage && <form className="filters" onSubmit={async (e) => { e.preventDefault(); const fm = e.currentTarget; const f = new FormData(fm); if (await act(() => api.post('/admin/network', { cidr: f.get('cidr'), label: f.get('label') }), t('Əlavə edildi'))) { fm.reset(); reload(); } }}>
        <input className="sel mono" name="cidr" required placeholder={t('IP və ya şəbəkə, məs. 85.132.10.0/24')} style={{ flex: '1 1 240px' }} />
        <input className="sel" name="label" required minLength={2} placeholder={t('Ad, məs. Baş ofis')} style={{ flex: '1 1 180px' }} />
        <button className="btn">{t('Əlavə et')}</button>
      </form>}
      {!data ? <Spinner /> : (
        <div className="scroll"><table className="stack"><thead><tr><th>{t('Şəbəkə')}</th><th>{t('Ad')}</th><th>{t('Əlavə edilib')}</th><th /></tr></thead>
          <tbody>
            {data.bootstrap.map((c) => <tr key={c}><td className="mono" data-l={t('Şəbəkə')}>{c}</td><td data-l={t('Ad')}>{t('Server konfiqurasiyası (daimi)')}</td><td data-l={t('Əlavə')}>—</td><td /></tr>)}
            {data.rules.map((r) => <tr key={r.id}><td className="mono" data-l={t('Şəbəkə')}>{r.cidr}</td><td data-l={t('Ad')}>{r.label}</td><td className="n" data-l={t('Əlavə')}>{d(r.createdAt)}</td><td data-l="">{manage && <button className="btn sm danger" onClick={() => act(() => api.del(`/admin/network/${r.id}`), 'Silindi').then(reload)}>{t('Sil')}</button>}</td></tr>)}
          </tbody></table></div>
      )}
      <p className="hint" style={{ marginTop: 12 }}>{t('Daimi şəbəkələr server faylında saxlanılır və paneldən silinmir. Bu, siyahı səhv dəyişdiriləndə girişin tam bağlanmasının qarşısını alır. Hazırkı şəbəkənizi silmək mümkün deyil.')}</p>
    </>
  );
}

// ---------------- Settings (super admin) ----------------
type SettingVal = { value?: string; set: boolean; source: 'panel' | 'env' | null };
interface SettingsView { values: Record<string, SettingVal>; redirectUri: string; smsProvider: 'console' | 'softline' }
type Field = { key: string; label: string; secret?: boolean; placeholder?: string; hint?: string; options?: [string, string][] };

function SettingsSection({ title, intro, fields, data, onSaved, children }: { title: string; intro: ReactNode; fields: Field[]; data: SettingsView; onSaved: (v: SettingsView) => void; children?: ReactNode }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fm = e.currentTarget; const f = new FormData(fm);
    const patch: Record<string, string> = {};
    for (const x of fields) { const v = String(f.get(x.key) ?? '').trim(); if (v && v !== (data.values[x.key]?.value ?? '')) patch[x.key] = v; }
    if (!Object.keys(patch).length) { toast(t('Dəyişiklik yoxdur')); return; }
    setBusy(true);
    try { onSaved(await api.patch<SettingsView>('/admin/settings', patch)); fm.querySelectorAll<HTMLInputElement>('input[data-secret]').forEach((i) => { i.value = ''; }); toast(t('Yadda saxlanıldı')); }
    catch (e2) { toast((e2 as Error).message); }
    finally { setBusy(false); }
  };
  const clear = async (x: Field) => {
    try { onSaved(await api.patch<SettingsView>('/admin/settings', { [x.key]: null })); toast('Silindi'); } catch (e2) { toast((e2 as Error).message); }
  };
  const ready = fields.every((x) => data.values[x.key]?.set);
  return (
    <section className="rule setting">
      <div className="hd" style={{ margin: 0 }}><h3 style={{ fontSize: 18 }}>{title}</h3>{ready ? <span className="tag sold">{t('Qurulub')}</span> : <span className="tag warn">{t('Qurulmayıb')}</span>}</div>
      <p className="hint">{typeof intro === 'string' ? t(intro) : intro}</p>
      <form onSubmit={save} className="setform">
        {fields.map((x) => {
          const v = data.values[x.key];
          return (
            <label key={x.key}>
              <span>{t(x.label)}{v?.source === 'env' && <small className="hint">{' '}{t('· server faylından')}</small>}</span>
              <div className="row">
                {x.options ? <select className="sel" name={x.key} defaultValue={v?.value ?? ''}>{x.options.map(([val, lbl]) => <option key={val} value={val}>{t(lbl)}</option>)}</select> : <input className="sel mono" name={x.key} data-secret={x.secret ? '' : undefined} type={x.secret ? 'password' : 'text'} autoComplete="off" spellCheck={false}
                  defaultValue={x.secret ? '' : v?.value ?? ''} placeholder={x.secret ? (v?.set ? t('•••••••• saxlanılıb (dəyişmək üçün yenisini yazın)') : t('Daxil edilməyib')) : x.placeholder} />}
                {v?.source === 'panel' && <button type="button" className="btn sm ghost" onClick={() => clear(x)}>{t('Sil')}</button>}
              </div>
              {x.hint && <small className="hint">{t(x.hint)}</small>}
            </label>
          );
        })}
        <div><button className="btn" disabled={busy}>{t('Yadda saxla')}</button></div>
      </form>
      {children}
    </section>
  );
}

function TestButton({ label, run }: { label: string; run: () => Promise<{ ok: boolean; error?: string; note?: string; to?: string }> }) {
  const [res, setRes] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="testrow">
      <button type="button" className="btn sm ghost" disabled={busy} onClick={async () => {
        setBusy(true); setRes(null);
        try { const r = await run(); setRes({ ok: r.ok, text: r.ok ? (r.note ? tServer(r.note) : r.to ? t('Göndərildi: {to}', { to: r.to }) : t('Uğurlu')) : r.error ? tServer(r.error) : t('Uğursuz') }); }
        catch (e) { setRes({ ok: false, text: (e as Error).message }); }
        finally { setBusy(false); }
      }}>{busy ? t('Yoxlanılır…') : label}</button>
      {res && <span className={res.ok ? 'ok' : 'bad'} role="status">{res.text}</span>}
    </div>
  );
}

function Settings({ goNetwork }: { goNetwork: () => void }) {
  const [data, , setData] = useSettings();
  const toast = useToast();
  const [phone, setPhone] = useState('');
  if (!data) return <Spinner />;
  return (
    <>
      <div className="hd"><h2>{t('Parametrlər')}</h2></div>
      <p className="hint" style={{ marginBottom: 16 }}>{t('Xarici xidmətlərin qoşulması. Gizli açarlar şifrələnmiş saxlanılır, yazıldıqdan sonra heç vaxt göstərilmir. Hər dəyişiklik audit jurnalına düşür (dəyərlər yox, yalnız hansı sahənin dəyişdiyi).')}</p>
      <div className="settings">
        <SettingsSection title={t('SMS (Soft-line)')} data={data} onSaved={setData}
          intro="Dilerlərə giriş kodu və bildirişlər bu hesabla göndərilir. Məlumatları Soft-line verir."
          fields={[
            { key: 'sms.username', label: t('İstifadəçi adı') },
            { key: 'sms.apiKey', label: t('Parol / API açarı'), secret: true },
            { key: 'sms.sender', label: t('Göndərən adı'), placeholder: t('məs. GroupMotors'), hint: t('Soft-line-da təsdiqlənmiş ad, ən çox 11 simvol') },
          ]}>
          <div className="testrow">
            <input className="sel mono" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+994 50 123 45 67" style={{ maxWidth: 200 }} aria-label={t('Test nömrəsi')} />
            <TestButton label={t('Test SMS göndər')} run={() => phone ? api.post('/admin/settings/test-sms', { phone }) : Promise.resolve({ ok: false, error: t('Nömrəni yazın') })} />
          </div>
        </SettingsSection>

        <SettingsSection title={t('Microsoft 365 girişi')} data={data} onSaved={setData}
          intro="Admin panelinə korporativ hesabla giriş. Azure portalında (Entra ID → App registrations) tətbiq yaradın və aşağıdakı ünvanı Redirect URI kimi əlavə edin."
          fields={[
            { key: 'entra.tenantId', label: t('Directory (tenant) ID'), placeholder: '00000000-0000-0000-0000-000000000000' },
            { key: 'entra.clientId', label: t('Application (client) ID'), placeholder: '00000000-0000-0000-0000-000000000000' },
            { key: 'entra.clientSecret', label: t('Client secret'), secret: true, hint: t('Certificates & secrets → New client secret. Müddəti bitəndə burada yeniləyin.') },
          ]}>
          <div className="testrow">
            <span className="hint">{t('Redirect URI (Web):')}</span>
            <code className="mono">{data.redirectUri}</code>
            <button type="button" className="btn sm ghost" onClick={() => navigator.clipboard?.writeText(data.redirectUri).then(() => toast(t('Kopyalandı')))}>{t('Kopyala')}</button>
          </div>
          <TestButton label={t('Bağlantını yoxla')} run={() => api.post('/admin/settings/test-entra')} />
        </SettingsSection>

        <SettingsSection title={t('E-poçt bildirişləri')} data={data} onSaved={setData}
          intro="Rezerv, eskalasiya və gündəlik xülasə məktubları bu poçt qutusundan Microsoft Graph ilə göndərilir. Yuxarıdakı Microsoft 365 tətbiqinə Mail.Send (Application) icazəsi lazımdır."
          fields={[{ key: 'mail.sender', label: t('Göndərən poçt qutusu'), placeholder: 'freestock@groupmotors.az' }]}>
          <TestButton label={t('Mənə test e-poçtu göndər')} run={() => api.post('/admin/settings/test-mail')} />
        </SettingsSection>

        <SettingsSection title={t('Teams bildirişləri')} data={data} onSaved={setData}
          intro='Kanalda Workflows → "Post to a channel when a webhook request is received" yaradın və verilən ünvanı bura yazın. İstəyə bağlıdır.'
          fields={[{ key: 'teams.webhookUrl', label: t('Webhook ünvanı'), secret: true }]}>
          <TestButton label={t('Test bildirişi göndər')} run={() => api.post('/admin/settings/test-teams')} />
        </SettingsSection>

        <SettingsSection title={t('Arzoom kredit müraciəti')} data={data} onSaved={setData}
          intro='Diler kabinetində hər maşının kartında "Kredit müraciəti" düyməsi görünür və Arzoom-un müraciət səhifəsini açır. Maşının markası, modeli, ili, qiyməti və dilerin VÖEN-i (partner kodu freestock-VÖEN) linkə əlavə olunur. Ünvan yazılana qədər düymə görünmür.'
          fields={[{ key: 'arzoom.creditUrl', label: t('Müraciət səhifəsinin ünvanı'), placeholder: 'https://lizinq.arzoomavto.az/' }]} />

        <SettingsSection title={t('Valyuta və kurs')} data={data} onSaved={setData}
          intro="Stok faylındakı qiymətlərin valyutası. Dollar seçiləndə qiymətlər yükləmə anında aşağıdakı kursla manata çevrilir; dilerlər və hesabatlar manatla görür. Avtomatik rejimdə kurs hər səhər 09:05-də Mərkəzi Bankdan götürülür."
          fields={[
            { key: 'stock.currency', label: t('Fayldakı qiymətlərin valyutası'), options: [['USD', 'Dollar (USD)'], ['AZN', 'Manat (AZN)']] },
            { key: 'fx.usdAzn', label: t('1 USD neçə AZN'), placeholder: '1.7', hint: t('Əl ilə yazsanız, avtomatik rejimi söndürün, yoxsa səhər Mərkəzi Bankın kursu ilə əvəz olunacaq.') },
            { key: 'fx.auto', label: t('Kursu hər gün Mərkəzi Bankdan götür'), options: [['on', 'Bəli'], ['off', 'Xeyr, əl ilə yazıram']] },
          ]}>
          <TestButton label={t('Kursu indi Mərkəzi Bankdan götür')} run={async () => { const r = await api.post<{ ok: boolean; rate?: string; error?: string; view: SettingsView }>('/admin/settings/refresh-fx'); setData(r.view); return r.ok ? { ok: true, note: t('1 USD = {r} AZN', { r: r.rate ?? '' }) } : { ok: false, error: r.error }; }} />
        </SettingsSection>

        <section className="rule setting">
          <div className="hd" style={{ margin: 0 }}><h3 style={{ fontSize: 18 }}>{t('Ofis IP ünvanları')}</h3></div>
          <p className="hint">{t('Admin paneli yalnız icazəli şəbəkələrdən açılır. Ofislərin xarici IP ünvanlarını "IP ağ siyahısı" bölməsində əlavə edin.')}</p>
          <div><button type="button" className="btn sm ghost" onClick={goNetwork}>{t('IP ağ siyahısına keç')}</button></div>
        </section>
      </div>
    </>
  );
}

function useSettings() {
  const [data, reload] = useData<SettingsView>('/admin/settings');
  const [saved, setSaved] = useState<SettingsView | null>(null);
  return [saved ?? data, reload, setSaved] as const;
}

// ---------------- Integration (1C / ERP) ----------------
interface KeyRow { id: string; label: string; prefix: string; cidrs: string[]; allowFull: boolean; createdAt: string; lastUsedAt: string | null; revokedAt: string | null }

function Integration() {
  const [list, reload] = useData<KeyRow[]>('/admin/integration/keys');
  const [newKey, setNewKey] = useState<string | null>(null);
  const [revoke, setRevoke] = useState<KeyRow | null>(null);
  const act = useAction();
  const toast = useToast();
  const base = `${location.origin}/api/integration`;
  const example = `curl -X POST ${base}/stock \\
  -H "Authorization: Bearer fsk_…" \\
  -H "Content-Type: application/json" \\
  -d '{"mode":"DAILY","reference":"1C 2026-12-01","rows":[
    {"vin":"JTMABC12345678901","brand":"Toyota","model":"Camry",
     "trim":"Prestige","year":2025,"color":"Ağ","mileageKm":0,
     "arrivalDate":"2026-08-15","price":62000,
     "promo1Price":57660,"promo3Price":52700}]}'`;
  return (
    <>
      <div className="hd"><h2>{t('İnteqrasiya: 1C / ERP')}</h2></div>
      <p className="hint" style={{ marginBottom: 12 }}>{t('1C və ya digər ERP stoku Excel olmadan birbaşa göndərə bilər. Hər sistem üçün ayrıca açar yaradın, mümkünsə yalnız həmin serverin IP-sinə bağlayın. Göndərilən məlumat Excel ilə eyni yoxlamadan keçir, tarixçədə "1C / API" kimi görünür və geri qaytarıla bilər.')}</p>
      <form className="rule" style={{ display: 'grid', gap: 10, marginBottom: 20 }} onSubmit={async (e) => {
        e.preventDefault();
        const fm = e.currentTarget; const f = new FormData(fm);
        try {
          const out = await api.post<{ key: string }>('/admin/integration/keys', { label: f.get('label'), cidrs: f.get('cidrs') || '', allowFull: f.get('allowFull') === 'on' });
          setNewKey(out.key); fm.reset(); reload();
        } catch (e2) { toast((e2 as Error).message); }
      }}>
        <h3 style={{ fontSize: 18 }}>{t('Yeni açar')}</h3>
        <div className="filters" style={{ margin: 0 }}>
          <input className="sel" name="label" required minLength={2} maxLength={60} placeholder={t('Ad, məs. 1C mühasibat')} style={{ flex: '1 1 200px' }} />
          <input className="sel mono" name="cidrs" placeholder={t('İcazəli IP-lər, məs. 10.0.5.20 (boş: hər yerdən)')} style={{ flex: '2 1 280px' }} />
        </div>
        <label className="chk"><input type="checkbox" name="allowFull" /><span>{t('Tam yükləməyə (FULL) icazə ver')}<small>{t('FULL rejimdə göndərilməyən açıq maşınlar stokdan çıxarılır. Yalnız 1C bütün stoku göndərirsə aktiv edin.')}</small></span></label>
        <div><button className="btn">{t('Açar yarat')}</button></div>
      </form>
      {!list ? <Spinner /> : !list.length ? <div className="empty">{t('Hələ açar yoxdur')}</div> : (
        <div className="scroll"><table className="stack"><thead><tr><th>{t('Ad')}</th><th>{t('Açar')}</th><th>{t('İcazəli IP')}</th><th>{t('Rejim')}</th><th>{t('Son istifadə')}</th><th>{t('Status')}</th><th /></tr></thead>
          <tbody>{list.map((k) => (
            <tr key={k.id}>
              <td data-l={t('Ad')}><b>{k.label}</b><br /><span className="hint">{d(k.createdAt)}</span></td>
              <td className="mono" data-l={t('Açar')}>{k.prefix}…</td>
              <td className="mono" data-l={t('IP')}>{k.cidrs.length ? k.cidrs.join(', ') : <span className="hint">{t('hər yerdən')}</span>}</td>
              <td data-l={t('Rejim')}>{k.allowFull ? t('Gündəlik + tam') : t('Gündəlik')}</td>
              <td className="n" data-l={t('Son istifadə')}>{k.lastUsedAt ? dt(k.lastUsedAt) : '—'}</td>
              <td data-l={t('Status')}>{k.revokedAt ? <span className="tag">{t('Ləğv edilib')}</span> : <span className="tag sold">{t('Aktiv')}</span>}</td>
              <td data-l="">{!k.revokedAt && <button className="btn sm danger" onClick={() => setRevoke(k)}>{t('Ləğv et')}</button>}</td>
            </tr>
          ))}</tbody></table></div>
      )}
      <div className="rule" style={{ marginTop: 20, display: 'grid', gap: 8 }}>
        <h3 style={{ fontSize: 18 }}>{t('1C proqramçısı üçün')}</h3>
        <p><b>{t('POST')}</b> <span className="mono">{base}{t('/stock')}</span> · <b>{t('GET')}</b> <span className="mono">{base}{t('/ping')}</span>{' '}{t('(açarı yoxlamaq üçün)')}</p>
        <p>{t('Sahələr:')}{' '}<span className="mono">{t('vin, brand, model, trim, year, color, mileageKm, arrivalDate')}</span>{' '}{t('(YYYY-MM-DD) və ya')}{' '}<span className="mono">{t('daysInStock')}</span>, <span className="mono">{t('promo1Price, promo3Price')}</span>{t('; istəyə bağlı')}{' '}<span className="mono">{t('price, promo2Price, location, status')}</span>{t('. Qiymətlər "Parametrlər"dəki valyutada göndərilir (dollar olsa, kursla manata çevrilir). Bir sorğuda 5000 sətirə qədər.')}{' '}<span className="mono">{t('mode')}</span>{t(': DAILY (əlavə et və yenilə) və ya FULL.')}</p>
        <p>{t('Cavab:')}{' '}<span className="mono">{t('{ added, updated, removed, unchanged, errors: [{ row, message }] }')}</span>{t('. Xətalı sətirlər yüklənmir, qalanları yüklənir.')}</p>
        <pre className="mono" style={{ background: 'var(--panel)', padding: 12, borderRadius: 8, overflow: 'auto', fontSize: 12, margin: 0 }}>{example}</pre>
      </div>
      <Modal open={!!newKey} onClose={() => setNewKey(null)}>
        {newKey && <form method="dialog">
          <h2 style={{ fontSize: 22 }}>{t('Yeni API açarı')}</h2>
          <div style={{ font: '500 14px/1.4 ui-monospace,Menlo,monospace', background: 'var(--panel)', padding: 14, borderRadius: 10, wordBreak: 'break-all', userSelect: 'all' }}>{newKey}</div>
          <p className="hint">{t('Açar yalnız indi göstərilir, sistemdə saxlanmır. Onu 1C serverinin konfiqurasiyasına təhlükəsiz şəkildə köçürün. İtirilsə, yenisini yaradıb köhnəni ləğv edin.')}</p>
          <div className="acts"><button type="button" className="btn ghost" onClick={() => navigator.clipboard?.writeText(newKey).then(() => toast(t('Kopyalandı')))}>{t('Kopyala')}</button><button className="btn">{t('Bağla')}</button></div>
        </form>}
      </Modal>
      <Modal open={!!revoke} onClose={() => setRevoke(null)}>
        {revoke && <form method="dialog" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api.del(`/admin/integration/keys/${revoke.id}`), t('Açar ləğv edildi'))) { setRevoke(null); reload(); } }}>
          <h2 style={{ fontSize: 22 }}>"{revoke.label}{t('" açarı ləğv edilsin?')}</h2>
          <p className="hint">{t('Bu açarla gələn sorğular dərhal rədd ediləcək. Geri qaytarmaq mümkün deyil.')}</p>
          <div className="acts"><button type="button" className="btn ghost" onClick={() => setRevoke(null)}>{t('İmtina')}</button><button className="btn danger">{t('Ləğv et')}</button></div>
        </form>}
      </Modal>
    </>
  );
}

// ---------------- Audit ----------------
const ACTIONS: Record<string, string> = {
  'setup.completed': 'İlk quraşdırma tamamlandı', 'settings.updated': 'Parametrlər dəyişdi',
  'login.success': 'Uğurlu giriş', 'login.failed': 'Yanlış giriş cəhdi', 'login.lockout': 'Hesab müvəqqəti kilidləndi', 'login.locked': 'Kilidli hesaba giriş cəhdi', 'login.inactive': 'Bloklanmış hesaba giriş cəhdi',
  'login.otp_sent': 'SMS kodu göndərildi', 'login.otp_resent': 'SMS kodu yenidən göndərildi', 'login.otp_failed': 'Yanlış SMS kodu', 'login.otp_blocked': 'SMS kodu 3 dəfə yanlış', 'login.temp_password_expired': 'Birdəfəlik parolun vaxtı bitib',
  'password.initial_set': 'İlk parol təyin edildi', 'password.changed': 'Parol dəyişdirildi',
  'reservation.created': 'Rezerv edildi', 'reservation.cancelled': 'Rezerv ləğv edildi', 'reservation.expired': 'Rezervin vaxtı bitdi', 'reservation.rejected': 'Rezerv rədd edildi', 'sale.approved': 'Satış təsdiqləndi',
  'dealer.created': 'Diler yaradıldı', 'dealer.updated': 'Diler məlumatı dəyişdi', 'dealer.voen_changed': 'Diler VÖEN-i dəyişdi', 'announcement.edited': 'Elana düzəliş edildi', 'announcement.deleted': 'Elan silindi', 'dealer.password_reset': 'Diler parolu sıfırlandı', 'dealer.blocked': 'Diler bloklandı', 'dealer.unblocked': 'Diler blokdan çıxarıldı',
  'admin.login.success': 'Admin girişi', 'admin.login.dev': 'Admin test girişi', 'admin.login.denied': 'Admin girişi rədd edildi', 'admin.created': 'İstifadəçi yaradıldı', 'admin.updated': 'İstifadəçi dəyişdi',
  'admin_network.added': 'IP siyahısına əlavə', 'admin_network.removed': 'IP siyahısından silindi', 'stock.import': 'Excel yükləmə', 'stock.price_changed': 'Qiymət dəyişdi', 'photo.uploaded': 'Model şəkli yükləndi', 'photo.removed': 'Model şəkli silindi', 'announcement.sent': 'Elan göndərildi', 'reports.export': 'Hesabat çıxarıldı',
  'reservation.extension_requested': 'Diler rezervin uzadılmasını istədi', 'reservation.extended': 'Rezerv 24 saat uzadıldı', 'queue.joined': 'Diler növbəyə yazıldı', 'queue.left': 'Diler növbədən çıxdı', 'queue.promoted': 'Maşın növbə ilə dilerə keçdi', 'reservation.escalated': 'Gecikən təsdiq rəhbərliyə bildirildi', 'session.replaced': 'Yeni girişlə köhnə sessiya bağlandı', 'offer.created': 'Müştəri təklifi hazırlandı',
  'price.requested': 'Maya altı qiymət sorğusu', 'price.rejected': 'Qiymət sorğusu rədd edildi', 'stock.import_rolled_back': 'Yükləmə geri qaytarıldı',
  'apikey.created': 'API açarı yaradıldı', 'apikey.revoked': 'API açarı ləğv edildi',
};
function Audit() {
  const [list] = useData<{ id: string; at: string; actorLabel: string; action: string; ip: string | null; details: Record<string, unknown> | null }[]>('/admin/audit?limit=300');
  return (
    <>
      <div className="hd"><h2>{t('Audit jurnalı')}</h2></div>
      {!list ? <Spinner /> : (
        <div className="scroll"><table className="stack"><thead><tr><th>{t('Vaxt')}</th><th>{t('Kim')}</th><th>{t('Hadisə')}</th><th>{t('Detallar')}</th><th>{t('IP')}</th></tr></thead>
          <tbody>{list.map((a) => <tr key={a.id}><td className="n" data-l={t('Vaxt')}>{dt(a.at)}</td><td data-l={t('Kim')}>{a.actorLabel}</td><td data-l={t('Hadisə')}>{t(ACTIONS[a.action] ?? a.action)}</td><td data-l={t('Detallar')} className="hint" style={{ maxWidth: 360, overflowWrap: 'anywhere' }}>{a.details ? Object.entries(a.details).filter(([k]) => !k.endsWith('Id')).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(' → ') : String(v)}`).join(' · ') : ''}</td><td className="n mono" data-l={t('IP')}>{a.ip ?? ''}</td></tr>)}</tbody></table></div>
      )}
    </>
  );
}

// ---------------- Rules ----------------
function Rules() {
  const tq: { id: TierId; unlock: { count: number; fromAge: number } | null }[] = [{ id: 90, unlock: null }, { id: 70, unlock: { count: 1, fromAge: 90 } }, { id: 50, unlock: { count: 2, fromAge: 70 } }, { id: 30, unlock: { count: 3, fromAge: 50 } }];
  return (
    <>
      <div className="hd"><h2>{t('Free stock qaydaları')}</h2></div>
      <div className="rules">{tq.map((x) => <div key={x.id} className="rule"><h3>{tierLabel(x.id)}</h3><p>{unlockText(x.unlock)}{x.unlock ? t('. Əvvəlki bölmə açıq olmalıdır.') : ''}</p></div>)}</div>
      <div className="ask"><ul>
        <li>{t('Hesablama təqvim ayı üzrədir (məs. 1–31 dekabr) və növbəti ayın 1-də sıfırlanır. Ay ortasında qeydiyyatdan keçən diler üçün də dövr ayın sonunda bitir.')}</li>
        <li>{t('90+ satışlar 70+ sayına, 70+ satışlar 50+ sayına daxildir. Satış account menecer təsdiqləyəndə sayılır, maşının bölməsi rezerv anındakı yaşa görə götürülür.')}</li>
        <li>{t('Rezerv {h} saat qüvvədədir, sonra maşın avtomatik açılır. Bir diler eyni anda maksimum 2 rezerv edə bilər. Bitməyə 6 saat qalanda dilerə SMS gedir. Diler bir dəfə uzatma istəyə bilər, admin təsdiqləyərsə rezerv 24 saat uzanır.', { h: 48 })}</li>
        <li>{t('Promo 2-ni maya dəyərindən (Promo 3) aşağı salan qiymət dəyişikliyi ikinci admin təsdiqləyənə qədər tətbiq olunmur.')}</li>
        <li>{t('Diler satış qiymətini, Promo 1 və Promo 2-ni görür, təklif verə bilmir. Promo 3 (maya + landed cost) yalnız icazəsi olan adminlərə görünür.')}</li>
        <li>{t('Giriş: VÖEN + parol, hər girişdə SMS kodu. 5 yanlış cəhddən sonra hesab 15 dəqiqəlik kilidlənir. 30 dəqiqə hərəkətsizlikdən sonra sessiya bağlanır.')}</li>
      </ul></div>
      <p className="hint" style={{ marginTop: 12 }}>{t('Hazırkı ay:')}{' '}{periodLabel(new Date().toISOString().slice(0, 7))}</p>
    </>
  );
}

/** Own password for e-mail + password sign-in; forced after a one-time password. */
function PasswordModal({ open, forced, hasPassword, onDone, onClose }: { open: boolean; forced: boolean; hasPassword: boolean; onDone: () => void; onClose: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get('next') !== f.get('again')) { setErr(t('Parollar eyni deyil')); return; }
    setBusy(true); setErr('');
    try { await api.post('/admin/auth/password', { current: f.get('current') || undefined, next: f.get('next') }); toast(t('Parol yadda saxlanıldı')); onDone(); }
    catch (e2) { setErr((e2 as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose}>
      <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
        <h3>{forced ? t('Yeni parol təyin edin') : hasPassword ? t('Parolu dəyiş') : t('Parol təyin et')}</h3>
        {forced && <p className="hint">{t('Birdəfəlik parolla daxil oldunuz. Davam etmək üçün özünüzə parol təyin edin.')}</p>}
        {err && <div className="err" role="alert">{err}</div>}
        {hasPassword && <label className="field">{t('Hazırkı parol')}<input name="current" type="password" autoComplete="current-password" required /></label>}
        <label className="field">{t('Yeni parol')}<input name="next" type="password" autoComplete="new-password" required minLength={10} /></label>
        <label className="field">{t('Yeni parol təkrar')}<input name="again" type="password" autoComplete="new-password" required /></label>
        <p className="hint">{t('Ən azı 10 simvol: böyük və kiçik hərf, rəqəm və xüsusi simvol.')}</p>
        <div style={{ display: 'flex', gap: 8 }}><button className="btn" disabled={busy}>{t('Yadda saxla')}</button>{!forced && <button type="button" className="btn ghost" onClick={onClose}>{t('Ləğv et')}</button>}</div>
      </form>
    </Modal>
  );
}
