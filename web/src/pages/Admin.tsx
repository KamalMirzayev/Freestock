import { FormEvent, ReactNode, useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Brand, Modal, Spinner, ThemeSwitch, useTick, useToast } from '../components/ui';
import { api, ApiError, d, dt, left, money, periodLabel } from '../lib/api';
import { AdminMe, Permission, PERMISSIONS, TIER_LABEL, TierId, unlockText } from '../lib/types';

type Tab = 'res' | 'reports' | 'dealers' | 'stock' | 'photos' | 'news' | 'users' | 'network' | 'integration' | 'settings' | 'audit' | 'rules';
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
  const nav = useNavigate();
  const [tab, setTab] = useState<Tab>(() => (location.hash.slice(1) as Tab) || 'res');
  useEffect(() => { history.replaceState(null, '', `#${tab}`); }, [tab]);
  const [pending, reloadPending] = useData<unknown[]>('/admin/reservations?status=ACTIVE');
  const tabs: [Tab, ReactNode, boolean][] = [
    ['res', <>Rezerv sorğuları{pending?.length ? <span className="badge">{pending.length}</span> : null}</>, true],
    ['reports', 'Analitika', can(me, 'REPORTS_VIEW')],
    ['dealers', 'Dilerlər', true],
    ['stock', 'Stok', true],
    ['photos', 'Model şəkilləri', true],
    ['news', 'Elanlar', true],
    ['users', 'İstifadəçilər', true],
    ['network', 'IP ağ siyahısı', true],
    ['integration', 'İnteqrasiya (1C)', me.role === 'SUPER_ADMIN'],
    ['settings', 'Parametrlər', me.role === 'SUPER_ADMIN'],
    ['audit', 'Audit', can(me, 'AUDIT_VIEW')],
    ['rules', 'Qaydalar', true],
  ];
  const logout = async () => { await api.post('/admin/auth/logout').catch(() => {}); nav('/admin/login', { replace: true }); };
  const [digest, setDigest] = useState<Digest | null>(null);
  useEffect(() => { api.get<Digest | null>('/admin/digest').then((d) => d && setDigest(d)).catch(() => {}); }, []);
  const closeDigest = () => { setDigest(null); api.post('/admin/digest/seen').catch(() => {}); };

  return (
    <>
      <header className="top pad"><div className="wrap">
        <Brand sub="Free Stock · admin paneli" />
        <div className="user" style={{ marginLeft: 'auto' }}>
          <span>{me.name} · {me.role === 'SUPER_ADMIN' ? 'Super admin' : 'Account menecer'}</span>
          <button className="btn sm ghost" onClick={() => api.get<Digest>('/admin/digest?all=1').then(setDigest).catch(() => {})}>Gündəlik xülasə</button>
          <button className="btn sm ghost" onClick={logout}>Çıxış</button>
          <ThemeSwitch />
        </div>
      </div></header>
      <main className="pad"><div className="wrap">
        <h1 style={{ fontSize: 'clamp(28px,4vw,40px)', marginBottom: 16 }}>Admin paneli</h1>
        <div className="tabs" role="tablist">
          {tabs.filter((t) => t[2]).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
        </div>
        {tab === 'res' && <Reservations me={me} onChange={reloadPending} />}
        {tab === 'reports' && <Reports />}
        {tab === 'dealers' && <Dealers me={me} />}
        {tab === 'stock' && <Stock me={me} />}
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
      <h3 style={{ fontSize: 16, color: tone === 'red' ? 'var(--acc)' : undefined }}>{title} <span className="hint" style={{ fontWeight: 400 }}>· {cars.length} maşın</span></h3>
      <p className="hint" style={{ margin: 0 }}>{hint}</p>
      <table style={{ fontSize: 13 }}><tbody>{cars.slice(0, 12).map((c) => (
        <tr key={c.id}><td><b>{c.brand} {c.model}</b> {c.trim} · {c.year}<br /><span className="hint mono">{c.vin}</span></td><td className="n">{c.age} gün{c.tier ? <><br /><span className="hint">{TIER_LABEL[c.tier]}</span></> : null}</td><td className="n">{money(c.price)}{c.status === 'RESERVED' && <><br /><span className="tag res">Rezervdə</span></>}</td></tr>
      ))}</tbody></table>
      {cars.length > 12 && <span className="hint">və daha {cars.length - 12} maşın</span>}
    </section>
  );
}
function DigestView({ d: g, onStock, onRes, onClose }: { d: Digest; onStock: () => void; onRes: () => void; onClose: () => void }) {
  const since = g.days === 1 ? 'dünəndən bəri' : `son ${g.days} gündə`;
  const nothing = !g.newlyFree.length && !g.olderTier.length && !g.alerts.length;
  return (
    <div className="sheet">
      <div><h2 style={{ fontSize: 24 }}>Stok köhnəlməsi · gündəlik xülasə</h2><p className="hint" style={{ margin: '4px 0 0' }}>{d(g.date)} · dəyişikliklər {since}</p></div>
      <div className="kpis" style={{ margin: 0 }}>{g.byTier.map((t) => <div key={t.tier} className="kpi"><b>{t.count}</b><span>{TIER_LABEL[t.tier]} · {money(t.value)}</span></div>)}</div>
      {g.over.some((o) => o.count) && <div className="banner">Uzun müddət satılmayan: {g.over.filter((o) => o.count).map((o) => `${o.age}+ gün: ${o.count} maşın`).join(' · ')}</div>}
      {nothing && <p style={{ margin: 0 }}>{since[0].toUpperCase() + since.slice(1)} bölmələr arasında dəyişiklik olmayıb.</p>}
      <DigestList title="Yeni köhnələnlər: free stock-a düşdü" hint="60 günü keçdi, dilerlərə 60–69 gün bölməsində göründü." cars={g.newlyFree} />
      <DigestList title="Daha köhnə bölməyə keçdi" hint="Məsələn 89 → 90 gün: indi daha çox dilerə açıqdır." cars={g.olderTier} />
      <DigestList title="Kritik yaş həddi" hint="120, 150 və ya 180 günü keçdi. Qiymət və ya elan barədə qərar verin." cars={g.alerts} tone="red" />
      <DigestList title="Ən köhnə 10 açıq maşın" hint="Hələ heç kim rezerv etməyib." cars={g.oldest} />
      {g.pendingReservations > 0 && <div className="banner">Təsdiq gözləyən rezerv: <b>{g.pendingReservations}</b>{g.expiringSoon ? `, ${g.expiringSoon}-nin vaxtı 6 saatdan az qalıb` : ''}. <button className="btn sm" style={{ marginLeft: 8 }} onClick={onRes}>Rezervlərə keç</button></div>}
      <div className="acts"><button className="btn ghost" onClick={onClose}>Bağla</button><button className="btn" onClick={onStock}>Stoka keç</button></div>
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
      toast(out.unlocked.length ? `Satış təsdiqləndi. ${r.dealer.name} üçün ${out.unlocked.map((t) => TIER_LABEL[t]).join(', ')} açıldı.` : `Satış təsdiqləndi: ${r.dealer.name}`);
    } catch (e) { toast((e as Error).message); }
    refresh();
  };
  const decide = can(me, 'RESERVATIONS_DECIDE');
  return (
    <>
      <div className="hd"><h2>Rezervlər</h2>
        <select className="sel" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="ACTIVE">Təsdiq gözləyən</option><option value="APPROVED">Təsdiqlənmiş</option><option value="REJECTED">Rədd edilmiş</option><option value="EXPIRED">Vaxtı bitmiş</option><option value="CANCELLED">Ləğv edilmiş</option>
        </select>
      </div>
      {!list ? <Spinner /> : !list.length ? <div className="empty">Bu statusda rezerv yoxdur</div> : (
        <div className="scroll"><table className="stack"><thead><tr><th>Diler</th><th>Maşın</th><th>Yaş</th><th>Bölmə</th><th>Promo 2</th>{me.role === 'SUPER_ADMIN' || can(me, 'COST_VIEW') ? <th>Promo 3</th> : null}<th>{status === 'ACTIVE' ? 'Qalan vaxt' : 'Qərar'}</th><th /></tr></thead>
          <tbody>{list.map((r) => (
            <tr key={r.id}>
              <td data-l="Diler"><b>{r.dealer.name}</b>{status === 'ACTIVE' && (r.overdue || r.fromQueue || r.queue > 0) && <div className="chips" style={{ marginTop: 4 }}>
                {r.overdue && <span className="tag res" title={r.escalatedAt ? `Rəhbərliyə ${dt(r.escalatedAt)} bildirilib` : 'Təsdiq gecikir'}>Gecikir{r.escalatedAt ? ' · rəhbərliyə bildirildi' : ''}</span>}
                {r.fromQueue && <span className="tag">Növbədən keçib</span>}
                {r.queue > 0 && <span className="tag">Növbədə {r.queue} diler</span>}
              </div>}</td>
              <td data-l="Maşın">{r.car.brand} {r.car.model} {r.car.trim} · {r.car.year}<br /><span className="mono hint">{r.car.vin}</span></td>
              <td className="n" data-l="Yaş">{r.ageAtReserve} gün</td>
              <td data-l="Bölmə">{r.tier ? TIER_LABEL[r.tier] : '—'}</td>
              <td className="n" data-l="Promo 2">{money(r.car.promo2Price)}</td>
              {r.car.promo3Price !== null && <td className="n" data-l="Promo 3">{money(r.car.promo3Price)}</td>}
              <td className="n" data-l={status === 'ACTIVE' ? 'Qalan vaxt' : 'Qərar'}>{status === 'ACTIVE' ? <>{left(r.expiresAt)}{r.extendedAt ? <><br /><span className="tag sold">24 saat uzadılıb</span></> : r.extensionRequestedAt ? <><br /><span className="tag res">Diler uzatma istəyir</span></> : null}</> : <>{r.decidedAt ? dt(r.decidedAt) : '—'}{r.decidedBy ? <><br /><span className="hint">{r.decidedBy}</span></> : null}{r.note ? <><br /><span className="hint">{r.note}</span></> : null}</>}</td>
              <td data-l="">{status === 'ACTIVE' && decide && <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                <button className="btn sm ok" onClick={() => approve(r)}>Satışı təsdiqlə</button>
                {!r.extendedAt && <button className={`btn sm${r.extensionRequestedAt ? '' : ' ghost'}`} title="Rezervi bir dəfə 24 saat uzadır" onClick={() => act(() => api.post(`/admin/reservations/${r.id}/extend`), `${r.dealer.name}: rezerv 24 saat uzadıldı`).then(refresh)}>24 saat uzat</button>}
                <button className="btn sm ghost" onClick={() => setReject(r)}>Rədd et</button>
              </div>}</td>
            </tr>
          ))}</tbody></table></div>
      )}
      <h2 style={{ fontSize: 22, margin: '32px 0 10px' }}>Bu ayın satışları</h2>
      {!sales ? <Spinner /> : !sales.length ? <div className="empty">Bu ay hələ satış yoxdur</div> : (
        <div className="scroll"><table className="stack"><thead><tr><th>Tarix</th><th>Diler</th><th>Maşın</th><th>Yaş</th><th>Diler qiyməti</th></tr></thead>
          <tbody>{sales.map((s) => <tr key={s.id}><td className="n" data-l="Tarix">{dt(s.soldAt)}</td><td data-l="Diler">{s.dealer}</td><td data-l="Maşın">{s.car.brand} {s.car.model} {s.car.trim} <span className="mono hint">{s.car.vin}</span></td><td className="n" data-l="Yaş">{s.ageAtSale} gün</td><td className="n" data-l="Qiymət">{money(s.dealerPrice)}</td></tr>)}</tbody></table></div>
      )}
      <Modal open={!!reject} onClose={() => setReject(null)}>
        {reject && <form onSubmit={async (e) => { e.preventDefault(); const note = String(new FormData(e.currentTarget).get('note') || ''); if (await act(() => api.post(`/admin/reservations/${reject.id}/reject`, { note: note || undefined }), 'Rezerv rədd edildi, maşın yenidən açıqdır')) { setReject(null); refresh(); } }}>
          <h2 style={{ fontSize: 22 }}>Rezervi rədd et</h2>
          <p style={{ margin: 0 }}>{reject.dealer.name} · {reject.car.brand} {reject.car.model}</p>
          <label className="field">Səbəb (dilerə görünmür, auditdə qalır)<textarea name="note" maxLength={500} /></label>
          <div className="acts"><button type="button" className="btn ghost" onClick={() => setReject(null)}>Ləğv et</button><button className="btn danger">Rədd et</button></div>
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
  const maxT = Math.max(1, ...(r?.trend.map((t) => Math.max(t.sold, t.failed)) ?? [1]));
  return (
    <>
      <div className="hd"><h2>Analitika və hesabat</h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input className="sel" type="month" value={from} max={cur} onChange={(e) => e.target.value && setFrom(e.target.value)} aria-label="Başlanğıc ay" />
          <span className="hint">–</span>
          <input className="sel" type="month" value={to} min={from} max={cur} onChange={(e) => e.target.value && setTo(e.target.value)} aria-label="Son ay" />
          <a className="btn" href={`/api/admin/reports/export?${q}`} download>Excel-ə çıxar</a>
        </div>
      </div>
      {!r ? <Spinner /> : <>
        <div className="kpis">
          <div className="kpi"><b>{r.kpi.sales}</b><span>Satış · {money(r.kpi.salesValue)}</span></div>
          {r.kpi.margin !== null && <div className="kpi"><b>{money(r.kpi.margin).replace(' ₼', '')}</b><span>Marja (Promo 2 − Promo 3), ₼</span></div>}
          <div className="kpi"><b>{r.kpi.conversion === null ? '—' : `${r.kpi.conversion}%`}</b><span>Rezervdən satışa çevrilmə · {r.kpi.reservations} rezerv</span></div>
          <div className="kpi"><b>{r.kpi.cancelled + r.kpi.expired + r.kpi.rejected}</b><span>Satışsız rezerv: {r.kpi.cancelled} ləğv, {r.kpi.expired} vaxtı bitdi, {r.kpi.rejected} rədd</span></div>
          <div className="kpi"><b>{Math.round(r.kpi.blockedHours)}</b><span>Stokun satışsız məşğul saxlandığı saat</span></div>
          <div className="kpi"><b style={{ color: r.kpi.riskyDealers ? 'var(--acc)' : undefined }}>{r.kpi.riskyDealers}</b><span>Riskli diler</span></div>
          <div className="kpi"><b>{r.kpi.avgAgeAtSale ?? '—'}</b><span>Satışda orta yaş, gün</span></div>
          <div className="kpi"><b>{r.kpi.freeStock}</b><span>Hazırda free stock · {money(r.kpi.freeStockValue)}</span></div>
        </div>

        <div className="split">
          <section className="rule">
            <h3 style={{ fontSize: 18, marginBottom: 12 }}>Son 6 ay</h3>
            <div className="bars" role="img" aria-label="Son 6 ayda satış və satışsız rezervlər">
              {r.trend.map((t) => (
                <div key={t.period} className="tbar">
                  <div className="cols">
                    <i style={{ height: `${(t.sold / maxT) * 100}%`, background: 'var(--acc)' }} title={`${t.sold} satış`} />
                    <i style={{ height: `${(t.failed / maxT) * 100}%`, background: '#a3a3a3' }} title={`${t.failed} satışsız rezerv`} />
                  </div>
                  <b>{t.sold}</b><span>{periodLabel(t.period).slice(0, 3)}</span>
                </div>
              ))}
            </div>
            <div className="legend"><span><i style={{ background: 'var(--acc)' }} />Satış</span><span><i style={{ background: '#a3a3a3' }} />Satışsız rezerv (ləğv, vaxtı bitən, rədd)</span></div>
          </section>
          <section className="rule">
            <h3 style={{ fontSize: 18, marginBottom: 12 }}>Bölmələr üzrə</h3>
            <table><thead><tr><th>Bölmə</th><th className="n">Hazırda stokda</th><th className="n">Dövrdə satılıb</th></tr></thead>
              <tbody>{r.byTier.map((t) => <tr key={t.tier}><td>{TIER_LABEL[t.tier]}</td><td className="n">{t.stock}</td><td className="n">{t.sold}</td></tr>)}</tbody></table>
            {r.models.length > 0 && <>
              <h3 style={{ fontSize: 18, margin: '18px 0 8px' }}>Ən çox satılan modellər</h3>
              <table><tbody>{r.models.slice(0, 5).map((m) => <tr key={m.brand + m.model}><td>{m.brand} {m.model}</td><td className="n">{m.sold}</td><td className="n">{money(m.value)}</td></tr>)}</tbody></table>
            </>}
          </section>
        </div>

        <h2 style={{ fontSize: 22, margin: '28px 0 6px' }}>Diler reytinqi və hədəflər</h2>
        <p className="hint" style={{ marginBottom: 10 }}>Sıralama: satış sayı, bərabər olduqda daha köhnə stok satan, sonra daha az uğursuz rezervi olan diler öndədir. Aylıq hədəf "Dilerlər" tabında təyin olunur{r.from !== r.to ? ', bir neçə ay seçiləndə hədəf aylara vurulur' : ''}.</p>
        {!r.ranking.length ? <div className="empty">Aktiv diler yoxdur</div> : (
          <div className="scroll"><table className="stack"><thead><tr><th className="n">Yer</th><th>Diler</th><th className="n">Satış</th><th className="n">Orta yaş</th><th className="n">Uğursuz rezerv</th><th>Hədəf</th></tr></thead>
            <tbody>{r.ranking.map((x) => (
              <tr key={x.dealerId}>
                <td className="n" data-l="Yer"><b style={{ color: x.rank <= 3 && x.sold ? 'var(--acc)' : undefined }}>{x.rank}</b></td>
                <td data-l="Diler"><b>{x.dealer}</b></td>
                <td className="n" data-l="Satış">{x.sold}</td>
                <td className="n" data-l="Orta yaş">{x.avgAge !== null ? `${x.avgAge} gün` : '—'}</td>
                <td className="n" data-l="Uğursuz">{x.failed}</td>
                <td data-l="Hədəf">{x.target ? <div style={{ display: 'grid', gap: 4, minWidth: 140 }}><span className="n" style={{ fontSize: 13 }}>{x.sold} / {x.target} · {x.targetPct}%</span><div className="bar"><b style={{ width: `${Math.min(100, x.targetPct ?? 0)}%`, background: (x.targetPct ?? 0) >= 100 ? '#1f9d55' : undefined }} /></div></div> : <span className="hint">Təyin edilməyib</span>}</td>
              </tr>
            ))}</tbody></table></div>
        )}

        <h2 style={{ fontSize: 22, margin: '28px 0 6px' }}>Dilerlər üzrə davranış</h2>
        <p className="hint" style={{ marginBottom: 10 }}>"Riskli": dövrdə {r.risk.minFailed} və ya daha çox satışsız rezerv və çevrilmə {Math.round(r.risk.maxConversion * 100)}%-dən az. Belə dilerlər stoku tez-tez məşğul saxlayır.</p>
        {!r.dealers.length ? <div className="empty">Bu dövrdə aktivlik yoxdur</div> : (
          <div className="scroll"><table className="stack"><thead><tr><th>Diler</th><th className="n">Rezerv</th><th className="n">Satış</th><th className="n">Ləğv</th><th className="n">Vaxtı bitdi</th><th className="n">Rədd</th><th className="n">Çevrilmə</th><th className="n">Satışsız məşğul</th><th className="n">Satış dəyəri</th><th /></tr></thead>
            <tbody>{r.dealers.map((d) => (
              <tr key={d.dealerId}>
                <td data-l="Diler"><b>{d.dealer}</b><br /><span className="hint mono">{d.voen}</span></td>
                <td className="n" data-l="Rezerv">{d.reservations}{d.active_ ? <span className="hint"> ({d.active_} aktiv)</span> : null}</td>
                <td className="n" data-l="Satış">{d.sold}</td>
                <td className="n" data-l="Ləğv">{d.cancelled}{d.avgHoursToCancel !== null && <><br /><span className="hint">orta {d.avgHoursToCancel} saat sonra</span></>}</td>
                <td className="n" data-l="Vaxtı bitdi">{d.expired}</td>
                <td className="n" data-l="Rədd">{d.rejected}</td>
                <td className="n" data-l="Çevrilmə">{pct(d.conversion)}</td>
                <td className="n" data-l="Satışsız məşğul">{Math.round(d.blockedHours)} saat</td>
                <td className="n" data-l="Satış dəyəri">{money(d.salesValue)}</td>
                <td data-l="">{d.risk ? <span className="tag res">Riskli</span> : !d.active ? <span className="tag">Bloklanıb</span> : null}</td>
              </tr>
            ))}</tbody></table></div>
        )}

        <h2 style={{ fontSize: 22, margin: '28px 0 10px' }}>Stoku satışsız məşğul saxlayan rezervlər</h2>
        {!r.failed.length ? <div className="empty">Bu dövrdə yoxdur</div> : (
          <div className="scroll"><table className="stack"><thead><tr><th>Rezerv vaxtı</th><th>Diler</th><th>Maşın</th><th>Nəticə</th><th className="n">Məşğul saat</th><th>Qeyd</th></tr></thead>
            <tbody>{r.failed.map((f) => (
              <tr key={f.id}>
                <td className="n" data-l="Vaxt">{dt(f.createdAt)}</td>
                <td data-l="Diler">{f.dealer}</td>
                <td data-l="Maşın">{f.car} · {f.year}<br /><span className="hint mono">{f.vin}</span></td>
                <td data-l="Nəticə"><span className={FAILED[f.status][1]}>{FAILED[f.status][0]}</span></td>
                <td className="n" data-l="Məşğul">{f.heldHours}</td>
                <td data-l="Qeyd" className="hint">{[f.note, f.decidedBy].filter(Boolean).join(' · ')}</td>
              </tr>
            ))}</tbody></table></div>
        )}

        <h2 style={{ fontSize: 22, margin: '28px 0 10px' }}>Satışlar</h2>
        {!r.sales.length ? <div className="empty">Bu dövrdə satış yoxdur</div> : (
          <div className="scroll"><table className="stack"><thead><tr><th>Tarix</th><th>Diler</th><th>Maşın</th><th className="n">Yaş</th><th className="n">Satış qiyməti</th><th className="n">Diler qiyməti</th>{r.kpi.margin !== null && <th className="n">Marja</th>}</tr></thead>
            <tbody>{r.sales.map((s) => (
              <tr key={s.vin}>
                <td className="n" data-l="Tarix">{dt(s.soldAt)}</td><td data-l="Diler">{s.dealer}</td>
                <td data-l="Maşın">{s.car} · {s.year}<br /><span className="hint mono">{s.vin}</span></td>
                <td className="n" data-l="Yaş">{s.ageAtSale} gün</td><td className="n" data-l="Satış">{money(s.price)}</td><td className="n" data-l="Diler">{money(s.dealerPrice)}</td>
                {s.margin !== null && <td className="n" data-l="Marja" style={{ color: s.margin < 0 ? 'var(--acc)' : undefined }}>{money(s.margin)}</td>}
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
      else if (edit) { const { voen: _v, ...rest } = f; void _v; await api.patch(`/admin/dealers/${edit.id}`, rest); toast('Məlumatlar yeniləndi'); }
      setEdit(null); reload();
    } catch (e2) { toast((e2 as Error).message); }
  };
  const rows = (list ?? []).filter((x) => !q || `${x.name} ${x.voen}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <div className="hd"><h2>Dilerlər</h2>{manage && <button className="btn" onClick={() => setEdit('new')}>+ Diler əlavə et</button>}</div>
      <div className="filters"><input className="sel" placeholder="Ad və ya VÖEN axtar" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: '1 1 240px' }} /></div>
      {!list ? <Spinner /> : (
        <div className="scroll"><table className="stack"><thead><tr><th>Diler</th><th>VÖEN</th><th>Əlaqə</th><th>Account menecer</th><th>Bu ay</th><th>Açıq bölmələr</th><th>Hesab</th><th /></tr></thead>
          <tbody>{rows.map((x) => (
            <tr key={x.id}>
              <td data-l="Diler"><b>{x.name}</b></td>
              <td className="n mono" data-l="VÖEN">{x.voen}</td>
              <td data-l="Əlaqə">{x.contactName}<br /><span className="hint" style={{ whiteSpace: 'nowrap' }}>{x.phone}</span></td>
              <td data-l="Menecer">{x.accountManager.name}</td>
              <td className="n" data-l="Bu ay">{x.monthSales}{x.monthlyTarget ? ` / ${x.monthlyTarget}` : ''} satış · {x.activeReservations} rezerv{x.monthlyTarget ? <><br /><span className="hint">hədəf {x.monthlyTarget}</span></> : null}</td>
              <td data-l="Bölmələr"><div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><div className="mini">{([90, 80, 70, 60] as TierId[]).map((t) => <i key={t} className={x.progress.open[t] ? 'on' : ''} />)}</div><span className="n" style={{ fontSize: 13 }}>{x.progress.highestOpen}+</span></div></td>
              <td data-l="Hesab">{!x.active ? <span className="tag res" title={x.blockedReason ?? ''}>Bloklanıb</span> : x.locked ? <span className="tag res">Müvəqqəti kilid</span> : x.pendingFirstLogin ? <span className="tag">İlk giriş gözlənilir</span> : <span className="tag sold">Aktiv</span>}{x.active && x.limits?.risky && <><br /><span className={`tag${x.limits.restricted ? ' res' : ''}`} title={`Son 30 gündə ${x.limits.failed} rezerv satışsız bitib, çevrilmə ${Math.round((x.limits.conversion ?? 0) * 100)}%`}>{x.limits.restricted ? `Limit: ${x.limits.max} rezerv, ${x.limits.hours} saat` : 'Riskli · istisna'}</span></>}{x.lastLoginAt && <div className="hint">Son giriş {dt(x.lastLoginAt)}</div>}{!x.active && x.blockedReason && <div className="hint" style={{ maxWidth: 220 }}>{x.blockedReason}</div>}</td>
              <td data-l=""><div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                {manage && <button className="btn sm ghost" onClick={() => setEdit(x)}>Düzəliş</button>}
                {manage && <button className="btn sm ghost" onClick={() => act(async () => { setPw(await api.post<TempPw>(`/admin/dealers/${x.id}/reset-password`)); reload(); })}>Parolu sıfırla</button>}
                {can(me, 'DEALERS_BLOCK') && (x.active
                  ? <button className="btn sm danger" onClick={() => setBlock(x)}>Blokla</button>
                  : <button className="btn sm ghost" onClick={() => act(() => api.post(`/admin/dealers/${x.id}/unblock`), `${x.name} blokdan çıxarıldı`).then(reload)}>Blokdan çıxar</button>)}
              </div></td>
            </tr>
          ))}</tbody></table></div>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)}>
        {edit && <form onSubmit={save}>
          <h2 style={{ fontSize: 22 }}>{edit === 'new' ? 'Yeni diler qeydiyyatı' : edit.name}</h2>
          <label className="field">Şirkət adı<input name="name" required minLength={2} defaultValue={edit !== 'new' ? edit.name : ''} /></label>
          <label className="field">VÖEN (giriş adı)<input name="voen" required inputMode="numeric" pattern="[0-9]{10}" maxLength={10} defaultValue={edit !== 'new' ? edit.voen : ''} disabled={edit !== 'new'} /></label>
          <label className="field">Əlaqədar şəxs<input name="contactName" required defaultValue={edit !== 'new' ? edit.contactName : ''} /></label>
          <label className="field">Mobil nömrə (SMS OTP)<input name="phone" required placeholder="+994 50 555 00 00" defaultValue={edit !== 'new' ? edit.phone : ''} /></label>
          <label className="field">Account menecer<select name="accountManagerId" required defaultValue={edit !== 'new' ? edit.accountManager.id : me.id}>{admins?.filter((a) => a.active).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
          <label className="field">Aylıq satış hədəfi (istəyə görə)<input name="monthlyTarget" type="number" min={1} max={500} step={1} placeholder="məs. 3" defaultValue={edit !== 'new' && edit.monthlyTarget ? edit.monthlyTarget : ''} /></label>
          <label className="chk"><input type="checkbox" name="riskExempt" defaultChecked={edit !== 'new' && edit.riskExempt} /><span>Avtomatik limitdən azad et<small>Son 30 gündə 3+ rezerv satışsız bitib və çevrilmə 40%-dən aşağıdırsa, limit avtomatik 1 rezerv və 24 saata enir. Bu dilerə tətbiq olunmasın.</small></span></label>
          {edit === 'new' && <p className="hint">Sistem birdəfəlik parol yaradacaq. İlk girişdə diler öz parolunu təyin edəcək.</p>}
          {edit !== 'new' && <p className="hint">Nömrə dəyişsə, dilerin açıq sessiyaları bağlanır.</p>}
          <div className="acts"><button type="button" className="btn ghost" onClick={() => setEdit(null)}>Ləğv et</button><button className="btn">{edit === 'new' ? 'Qeydiyyatdan keçir' : 'Saxla'}</button></div>
        </form>}
      </Modal>
      <Modal open={!!block} onClose={() => setBlock(null)}>
        {block && <form onSubmit={async (e) => { e.preventDefault(); const reason = String(new FormData(e.currentTarget).get('reason')); if (await act(() => api.post(`/admin/dealers/${block.id}/block`, { reason }), `${block.name} bloklandı`)) { setBlock(null); reload(); } }}>
          <h2 style={{ fontSize: 22 }}>{block.name} bloklansın?</h2>
          <p className="hint">Diler dərhal sistemdən çıxarılacaq, yenidən daxil ola bilməyəcək. Aktiv rezervləri ({block.activeReservations}) ləğv olunacaq və maşınlar digər dilerlər üçün açılacaq.</p>
          <label className="field">Səbəb (məcburi)<textarea name="reason" required minLength={3} maxLength={500} /></label>
          <div className="acts"><button type="button" className="btn ghost" onClick={() => setBlock(null)}>Ləğv et</button><button className="btn danger">Blokla</button></div>
        </form>}
      </Modal>
      <Modal open={!!pw} onClose={() => setPw(null)}>
        {pw && <form method="dialog">
          <h2 style={{ fontSize: 22 }}>Birdəfəlik parol</h2>
          <p style={{ margin: 0 }}>{pw.name} · giriş adı (VÖEN): <b className="mono">{pw.voen}</b></p>
          <div style={{ font: '500 26px/1 ui-monospace,Menlo,monospace', letterSpacing: '.08em', background: 'var(--panel)', padding: 16, borderRadius: 10, textAlign: 'center', userSelect: 'all' }}>{pw.tempPassword}</div>
          <p className="hint">Parol yalnız indi göstərilir və {dt(pw.tempPasswordExpiresAt)}-ə qədər etibarlıdır. Dilerə ayrıca kanalla (şəxsən və ya zəng ilə) çatdırın, e-poçt və ya mesajla göndərməyin.</p>
          <div className="acts"><button className="btn">Bağla</button></div>
        </form>}
      </Modal>
    </>
  );
}

// ---------------- Stock ----------------
interface CarRow { id: string; vin: string; brand: string; model: string; trim: string; year: number; color: string; arrivalDate: string; price: number; promo1Price: number; promo2Price: number; promo3Price: number | null; previousPromo2Price: number | null; status: string; age: number; tier: TierId | null; dealer: string | null; pendingPrice?: boolean }
interface Summary { available: number; reserved: number; soldThisMonth: number; value: number; byTier: Record<TierId, number>; lastImport: { at: string; fileName: string; mode: string; added: number; updated: number; removed: number } | null }
const STATUS: Record<string, [string, string]> = { AVAILABLE: ['Açıq', 'tag'], RESERVED: ['Rezerv', 'tag res'], SOLD: ['Satılıb', 'tag sold'], REMOVED: ['Stokdan çıxıb', 'tag'] };

function Stock({ me }: { me: AdminMe }) {
  const [tier, setTier] = useState('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [list, reload] = useData<CarRow[]>(`/admin/stock?${new URLSearchParams({ ...(tier && { tier }), ...(status && { status }), ...(q && { q }) })}`);
  const [sum, reloadSum] = useData<Summary>('/admin/stock/summary');
  const [mode, setMode] = useState('DAILY');
  const [result, setResult] = useState<{ added: number; updated: number; removed: number; errors: { row: number; message: string; warning?: boolean }[] } | null>(null);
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
  const tiers: TierId[] = [90, 80, 70, 60];
  const total = sum ? tiers.reduce((a, t) => a + sum.byTier[t], 0) || 1 : 1;
  return (
    <>
      {sum && <div className="kpis">
        <div className="kpi"><b>{sum.available}</b><span>Satışa açıq</span></div>
        <div className="kpi"><b>{sum.reserved}</b><span>Rezervdə</span></div>
        <div className="kpi"><b>{sum.soldThisMonth}</b><span>Bu ay satılıb</span></div>
        <div className="kpi"><b>{money(sum.value).replace(' ₼', '')}</b><span>Free stock dəyəri (satış qiyməti), ₼</span></div>
      </div>}
      {can(me, 'STOCK_IMPORT') && (
        <div className="rule" style={{ marginBottom: 24, display: 'grid', gap: 10 }}>
          <h3 style={{ fontSize: 18 }}>Excel ilə stok yükləmə</h3>
          <p>{sum?.lastImport ? <>Son yükləmə: {dt(sum.lastImport.at)} · {sum.lastImport.fileName} · {sum.lastImport.added} yeni, {sum.lastImport.updated} yenilənən{sum.lastImport.removed ? `, ${sum.lastImport.removed} çıxarılan` : ''}.</> : 'Hələ yükləmə edilməyib.'}</p>
          <p>Sütunlar: <b>VIN, Marka, Model, Komplektasiya, İstehsal ili, Rəng, Anbara giriş tarixi</b> (və ya <b>Stokda qalma günü</b>), <b>Satış qiyməti, Promo 1, Promo 3</b>. Marka: Toyota, Mazda, Mitsubishi və ya BYD. Promo 2 avtomatik hesablanır (Promo 1 − 1%). Eyni VIN yenidən yüklənəndə məlumatlar yenilənir.</p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <select className="sel" value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Yükləmə növü">
              <option value="DAILY">Gündəlik: əlavə et və yenilə</option>
              {me.role === 'SUPER_ADMIN' && <option value="FULL">Tam: faylda olmayan açıq maşınları çıxar</option>}
            </select>
            <label className="btn" style={{ cursor: busy ? 'default' : 'pointer' }}>{busy ? 'Yüklənir…' : 'Excel faylı seç (.xlsx)'}<input type="file" accept=".xlsx" hidden disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f); }} /></label>
          </div>
          <div><button className="btn sm ghost" onClick={() => setHistoryOpen(true)}>Yükləmə tarixçəsi və geri qaytarma</button></div>
          {result && <div className="banner">
            <b>{result.added} yeni, {result.updated} yenilənən{result.removed ? `, ${result.removed} stokdan çıxarılan` : ''}.</b>
            {result.errors.length > 0 && <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{result.errors.slice(0, 20).map((x, i) => <li key={i}>Sətir {x.row}: {x.message}{x.warning ? '' : ' (yüklənmədi)'}</li>)}{result.errors.length > 20 && <li>və daha {result.errors.length - 20} sətir…</li>}</ul>}
          </div>}
        </div>
      )}
      {requests && requests.length > 0 && <PriceRequests me={me} list={requests} onDone={() => { reloadRequests(); reload(); }} />}
      <div className="hd"><h2>Ageing üzrə stok</h2></div>
      {sum && <>
        <div className="dist">{tiers.map((t, i) => sum.byTier[t] ? <div key={t} style={{ width: `${(sum.byTier[t] / total) * 100}%`, background: col[i] }}>{sum.byTier[t]}</div> : null)}</div>
        <div className="legend">{tiers.map((t, i) => <span key={t}><i style={{ background: col[i] }} />{TIER_LABEL[t]}</span>)}</div>
      </>}
      <div className="filters">
        <input className="sel" placeholder="VIN, marka, model və ya komplektasiya" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: '1 1 220px' }} />
        <select className="sel" value={tier} onChange={(e) => setTier(e.target.value)} aria-label="Bölmə"><option value="">Bütün bölmələr</option>{tiers.map((t) => <option key={t} value={t}>{TIER_LABEL[t]}</option>)}</select>
        <select className="sel" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">Aktiv stok</option><option value="AVAILABLE">Açıq</option><option value="RESERVED">Rezerv</option><option value="SOLD">Satılıb</option><option value="REMOVED">Stokdan çıxıb</option></select>
      </div>
      {!list ? <Spinner /> : !list.length ? <div className="empty">Nəticə yoxdur</div> : (
        <div className="scroll"><table className="stack"><thead><tr><th>Maşın</th><th>VIN</th><th>Stokda</th><th>Satış</th><th>Promo 1</th><th>Promo 2</th>{cost && <th>Promo 3</th>}<th>Status</th><th /></tr></thead>
          <tbody>{list.map((c) => (
            <tr key={c.id}>
              <td data-l="Maşın"><b>{c.brand} {c.model}</b> · {c.year}<br /><span className="hint">{[c.trim, c.color].filter(Boolean).join(' · ')}</span></td>
              <td className="n mono" data-l="VIN">{c.vin}</td>
              <td className="n" data-l="Stokda">{c.age} gün<br /><span className="hint">{c.tier ? TIER_LABEL[c.tier] : '60 gündən az'}</span></td>
              <td className="n" data-l="Satış">{money(c.price)}</td>
              <td className="n" data-l="Promo 1">{money(c.promo1Price)}</td>
              <td className="n" data-l="Promo 2">{c.previousPromo2Price && <s className="hint">{money(c.previousPromo2Price)}</s>} {money(c.promo2Price)}</td>
              {cost && <td className="n" data-l="Promo 3">{c.promo3Price !== null ? money(c.promo3Price) : '—'}</td>}
              <td data-l="Status"><span className={STATUS[c.status][1]}>{STATUS[c.status][0]}{c.dealer ? ` · ${c.dealer}` : ''}</span>{c.pendingPrice && <><br /><span className="tag res">Qiymət təsdiq gözləyir</span></>}</td>
              <td data-l="">{can(me, 'STOCK_IMPORT') && c.status !== 'SOLD' && <button className="btn sm ghost" onClick={() => setPrice(c)}>Qiymət</button>}</td>
            </tr>
          ))}</tbody></table></div>
      )}
      <Modal open={!!price} onClose={() => setPrice(null)}>
        {price && <form onSubmit={async (e) => {
          e.preventDefault();
          const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
          const body = { price: Number(f.price), promo1Price: Number(f.promo1Price), ...(cost ? { promo3Price: Number(f.promo3Price) } : {}) };
          try {
            const out = await api.patch<{ pending: boolean }>(`/admin/stock/${price.id}/prices`, body);
            toast(out.pending ? 'Promo 2 maya dəyərindən aşağı düşür. Dəyişiklik ikinci adminin təsdiqini gözləyir.' : 'Qiymətlər yeniləndi');
            setPrice(null); reload(); reloadRequests();
          } catch (e2) { toast((e2 as Error).message); }
        }}>
          <h2 style={{ fontSize: 22 }}>{price.brand} {price.model} {price.trim}</h2>
          <p className="hint mono">{price.vin}</p>
          <label className="field">Satış qiyməti (salon), ₼<input name="price" type="number" min={1} step={1} required defaultValue={price.price} /></label>
          <label className="field">Promo 1 (müştəri üçün maksimum endirim), ₼<input name="promo1Price" type="number" min={1} step={1} required defaultValue={price.promo1Price} /></label>
          <p className="hint">Promo 2 avtomatik: Promo 1 − 1%. Promo 2 azalanda dilerlərə "Endirim" kimi göstərilir, maşını seçilmişlərə əlavə edən dilerlərə SMS gedir. Promo 2 maya dəyərindən (Promo 3) aşağı düşərsə, dəyişiklik ikinci admin təsdiqləyənə qədər tətbiq olunmur.</p>
          {cost && <label className="field">Promo 3 (maya + landed cost), ₼<input name="promo3Price" type="number" min={1} step={1} required defaultValue={price.promo3Price ?? undefined} /></label>}
          <div className="acts"><button type="button" className="btn ghost" onClick={() => setPrice(null)}>Ləğv et</button><button className="btn">Saxla</button></div>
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

function PriceRequests({ me, list, onDone }: { me: AdminMe; list: PriceReq[]; onDone: () => void }) {
  const act = useAction();
  const approver = can(me, 'PRICE_APPROVE');
  return (
    <section className="rule" style={{ marginBottom: 24, borderColor: 'var(--acc)' }}>
      <h3 style={{ fontSize: 18 }}>Təsdiq gözləyən qiymətlər <span className="badge">{list.length}</span></h3>
      <p className="hint" style={{ margin: '4px 0 10px' }}>Bu dəyişikliklər Promo 2-ni maya dəyərindən aşağı salır. İkinci admin təsdiqləyənə qədər köhnə qiymət qüvvədədir. Öz sorğunuzu təsdiq edə bilməzsiniz.</p>
      <div className="scroll"><table className="stack"><thead><tr><th>Maşın</th><th className="n">Satış</th><th className="n">Promo 1</th><th className="n">Promo 2</th>{list[0].promo3Price !== null && <th className="n">Maya altında</th>}<th>Sorğu</th><th /></tr></thead>
        <tbody>{list.map((r) => (
          <tr key={r.id}>
            <td data-l="Maşın"><b>{r.car.brand} {r.car.model}</b> {r.car.trim} · {r.car.year}<br /><span className="hint mono">{r.car.vin} · {r.car.age} gün</span></td>
            <td className="n" data-l="Satış"><s className="hint">{money(r.car.price)}</s><br />{money(r.price)}</td>
            <td className="n" data-l="Promo 1"><s className="hint">{money(r.car.promo1Price)}</s><br />{money(r.promo1Price)}</td>
            <td className="n" data-l="Promo 2"><s className="hint">{money(r.car.promo2Price)}</s><br /><b>{money(r.promo2Price)}</b></td>
            {r.promo3Price !== null && <td className="n" data-l="Maya altında" style={{ color: 'var(--acc)' }}>−{money(r.belowCostBy ?? 0)}</td>}
            <td data-l="Sorğu">{r.requestedBy}<br /><span className="hint">{dt(r.createdAt)}</span></td>
            <td data-l="">{approver && r.requestedById !== me.id ? <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
              <button className="btn sm ok" onClick={() => act(() => api.post(`/admin/price-requests/${r.id}/approve`), 'Qiymət təsdiqləndi və tətbiq olundu').then(onDone)}>Təsdiqlə</button>
              <button className="btn sm ghost" onClick={() => act(() => api.post(`/admin/price-requests/${r.id}/reject`), 'Sorğu rədd edildi').then(onDone)}>Rədd et</button>
            </div> : <span className="hint">{r.requestedById === me.id ? 'Başqa admin təsdiqləməlidir' : 'Təsdiq icazəsi yoxdur'}</span>}</td>
          </tr>
        ))}</tbody></table></div>
    </section>
  );
}

// ---------------- Import history ----------------
interface Batch { id: string; at: string; fileName: string; mode: 'DAILY' | 'FULL'; source: 'EXCEL' | 'API'; createdBy: string; added: number; updated: number; removed: number; errors: number; rolledBackAt: string | null; rolledBackBy: string | null; canRollback: boolean }
interface Change { vin: string; kind: 'ADDED' | 'UPDATED' | 'REMOVED'; before: Record<string, string | number> | null; after: Record<string, string | number> | null }
const FIELD: Record<string, string> = { brand: 'Marka', model: 'Model', trim: 'Komplektasiya', year: 'İl', color: 'Rəng', mileageKm: 'Yürüş', arrivalDate: 'Giriş tarixi', price: 'Satış', promo1Price: 'Promo 1', promo2Price: 'Promo 2', promo3Price: 'Promo 3', status: 'Status' };
const fmtVal = (k: string, v: string | number | undefined) => (v === undefined ? '—' : /Price$|^price$/.test(k) ? money(Number(v)) : k === 'status' ? (STATUS[String(v)]?.[0] ?? String(v)) : String(v));

function ImportHistory({ me, onClose, onRolledBack }: { me: AdminMe; onClose: () => void; onRolledBack: () => void }) {
  const [list, reload] = useData<Batch[]>('/admin/stock/imports');
  const [sel, setSel] = useState<Batch | null>(null);
  const [changes] = useData<{ changes: Change[] }>(sel ? `/admin/stock/imports/${sel.id}` : null);
  const [confirm, setConfirm] = useState(false);
  const toast = useToast();
  const rollback = async (b: Batch) => {
    try {
      const out = await api.post<{ restored: number; skipped: { vin: string; reason: string }[] }>(`/admin/stock/imports/${b.id}/rollback`);
      toast(`Geri qaytarıldı: ${out.restored} maşın${out.skipped.length ? `. ${out.skipped.length} maşına toxunulmadı (satılıb və ya rezervdədir)` : ''}`);
      setConfirm(false); setSel(null); reload(); onRolledBack();
    } catch (e) { toast((e as Error).message); }
  };
  return (
    <div className="sheet">
      <div><h2 style={{ fontSize: 24 }}>{sel ? `Yükləmə: ${sel.fileName}` : 'Yükləmə tarixçəsi'}</h2>
        <p className="hint" style={{ margin: '4px 0 0' }}>{sel ? `${dt(sel.at)} · ${sel.createdBy} · ${sel.mode === 'FULL' ? 'tam' : 'gündəlik'}` : 'Hər Excel və ya 1C yükləməsinin nəyi dəyişdiyi. Ən son yükləməni 7 gün ərzində geri qaytarmaq olar (yalnız super admin).'}</p></div>
      {!sel ? (!list ? <Spinner /> : !list.length ? <div className="empty">Hələ yükləmə yoxdur</div> : (
        <div className="scroll"><table className="stack"><thead><tr><th>Vaxt</th><th>Fayl</th><th>Mənbə</th><th className="n">Yeni</th><th className="n">Dəyişən</th><th className="n">Çıxan</th><th className="n">Xəta</th><th /></tr></thead>
          <tbody>{list.map((b) => (
            <tr key={b.id}>
              <td className="n" data-l="Vaxt">{dt(b.at)}</td>
              <td data-l="Fayl">{b.fileName}<br /><span className="hint">{b.createdBy} · {b.mode === 'FULL' ? 'tam' : 'gündəlik'}</span></td>
              <td data-l="Mənbə"><span className="tag">{b.source === 'API' ? '1C / API' : 'Excel'}</span></td>
              <td className="n" data-l="Yeni">{b.added}</td><td className="n" data-l="Dəyişən">{b.updated}</td><td className="n" data-l="Çıxan">{b.removed}</td><td className="n" data-l="Xəta">{b.errors}</td>
              <td data-l=""><div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                <button className="btn sm ghost" onClick={() => setSel(b)}>Dəyişikliklər</button>
                {b.rolledBackAt ? <span className="tag res" title={b.rolledBackBy ?? ''}>Geri qaytarılıb</span> : b.canRollback && me.role === 'SUPER_ADMIN' ? <button className="btn sm danger" onClick={() => { setSel(b); setConfirm(true); }}>Geri qaytar</button> : null}
              </div></td>
            </tr>
          ))}</tbody></table></div>
      )) : (!changes ? <Spinner /> : <>
        {confirm && <div className="banner" style={{ borderColor: 'var(--acc)' }}>
          <b>Bu yükləmə geri qaytarılsın?</b> Yeni əlavə olunan maşınlar stokdan çıxarılacaq, dəyişən maşınların əvvəlki məlumatı və qiyməti bərpa olunacaq, çıxarılanlar geri qayıdacaq. Bu arada satılan və ya rezerv olunan maşınlara toxunulmur. Yükləmədən sonra əl ilə edilən qiymət dəyişiklikləri də əvvəlki dəyərə qayıdır.
          <div className="acts" style={{ marginTop: 8 }}><button className="btn ghost" onClick={() => setConfirm(false)}>İmtina</button><button className="btn danger" onClick={() => rollback(sel)}>Geri qaytar</button></div>
        </div>}
        {!changes.changes.length ? <div className="empty">Bu yükləmə heç nəyi dəyişməyib</div> : (
          <div className="scroll"><table className="stack" style={{ fontSize: 13 }}><thead><tr><th>VIN</th><th>Nə oldu</th><th>Dəyişiklik</th></tr></thead>
            <tbody>{changes.changes.slice(0, 500).map((c, i) => (
              <tr key={i}>
                <td className="mono" data-l="VIN">{c.vin}</td>
                <td data-l="Nə oldu"><span className={c.kind === 'ADDED' ? 'tag sold' : c.kind === 'REMOVED' ? 'tag res' : 'tag'}>{c.kind === 'ADDED' ? 'Yeni' : c.kind === 'REMOVED' ? 'Stokdan çıxdı' : 'Dəyişdi'}</span></td>
                <td data-l="Dəyişiklik">{c.kind === 'ADDED' ? `${c.after?.brand} ${c.after?.model} ${c.after?.trim ?? ''} · ${c.after?.year} · ${fmtVal('price', c.after?.price)}` : c.kind === 'REMOVED' ? 'Faylda yox idi' : Object.keys(c.after ?? {}).map((k) => <div key={k}>{FIELD[k] ?? k}: <s className="hint">{fmtVal(k, c.before?.[k])}</s> → <b>{fmtVal(k, c.after?.[k])}</b></div>)}</td>
              </tr>
            ))}</tbody></table></div>
        )}
        {changes.changes.length > 500 && <p className="hint">İlk 500 dəyişiklik göstərilir.</p>}
      </>)}
      <div className="acts">{sel && <button className="btn ghost" onClick={() => { setSel(null); setConfirm(false); }}>← Siyahıya qayıt</button>}<button className="btn" onClick={onClose}>Bağla</button></div>
    </div>
  );
}

// ---------------- Model photos ----------------
interface PhotoRow { brand: string; model: string; year: number; fallback: boolean; source: 'UPLOAD' | 'AUTO' | null; credit: string | null; sourceUrl: string | null; cars: number; photoId: string | null; url: string | null; updatedAt: string | null; updatedBy: string | null }

function Photos({ me }: { me: AdminMe }) {
  const [list, reload] = useData<PhotoRow[]>('/admin/photos');
  const [busy, setBusy] = useState<string | null>(null);
  const toast = useToast();
  const act = useAction();
  const edit = can(me, 'STOCK_IMPORT');
  const upload = async (r: PhotoRow, file: File) => {
    if (file.size > 8 * 1024 * 1024) return toast('Şəkil 8 MB-dan böyük olmamalıdır');
    const f = new FormData(); f.append('brand', r.brand); f.append('model', r.model); f.append('year', String(r.year)); f.append('file', file);
    setBusy(`${r.brand}|${r.model}|${r.year}`);
    try { await api.upload('/admin/photos', f); toast(`${r.brand} ${r.model} ${r.year}: şəkil yeniləndi`); reload(); } catch (e) { toast((e as Error).message); } finally { setBusy(null); }
  };
  const missing = list?.filter((r) => !r.photoId && r.cars > 0).length ?? 0;
  const auto = async (r: PhotoRow) => {
    const k = `${r.brand}|${r.model}|${r.year}`;
    setBusy(k);
    try { await api.post('/admin/photos/auto-one', { brand: r.brand, model: r.model, year: r.year, next: !!r.photoId }); toast(`${r.brand} ${r.model} ${r.year}: yeni şəkil tapıldı`); reload(); }
    catch (e) { toast((e as Error).message); } finally { setBusy(null); }
  };
  const autoAll = async () => {
    if (await act(() => api.post('/admin/photos/auto'), 'Axtarış başladı. Şəkillər bir neçə dəqiqəyə görünəcək.')) setTimeout(reload, 15_000);
  };
  return (
    <>
      <div className="hd"><h2>Model şəkilləri</h2>{edit && missing > 0 && <button className="btn" onClick={autoAll}>Çatmayanları avtomatik tap</button>}</div>
      <p className="hint" style={{ marginBottom: 16 }}>Hər marka, model və istehsal ili üçün real foto yükləyin. Excel ilə yeni model və ya il gələndə burada avtomatik görünür. Dəqiq il üçün şəkil yoxdursa, həmin modelin ən yaxın ilinin şəkli müvəqqəti göstərilir. JPG, PNG və ya WebP, 8 MB-a qədər; ən yaxşı nəticə üçün açıq fonda, yandan çəkilmiş, üfüqi (16:10) foto. Excel ilə gələn yeni model-illər üçün sistem açıq lisenziyalı foto (Wikimedia Commons) avtomatik tapır, fonunu silib vahid fona qoyur. Bəyənmədiyiniz şəkli "Başqa şəkil" ilə dəyişin və ya rəsmi fotonu yükləyin, yüklənmiş foto avtomatik dəyişdirilmir.{missing ? <> <b style={{ color: 'var(--acc)' }}>{missing} model-ildə öz şəkli yoxdur.</b></> : null}</p>
      {!list ? <Spinner /> : !list.length ? <div className="empty">Stokda model yoxdur</div> : (
        <div className="grid">{list.map((r) => {
          const k = `${r.brand}|${r.model}|${r.year}`;
          return (
            <article key={k} className="car" style={{ gap: 8 }}>
              <div className={`pic${r.url ? ' photo' : ''}`} style={{ aspectRatio: '16/10', height: 'auto' }}>{r.url ? <img src={r.url} alt={`${r.brand} ${r.model}`} loading="lazy" /> : <div className="nophoto"><span>Şəkil yoxdur</span></div>}</div>
              <h3>{r.brand} {r.model} · {r.year}</h3>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{r.fallback && <span className="tag res">Başqa ilin şəkli göstərilir</span>}{r.source === 'AUTO' && <span className="tag">Avtomatik</span>}{r.source === 'UPLOAD' && <span className="tag sold">Rəsmi foto</span>}</div>
              {r.credit && <div className="hint" style={{ fontSize: 11 }}>Foto: {r.sourceUrl ? <a href={r.sourceUrl} target="_blank" rel="noreferrer noopener">{r.credit}</a> : r.credit}</div>}
              <div className="meta">{r.cars ? `Stokda ${r.cars} maşın` : 'Hazırda stokda yoxdur'}{r.updatedAt ? ` · ${d(r.updatedAt)}, ${r.updatedBy}` : ''}</div>
              {edit && <div style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
                <label className={`btn sm${r.photoId ? ' ghost' : ''}`} style={{ cursor: 'pointer', flex: 1, textAlign: 'center' }}>{busy === k ? 'Yüklənir…' : r.photoId ? 'Dəyiş' : `${r.year} şəkli yüklə`}
                  <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={!!busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(r, f); }} />
                </label>
                <button className="btn sm ghost" disabled={!!busy} onClick={() => auto(r)} title="Açıq lisenziyalı foto axtar">{busy === k ? '…' : r.photoId ? 'Başqa şəkil' : 'Avtomatik tap'}</button>
                {r.photoId && <button className="btn sm danger" onClick={() => act(() => api.del(`/admin/photos/${r.photoId}`), 'Şəkil silindi').then(reload)}>Sil</button>}
              </div>}
            </article>
          );
        })}</div>
      )}
    </>
  );
}

// ---------------- Announcements ----------------
interface NewsRow { id: string; title: string; body: string; toAll: boolean; sms: boolean; createdBy: string; createdAt: string; cars: { brand: string; model: string; trim: string; vin: string }[]; recipients: number; read: number }

function News({ me }: { me: AdminMe }) {
  const [list, reload] = useData<NewsRow[]>('/admin/announcements');
  const [open, setOpen] = useState(false);
  const [dealers] = useData<DealerRow[]>(open ? '/admin/dealers' : null);
  const [cars] = useData<CarRow[]>(open ? '/admin/stock?status=AVAILABLE' : null);
  const [segments] = useData<{ id: string; label: string; count: number }[]>(open ? '/admin/announcements/segments' : null);
  const [target, setTarget] = useState('ALL');
  const act = useAction();
  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      title: f.get('title'), body: f.get('body'), sms: f.get('sms') === 'on',
      carIds: f.getAll('carIds').map(String), dealerIds: target === 'PICK' ? f.getAll('dealerIds').map(String) : target,
    };
    if (await act(() => api.post('/admin/announcements', body), 'Elan göndərildi')) { setOpen(false); reload(); }
  };
  return (
    <>
      <div className="hd"><h2>Elanlar</h2>{can(me, 'ANNOUNCEMENTS_SEND') && <button className="btn" onClick={() => setOpen(true)}>+ Yeni elan</button>}</div>
      {!list ? <Spinner /> : !list.length ? <div className="empty">Hələ elan göndərilməyib</div> : (
        <div className="rules">{list.map((a) => (
          <article key={a.id} className="rule">
            <h3 style={{ fontSize: 18 }}>{a.title}</h3>
            <p>{dt(a.createdAt)} · {a.createdBy === 'Sistem' ? 'Avtomatik bildiriş' : a.createdBy} · {a.toAll ? 'bütün dilerlər' : `${a.recipients} diler`}{a.sms ? ' · SMS' : ''}</p>
            <p style={{ color: 'var(--ink)', margin: '8px 0', whiteSpace: 'pre-wrap' }}>{a.body}</p>
            {a.cars.length > 0 && <p>{a.cars.map((c) => `${c.brand} ${c.model} ${c.trim}`.trim()).join(', ')}</p>}
            <p>Oxunub: {a.read} / {a.recipients}</p>
          </article>
        ))}</div>
      )}
      <Modal open={open} onClose={() => setOpen(false)}>
        {open && <form onSubmit={send} style={{ maxHeight: '85vh', overflow: 'auto' }}>
          <h2 style={{ fontSize: 22 }}>Yeni elan</h2>
          <label className="field">Başlıq<input name="title" required minLength={3} maxLength={120} placeholder="Məs. Camry 2.5 Hybrid-ə əlavə endirim" /></label>
          <label className="field">Mətn<textarea name="body" required minLength={3} maxLength={2000} /></label>
          <label className="field">Maşınlar (istəyə görə, Ctrl ilə bir neçəsini seçin)
            <select name="carIds" multiple size={6}>{cars?.filter((c) => c.tier).map((c) => <option key={c.id} value={c.id}>{c.brand} {c.model} {c.trim} · {c.age} gün · …{c.vin.slice(-6)}</option>)}</select>
          </label>
          <label className="field">Kimə
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              {segments?.map((g) => <option key={g.id} value={g.id} disabled={!g.count}>{g.label} · {g.count} diler</option>)}
              <option value="PICK">Dilerləri özüm seçim</option>
            </select>
          </label>
          {target !== 'PICK' && target !== 'ALL' && <p className="hint" style={{ marginTop: -6 }}>Seqment göndərmə anında bu ayın satış və rezervlərinə görə hesablanır.</p>}
          {target === 'PICK' && <label className="field">Dilerlər<select name="dealerIds" multiple size={6} required>{dealers?.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
          <label className="chk"><input type="checkbox" name="sms" /><span>SMS bildirişi də göndər<small>Hər dilerə qısa SMS gedir, SMS balansından istifadə olunur</small></span></label>
          <div className="acts"><button type="button" className="btn ghost" onClick={() => setOpen(false)}>Ləğv et</button><button className="btn">Göndər</button></div>
        </form>}
      </Modal>
    </>
  );
}

// ---------------- Users & permissions ----------------
function Users({ me }: { me: AdminMe }) {
  const [list, reload] = useData<AdminRow[]>('/admin/admins');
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
    const ok = await act(() => (edit === 'new' ? api.post('/admin/admins', body) : api.patch(`/admin/admins/${(edit as AdminRow).id}`, body)), 'Yadda saxlanıldı');
    if (ok) { setEdit(null); reload(); }
  };
  return (
    <>
      <div className="hd"><h2>İstifadəçilər və icazələr</h2>{manage && <button className="btn" onClick={() => openEdit('new')}>+ İstifadəçi əlavə et</button>}</div>
      <p className="hint" style={{ marginBottom: 12 }}>Admin istifadəçiləri korporativ Microsoft 365 hesabı ilə daxil olur. Burada yalnız siyahıda olan e-poçtlar girə bilər.</p>
      {!list ? <Spinner /> : (
        <div className="scroll"><table className="stack"><thead><tr><th>Ad</th><th>E-poçt</th><th>Rol</th><th>İcazələr</th><th>Status</th><th /></tr></thead>
          <tbody>{list.map((x) => (
            <tr key={x.id}>
              <td data-l="Ad"><b>{x.name}</b></td>
              <td data-l="E-poçt">{x.email}</td>
              <td data-l="Rol">{x.role === 'SUPER_ADMIN' ? 'Super admin' : 'Account menecer'}</td>
              <td data-l="İcazələr"><div className="chips">{x.role === 'SUPER_ADMIN' ? <span className="tag sold">Bütün icazələr</span> : x.permissions.length ? x.permissions.map((p) => <span key={p} className="tag">{PERMISSIONS.find((q) => q.id === p)?.label}</span>) : <span className="hint">Yalnız baxış</span>}</div></td>
              <td data-l="Status">{x.active ? <span className="tag sold">Aktiv</span> : <span className="tag">Deaktiv</span>}{x.digestEmail && <><br /><span className="hint">Səhər xülasəsi e-poçtla</span></>}{x.escalations && <><br /><span className="hint">Gecikən təsdiqlər e-poçtla</span></>}</td>
              <td data-l="">{manage && <button className="btn sm ghost" onClick={() => openEdit(x)}>{x.id === me.id ? 'Profilim' : 'Düzəliş'}</button>}</td>
            </tr>
          ))}</tbody></table></div>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)}>
        {edit && <form onSubmit={save} style={{ maxHeight: '85vh', overflow: 'auto' }}>
          <h2 style={{ fontSize: 22 }}>{edit === 'new' ? 'Yeni istifadəçi' : edit.name}</h2>
          <label className="field">Ad Soyad<input name="name" required minLength={2} defaultValue={edit !== 'new' ? edit.name : ''} /></label>
          {edit === 'new' && <label className="field">Korporativ e-poçt (Microsoft 365)<input name="email" type="email" required placeholder="ad.soyad@groupmotors.az" /></label>}
          {edit !== 'new' && edit.id === me.id && <p className="hint">Öz hesabınızın rolunu və statusunu dəyişə bilməzsiniz. Bunu başqa super admin edə bilər.</p>}
          <label className="field">Rol<select value={role} disabled={edit !== 'new' && edit.id === me.id} onChange={(e) => setRole(e.target.value as AdminMe['role'])}>
            <option value="ACCOUNT_MANAGER">Account menecer (seçilmiş icazələr)</option>
            {me.role === 'SUPER_ADMIN' && <option value="SUPER_ADMIN">Super admin (bütün icazələr)</option>}
          </select></label>
          {role !== 'SUPER_ADMIN' && <fieldset style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '6px 12px' }}>
            <legend className="hint" style={{ padding: '0 4px' }}>İcazələr</legend>
            {PERMISSIONS.map((p) => (
              <label key={p.id} className="chk"><input type="checkbox" name="perm" value={p.id} defaultChecked={edit !== 'new' && edit.permissions.includes(p.id)} disabled={me.role !== 'SUPER_ADMIN' && !me.permissions.includes(p.id)} /><span>{p.label}<small>{p.hint}</small></span></label>
            ))}
          </fieldset>}
          <label className="chk"><input type="checkbox" name="digestEmail" defaultChecked={edit !== 'new' && edit.digestEmail} /><span>Səhər xülasəsi e-poçtla<small>Hər gün saat 09:00-da stok köhnəlməsi xülasəsi bu ünvana göndərilir</small></span></label>
          <label className="chk"><input type="checkbox" name="escalations" defaultChecked={edit !== 'new' && edit.escalations} /><span>Gecikən təsdiqlər (rəhbərlik)<small>Rezerv 8 saatdan çox təsdiqsiz qalanda e-poçt və Teams bildirişi alır</small></span></label>
          {edit !== 'new' && edit.id !== me.id && <label className="chk"><input type="checkbox" name="active" defaultChecked={edit.active} /><span>Aktiv<small>Deaktiv edilən istifadəçinin sessiyaları dərhal bağlanır</small></span></label>}
          <div className="acts"><button type="button" className="btn ghost" onClick={() => setEdit(null)}>Ləğv et</button><button className="btn">Saxla</button></div>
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
      <div className="hd"><h2>IP ağ siyahısı</h2></div>
      <p className="hint" style={{ marginBottom: 12 }}>Admin paneli yalnız bu siyahıdakı şəbəkələrdən açılır. Diler paneli bütün internetdən açıqdır. Sizin hazırkı IP: <b className="mono">{data?.yourIp}</b></p>
      {manage && <form className="filters" onSubmit={async (e) => { e.preventDefault(); const fm = e.currentTarget; const f = new FormData(fm); if (await act(() => api.post('/admin/network', { cidr: f.get('cidr'), label: f.get('label') }), 'Əlavə edildi')) { fm.reset(); reload(); } }}>
        <input className="sel mono" name="cidr" required placeholder="IP və ya şəbəkə, məs. 85.132.10.0/24" style={{ flex: '1 1 240px' }} />
        <input className="sel" name="label" required minLength={2} placeholder="Ad, məs. Baş ofis" style={{ flex: '1 1 180px' }} />
        <button className="btn">Əlavə et</button>
      </form>}
      {!data ? <Spinner /> : (
        <div className="scroll"><table className="stack"><thead><tr><th>Şəbəkə</th><th>Ad</th><th>Əlavə edilib</th><th /></tr></thead>
          <tbody>
            {data.bootstrap.map((c) => <tr key={c}><td className="mono" data-l="Şəbəkə">{c}</td><td data-l="Ad">Server konfiqurasiyası (daimi)</td><td data-l="Əlavə">—</td><td /></tr>)}
            {data.rules.map((r) => <tr key={r.id}><td className="mono" data-l="Şəbəkə">{r.cidr}</td><td data-l="Ad">{r.label}</td><td className="n" data-l="Əlavə">{d(r.createdAt)}</td><td data-l="">{manage && <button className="btn sm danger" onClick={() => act(() => api.del(`/admin/network/${r.id}`), 'Silindi').then(reload)}>Sil</button>}</td></tr>)}
          </tbody></table></div>
      )}
      <p className="hint" style={{ marginTop: 12 }}>Daimi şəbəkələr server faylında saxlanılır və paneldən silinmir. Bu, siyahı səhv dəyişdiriləndə girişin tam bağlanmasının qarşısını alır. Hazırkı şəbəkənizi silmək mümkün deyil.</p>
    </>
  );
}

// ---------------- Settings (super admin) ----------------
type SettingVal = { value?: string; set: boolean; source: 'panel' | 'env' | null };
interface SettingsView { values: Record<string, SettingVal>; redirectUri: string; smsProvider: 'console' | 'softline' }
type Field = { key: string; label: string; secret?: boolean; placeholder?: string; hint?: string };

function SettingsSection({ title, intro, fields, data, onSaved, children }: { title: string; intro: ReactNode; fields: Field[]; data: SettingsView; onSaved: (v: SettingsView) => void; children?: ReactNode }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fm = e.currentTarget; const f = new FormData(fm);
    const patch: Record<string, string> = {};
    for (const x of fields) { const v = String(f.get(x.key) ?? '').trim(); if (v && v !== (data.values[x.key]?.value ?? '')) patch[x.key] = v; }
    if (!Object.keys(patch).length) { toast('Dəyişiklik yoxdur'); return; }
    setBusy(true);
    try { onSaved(await api.patch<SettingsView>('/admin/settings', patch)); fm.querySelectorAll<HTMLInputElement>('input[data-secret]').forEach((i) => { i.value = ''; }); toast('Yadda saxlanıldı'); }
    catch (e2) { toast((e2 as Error).message); }
    finally { setBusy(false); }
  };
  const clear = async (x: Field) => {
    try { onSaved(await api.patch<SettingsView>('/admin/settings', { [x.key]: null })); toast('Silindi'); } catch (e2) { toast((e2 as Error).message); }
  };
  const ready = fields.every((x) => data.values[x.key]?.set);
  return (
    <section className="rule setting">
      <div className="hd" style={{ margin: 0 }}><h3 style={{ fontSize: 18 }}>{title}</h3>{ready ? <span className="tag sold">Qurulub</span> : <span className="tag warn">Qurulmayıb</span>}</div>
      <p className="hint">{intro}</p>
      <form onSubmit={save} className="setform">
        {fields.map((x) => {
          const v = data.values[x.key];
          return (
            <label key={x.key}>
              <span>{x.label}{v?.source === 'env' && <small className="hint"> · server faylından</small>}</span>
              <div className="row">
                <input className="sel mono" name={x.key} data-secret={x.secret ? '' : undefined} type={x.secret ? 'password' : 'text'} autoComplete="off" spellCheck={false}
                  defaultValue={x.secret ? '' : v?.value ?? ''} placeholder={x.secret ? (v?.set ? '•••••••• saxlanılıb (dəyişmək üçün yenisini yazın)' : 'Daxil edilməyib') : x.placeholder} />
                {v?.source === 'panel' && <button type="button" className="btn sm ghost" onClick={() => clear(x)}>Sil</button>}
              </div>
              {x.hint && <small className="hint">{x.hint}</small>}
            </label>
          );
        })}
        <div><button className="btn" disabled={busy}>Yadda saxla</button></div>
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
        try { const r = await run(); setRes({ ok: r.ok, text: r.ok ? (r.note ?? (r.to ? `Göndərildi: ${r.to}` : 'Uğurlu')) : r.error ?? 'Uğursuz' }); }
        catch (e) { setRes({ ok: false, text: (e as Error).message }); }
        finally { setBusy(false); }
      }}>{busy ? 'Yoxlanılır…' : label}</button>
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
      <div className="hd"><h2>Parametrlər</h2></div>
      <p className="hint" style={{ marginBottom: 16 }}>Xarici xidmətlərin qoşulması. Gizli açarlar şifrələnmiş saxlanılır, yazıldıqdan sonra heç vaxt göstərilmir. Hər dəyişiklik audit jurnalına düşür (dəyərlər yox, yalnız hansı sahənin dəyişdiyi).</p>
      <div className="settings">
        <SettingsSection title="SMS (Soft-line)" data={data} onSaved={setData}
          intro="Dilerlərə giriş kodu və bildirişlər bu hesabla göndərilir. Məlumatları Soft-line verir."
          fields={[
            { key: 'sms.username', label: 'İstifadəçi adı' },
            { key: 'sms.apiKey', label: 'Parol / API açarı', secret: true },
            { key: 'sms.sender', label: 'Göndərən adı', placeholder: 'məs. GroupMotors', hint: 'Soft-line-da təsdiqlənmiş ad, ən çox 11 simvol' },
          ]}>
          <div className="testrow">
            <input className="sel mono" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+994 50 123 45 67" style={{ maxWidth: 200 }} aria-label="Test nömrəsi" />
            <TestButton label="Test SMS göndər" run={() => phone ? api.post('/admin/settings/test-sms', { phone }) : Promise.resolve({ ok: false, error: 'Nömrəni yazın' })} />
          </div>
        </SettingsSection>

        <SettingsSection title="Microsoft 365 girişi" data={data} onSaved={setData}
          intro="Admin panelinə korporativ hesabla giriş. Azure portalında (Entra ID → App registrations) tətbiq yaradın və aşağıdakı ünvanı Redirect URI kimi əlavə edin."
          fields={[
            { key: 'entra.tenantId', label: 'Directory (tenant) ID', placeholder: '00000000-0000-0000-0000-000000000000' },
            { key: 'entra.clientId', label: 'Application (client) ID', placeholder: '00000000-0000-0000-0000-000000000000' },
            { key: 'entra.clientSecret', label: 'Client secret', secret: true, hint: 'Certificates & secrets → New client secret. Müddəti bitəndə burada yeniləyin.' },
          ]}>
          <div className="testrow">
            <span className="hint">Redirect URI (Web):</span>
            <code className="mono">{data.redirectUri}</code>
            <button type="button" className="btn sm ghost" onClick={() => navigator.clipboard?.writeText(data.redirectUri).then(() => toast('Kopyalandı'))}>Kopyala</button>
          </div>
          <TestButton label="Bağlantını yoxla" run={() => api.post('/admin/settings/test-entra')} />
        </SettingsSection>

        <SettingsSection title="E-poçt bildirişləri" data={data} onSaved={setData}
          intro="Rezerv, eskalasiya və gündəlik xülasə məktubları bu poçt qutusundan Microsoft Graph ilə göndərilir. Yuxarıdakı Microsoft 365 tətbiqinə Mail.Send (Application) icazəsi lazımdır."
          fields={[{ key: 'mail.sender', label: 'Göndərən poçt qutusu', placeholder: 'freestock@groupmotors.az' }]}>
          <TestButton label="Mənə test e-poçtu göndər" run={() => api.post('/admin/settings/test-mail')} />
        </SettingsSection>

        <SettingsSection title="Teams bildirişləri" data={data} onSaved={setData}
          intro='Kanalda Workflows → "Post to a channel when a webhook request is received" yaradın və verilən ünvanı bura yazın. İstəyə bağlıdır.'
          fields={[{ key: 'teams.webhookUrl', label: 'Webhook ünvanı', secret: true }]}>
          <TestButton label="Test bildirişi göndər" run={() => api.post('/admin/settings/test-teams')} />
        </SettingsSection>

        <section className="rule setting">
          <div className="hd" style={{ margin: 0 }}><h3 style={{ fontSize: 18 }}>Ofis IP ünvanları</h3></div>
          <p className="hint">Admin paneli yalnız icazəli şəbəkələrdən açılır. Ofislərin xarici IP ünvanlarını "IP ağ siyahısı" bölməsində əlavə edin.</p>
          <div><button type="button" className="btn sm ghost" onClick={goNetwork}>IP ağ siyahısına keç</button></div>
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
      <div className="hd"><h2>İnteqrasiya: 1C / ERP</h2></div>
      <p className="hint" style={{ marginBottom: 12 }}>1C və ya digər ERP stoku Excel olmadan birbaşa göndərə bilər. Hər sistem üçün ayrıca açar yaradın, mümkünsə yalnız həmin serverin IP-sinə bağlayın. Göndərilən məlumat Excel ilə eyni yoxlamadan keçir, tarixçədə "1C / API" kimi görünür və geri qaytarıla bilər.</p>
      <form className="rule" style={{ display: 'grid', gap: 10, marginBottom: 20 }} onSubmit={async (e) => {
        e.preventDefault();
        const fm = e.currentTarget; const f = new FormData(fm);
        try {
          const out = await api.post<{ key: string }>('/admin/integration/keys', { label: f.get('label'), cidrs: f.get('cidrs') || '', allowFull: f.get('allowFull') === 'on' });
          setNewKey(out.key); fm.reset(); reload();
        } catch (e2) { toast((e2 as Error).message); }
      }}>
        <h3 style={{ fontSize: 18 }}>Yeni açar</h3>
        <div className="filters" style={{ margin: 0 }}>
          <input className="sel" name="label" required minLength={2} maxLength={60} placeholder="Ad, məs. 1C mühasibat" style={{ flex: '1 1 200px' }} />
          <input className="sel mono" name="cidrs" placeholder="İcazəli IP-lər, məs. 10.0.5.20 (boş: hər yerdən)" style={{ flex: '2 1 280px' }} />
        </div>
        <label className="chk"><input type="checkbox" name="allowFull" /><span>Tam yükləməyə (FULL) icazə ver<small>FULL rejimdə göndərilməyən açıq maşınlar stokdan çıxarılır. Yalnız 1C bütün stoku göndərirsə aktiv edin.</small></span></label>
        <div><button className="btn">Açar yarat</button></div>
      </form>
      {!list ? <Spinner /> : !list.length ? <div className="empty">Hələ açar yoxdur</div> : (
        <div className="scroll"><table className="stack"><thead><tr><th>Ad</th><th>Açar</th><th>İcazəli IP</th><th>Rejim</th><th>Son istifadə</th><th>Status</th><th /></tr></thead>
          <tbody>{list.map((k) => (
            <tr key={k.id}>
              <td data-l="Ad"><b>{k.label}</b><br /><span className="hint">{d(k.createdAt)}</span></td>
              <td className="mono" data-l="Açar">{k.prefix}…</td>
              <td className="mono" data-l="IP">{k.cidrs.length ? k.cidrs.join(', ') : <span className="hint">hər yerdən</span>}</td>
              <td data-l="Rejim">{k.allowFull ? 'Gündəlik + tam' : 'Gündəlik'}</td>
              <td className="n" data-l="Son istifadə">{k.lastUsedAt ? dt(k.lastUsedAt) : '—'}</td>
              <td data-l="Status">{k.revokedAt ? <span className="tag">Ləğv edilib</span> : <span className="tag sold">Aktiv</span>}</td>
              <td data-l="">{!k.revokedAt && <button className="btn sm danger" onClick={() => setRevoke(k)}>Ləğv et</button>}</td>
            </tr>
          ))}</tbody></table></div>
      )}
      <div className="rule" style={{ marginTop: 20, display: 'grid', gap: 8 }}>
        <h3 style={{ fontSize: 18 }}>1C proqramçısı üçün</h3>
        <p><b>POST</b> <span className="mono">{base}/stock</span> · <b>GET</b> <span className="mono">{base}/ping</span> (açarı yoxlamaq üçün)</p>
        <p>Sahələr: <span className="mono">vin, brand, model, trim, year, color, mileageKm, arrivalDate</span> (YYYY-MM-DD) və ya <span className="mono">daysInStock</span>, <span className="mono">price, promo1Price, promo3Price</span>. Promo 2 avtomatik hesablanır. Bir sorğuda 5000 sətirə qədər. <span className="mono">mode</span>: DAILY (əlavə et və yenilə) və ya FULL.</p>
        <p>Cavab: <span className="mono">{'{ added, updated, removed, unchanged, errors: [{ row, message }] }'}</span>. Xətalı sətirlər yüklənmir, qalanları yüklənir.</p>
        <pre className="mono" style={{ background: 'var(--panel)', padding: 12, borderRadius: 8, overflow: 'auto', fontSize: 12, margin: 0 }}>{example}</pre>
      </div>
      <Modal open={!!newKey} onClose={() => setNewKey(null)}>
        {newKey && <form method="dialog">
          <h2 style={{ fontSize: 22 }}>Yeni API açarı</h2>
          <div style={{ font: '500 14px/1.4 ui-monospace,Menlo,monospace', background: 'var(--panel)', padding: 14, borderRadius: 10, wordBreak: 'break-all', userSelect: 'all' }}>{newKey}</div>
          <p className="hint">Açar yalnız indi göstərilir, sistemdə saxlanmır. Onu 1C serverinin konfiqurasiyasına təhlükəsiz şəkildə köçürün. İtirilsə, yenisini yaradıb köhnəni ləğv edin.</p>
          <div className="acts"><button type="button" className="btn ghost" onClick={() => navigator.clipboard?.writeText(newKey).then(() => toast('Kopyalandı'))}>Kopyala</button><button className="btn">Bağla</button></div>
        </form>}
      </Modal>
      <Modal open={!!revoke} onClose={() => setRevoke(null)}>
        {revoke && <form method="dialog" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api.del(`/admin/integration/keys/${revoke.id}`), 'Açar ləğv edildi')) { setRevoke(null); reload(); } }}>
          <h2 style={{ fontSize: 22 }}>"{revoke.label}" açarı ləğv edilsin?</h2>
          <p className="hint">Bu açarla gələn sorğular dərhal rədd ediləcək. Geri qaytarmaq mümkün deyil.</p>
          <div className="acts"><button type="button" className="btn ghost" onClick={() => setRevoke(null)}>İmtina</button><button className="btn danger">Ləğv et</button></div>
        </form>}
      </Modal>
    </>
  );
}

// ---------------- Audit ----------------
const ACTIONS: Record<string, string> = {
  'login.success': 'Uğurlu giriş', 'login.failed': 'Yanlış giriş cəhdi', 'login.lockout': 'Hesab müvəqqəti kilidləndi', 'login.locked': 'Kilidli hesaba giriş cəhdi', 'login.inactive': 'Bloklanmış hesaba giriş cəhdi',
  'login.otp_sent': 'SMS kodu göndərildi', 'login.otp_resent': 'SMS kodu yenidən göndərildi', 'login.otp_failed': 'Yanlış SMS kodu', 'login.otp_blocked': 'SMS kodu 3 dəfə yanlış', 'login.temp_password_expired': 'Birdəfəlik parolun vaxtı bitib',
  'password.initial_set': 'İlk parol təyin edildi', 'password.changed': 'Parol dəyişdirildi',
  'reservation.created': 'Rezerv edildi', 'reservation.cancelled': 'Rezerv ləğv edildi', 'reservation.expired': 'Rezervin vaxtı bitdi', 'reservation.rejected': 'Rezerv rədd edildi', 'sale.approved': 'Satış təsdiqləndi',
  'dealer.created': 'Diler yaradıldı', 'dealer.updated': 'Diler məlumatı dəyişdi', 'dealer.password_reset': 'Diler parolu sıfırlandı', 'dealer.blocked': 'Diler bloklandı', 'dealer.unblocked': 'Diler blokdan çıxarıldı',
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
      <div className="hd"><h2>Audit jurnalı</h2></div>
      {!list ? <Spinner /> : (
        <div className="scroll"><table className="stack"><thead><tr><th>Vaxt</th><th>Kim</th><th>Hadisə</th><th>Detallar</th><th>IP</th></tr></thead>
          <tbody>{list.map((a) => <tr key={a.id}><td className="n" data-l="Vaxt">{dt(a.at)}</td><td data-l="Kim">{a.actorLabel}</td><td data-l="Hadisə">{ACTIONS[a.action] ?? a.action}</td><td data-l="Detallar" className="hint" style={{ maxWidth: 360, overflowWrap: 'anywhere' }}>{a.details ? Object.entries(a.details).filter(([k]) => !k.endsWith('Id')).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(' → ') : String(v)}`).join(' · ') : ''}</td><td className="n mono" data-l="IP">{a.ip ?? ''}</td></tr>)}</tbody></table></div>
      )}
    </>
  );
}

// ---------------- Rules ----------------
function Rules() {
  const t: { id: TierId; unlock: { count: number; fromAge: number } | null }[] = [{ id: 90, unlock: null }, { id: 80, unlock: { count: 1, fromAge: 90 } }, { id: 70, unlock: { count: 2, fromAge: 80 } }, { id: 60, unlock: { count: 3, fromAge: 70 } }];
  return (
    <>
      <div className="hd"><h2>Free stock qaydaları</h2></div>
      <div className="rules">{t.map((x) => <div key={x.id} className="rule"><h3>{TIER_LABEL[x.id]}</h3><p>{unlockText(x.unlock)}{x.unlock ? '. Əvvəlki bölmə açıq olmalıdır.' : ''}</p></div>)}</div>
      <div className="ask"><ul>
        <li>Hesablama təqvim ayı üzrədir (məs. 1–31 dekabr) və növbəti ayın 1-də sıfırlanır. Ay ortasında qeydiyyatdan keçən diler üçün də dövr ayın sonunda bitir.</li>
        <li>90+ satışlar 80+ sayına, 80+ satışlar 70+ sayına daxildir. Satış account menecer təsdiqləyəndə sayılır, maşının bölməsi rezerv anındakı yaşa görə götürülür.</li>
        <li>Rezerv {48} saat qüvvədədir, sonra maşın avtomatik açılır. Bir diler eyni anda maksimum 2 rezerv edə bilər. Bitməyə 6 saat qalanda dilerə SMS gedir. Diler bir dəfə uzatma istəyə bilər, admin təsdiqləyərsə rezerv 24 saat uzanır.</li>
        <li>Promo 2-ni maya dəyərindən (Promo 3) aşağı salan qiymət dəyişikliyi ikinci admin təsdiqləyənə qədər tətbiq olunmur.</li>
        <li>Diler satış qiymətini, Promo 1 və Promo 2-ni görür, təklif verə bilmir. Promo 3 (maya + landed cost) yalnız icazəsi olan adminlərə görünür.</li>
        <li>Giriş: VÖEN + parol, hər girişdə SMS kodu. 5 yanlış cəhddən sonra hesab 15 dəqiqəlik kilidlənir. 30 dəqiqə hərəkətsizlikdən sonra sessiya bağlanır.</li>
      </ul></div>
      <p className="hint" style={{ marginTop: 12 }}>Hazırkı ay: {periodLabel(new Date().toISOString().slice(0, 7))}</p>
    </>
  );
}
