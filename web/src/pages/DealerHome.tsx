import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Brand, CarPhoto, LockIcon, Modal, SnowIcon, Spinner, useTick, useToast } from '../components/ui';
import { api, ApiError, d, left, money, periodLabel } from '../lib/api';
import { Catalog, LockedCar, OpenCar, TIER_LABEL, TierBlock, unlockText } from '../lib/types';
import { PasswordRules } from './DealerAuth';

interface Announcement {
  id: string; title: string; body: string; createdAt: string; readAt: string | null;
  cars: { brand: string; model: string; trim: string; year: number; age: number; open: boolean; sold: boolean; price: number | null; promo1Price: number | null; promo2Price: number | null; previousPromo2Price: number | null }[];
}

export default function DealerHome({ voen }: { voen: string }) {
  const nav = useNavigate();
  const toast = useToast();
  const [cat, setCat] = useState<Catalog | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<OpenCar | null>(null);
  const [news, setNews] = useState<Announcement[] | null>(null);
  const [pwOpen, setPwOpen] = useState(false);
  useTick(30_000);

  const load = useCallback(async () => {
    try { setCat(await api.get<Catalog>('/dealer/catalog')); }
    catch (e) { if ((e as ApiError).status === 401) nav('/login', { replace: true }); else toast((e as Error).message); }
  }, [nav, toast]);
  useEffect(() => { load(); const i = setInterval(load, 60_000); return () => clearInterval(i); }, [load]);

  const logout = async () => { await api.post('/auth/logout').catch(() => {}); nav('/login', { replace: true }); };

  const reserve = async (c: OpenCar) => {
    setBusy(c.id);
    try { await api.post('/dealer/reservations', { carId: c.id }); toast(`${c.model}${c.trim ? ' ' + c.trim : ''} ${cat?.reservations.hours} saatlıq rezerv edildi. Account menecer təsdiqini gözləyir.`); setConfirm(null); await load(); }
    catch (e) { toast((e as Error).message); await load(); }
    finally { setBusy(null); }
  };
  const cancel = async (id: string) => {
    try { await api.del(`/dealer/reservations/${id}`); toast('Rezerv ləğv edildi'); await load(); } catch (e) { toast((e as Error).message); }
  };
  const openNews = async () => {
    const list = await api.get<Announcement[]>('/dealer/announcements');
    setNews(list);
    await Promise.all(list.filter((a) => !a.readAt).map((a) => api.post(`/dealer/announcements/${a.id}/read`).catch(() => {})));
    load();
  };

  const filtered = useMemo(() => {
    if (!cat) return [];
    const s = q.trim().toLowerCase();
    return cat.tiers.map((t) => ({ ...t, cars: s ? t.cars.filter((c) => `${c.brand} ${c.model} ${c.trim}`.toLowerCase().includes(s)) : t.cars }));
  }, [cat, q]);

  if (!cat) return <><Top /><Spinner /></>;
  const p = cat.progress;
  const full = cat.reservations.active >= cat.reservations.max;
  const next = cat.tiers.find((t) => !t.open);
  const countFor = (t: TierBlock) => (t.unlock ? (t.unlock.fromAge === 90 ? p.counts.from90 : t.unlock.fromAge === 80 ? p.counts.from80 : p.counts.from70) : 0);

  function Top() {
    return (
      <header className="top pad"><div className="wrap">
        <Brand sub="Free Stock · diler portalı" />
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {cat && <button className="btn sm ghost" onClick={openNews} aria-label="Elanlar">Elanlar{cat.unreadAnnouncements ? <span className="badge">{cat.unreadAnnouncements}</span> : null}</button>}
          <button className="btn sm ghost" onClick={() => setPwOpen(true)}>Parolu dəyiş</button>
          <button className="btn sm ghost" onClick={logout}>Çıxış</button>
        </div>
      </div></header>
    );
  }

  return (
    <>
      <Top />
      <div className="hero pad"><div className="wrap">
        <h1>Salam, {cat.dealer.name}</h1>
        <p>{periodLabel(cat.period)} · bu ay {cat.monthSales} satış · aktiv rezerv {cat.reservations.active}/{cat.reservations.max} · {next ? `növbəti kilid: ${TIER_LABEL[next.id]}` : 'bütün bölmələr açıqdır'}</p>
        <div className="ladder">
          {cat.tiers.map((t) => {
            const have = countFor(t);
            return (
              <div key={t.id} className={`step${t.open ? '' : ' locked'}`}>
                <div className="rng">{TIER_LABEL[t.id]}<span className={`st ${t.open ? 'open' : 'lock'}`}>{t.open ? 'Açıq' : 'Kilidli'}</span></div>
                <div className="req">{unlockText(t.unlock)}</div>
                {t.unlock && <>
                  <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={t.unlock.count} aria-valuenow={Math.min(have, t.unlock.count)}><b style={{ width: `${Math.min(100, (have / t.unlock.count) * 100)}%` }} /></div>
                  <div className="cnt"><span>{Math.min(have, t.unlock.count)} / {t.unlock.count} satış</span><span>{t.open ? 'Tamamlandı' : ''}</span></div>
                </>}
              </div>
            );
          })}
        </div>
        <p className="note">Bölmələr təqvim ayı üzrə hesablanır və növbəti ayın 1-də sıfırlanır. Satış account menecer təsdiqlədikdən sonra sayılır. Rezerv {cat.reservations.hours} saat qüvvədədir, eyni anda maksimum {cat.reservations.max} rezerv.</p>
      </div></div>

      <main className="pad"><div className="wrap">
        {cat.reservations.items.length > 0 && (
          <div className="banner" style={{ marginBottom: 16 }}>
            <b>Aktiv rezervləriniz:</b>
            {cat.reservations.items.map((r) => (
              <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 6 }}>
                <span>{r.model} · {left(r.expiresAt)} qalıb · təsdiq gözləyir</span>
                <button className="btn sm danger" onClick={() => cancel(r.id)}>Rezervi ləğv et</button>
              </div>
            ))}
          </div>
        )}
        <div className="tools"><input className="sel" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Model və ya marka axtar" aria-label="Axtar" /></div>
        {filtered.map((t) => (
          <section className="tier" key={t.id}>
            <div className="th">
              <h2>{!t.open && <span style={{ color: 'var(--iceInk)', display: 'flex' }}><SnowIcon /></span>}{TIER_LABEL[t.id]}</h2>
              <span>{t.cars.length} maşın{!t.open && ` · donmuş, açmaq üçün: ${unlockText(t.unlock).toLowerCase()}`}</span>
            </div>
            {t.cars.length ? (
              <div className="grid">{t.cars.map((c, i) => 'locked' in c ? <Frozen key={i} c={c} t={t} /> : <Card key={c.id} c={c} full={full} busy={busy === c.id} onReserve={() => setConfirm(c)} />)}</div>
            ) : <div className="empty">Bu bölmədə uyğun maşın yoxdur</div>}
          </section>
        ))}
      </div></main>

      <Modal open={!!confirm} onClose={() => setConfirm(null)}>
        {confirm && <form method="dialog" onSubmit={(e) => { e.preventDefault(); reserve(confirm); }}>
          <h2 style={{ fontSize: 22 }}>Rezervi təsdiqləyin</h2>
          <p style={{ margin: 0 }}><b>{confirm.brand} {confirm.model}</b>{confirm.trim && <> · {confirm.trim}</>} · {confirm.year} · {confirm.color} · {confirm.age} gün stokda</p>
          <PriceTable c={confirm} />
          <p className="hint">Rezerv {cat.reservations.hours} saat qüvvədədir. Bu müddətdə account menecer satışı təsdiqləməsə, maşın avtomatik olaraq yenidən açılır.</p>
          <div className="acts"><button type="button" className="btn ghost" onClick={() => setConfirm(null)}>Ləğv et</button><button className="btn" disabled={!!busy}>Rezerv et</button></div>
        </form>}
      </Modal>

      <Modal open={!!news} onClose={() => setNews(null)}>
        <form method="dialog" style={{ maxHeight: '80vh', overflow: 'auto' }}>
          <h2 style={{ fontSize: 22 }}>Elanlar</h2>
          {news?.length ? news.map((a) => (
            <article key={a.id} className="rule" style={{ padding: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><h3 style={{ fontSize: 17 }}>{a.title}</h3>{!a.readAt && <span className="tag res">Yeni</span>}</div>
              <p className="hint">{d(a.createdAt)}</p>
              <p style={{ margin: '6px 0', whiteSpace: 'pre-wrap' }}>{a.body}</p>
              {a.cars.map((c, i) => (
                <div key={i} style={{ fontSize: 14, display: 'flex', justifyContent: 'space-between', gap: 8, borderTop: '1px solid var(--line)', paddingTop: 6 }}>
                  <span>{c.brand} {c.model}{c.trim ? ` ${c.trim}` : ''} · {c.year}</span>
                  <span>{c.sold ? 'Satılıb' : c.promo2Price ? <>{c.previousPromo2Price && <s className="hint" style={{ display: 'inline' }}>{money(c.previousPromo2Price)}</s>} <b>{money(c.promo2Price)}</b></> : 'Bölmə kilidlidir'}</span>
                </div>
              ))}
            </article>
          )) : <p className="hint">Hələ elan yoxdur.</p>}
          <div className="acts"><button className="btn">Bağla</button></div>
        </form>
      </Modal>

      <ChangePassword open={pwOpen} onClose={() => setPwOpen(false)} voen={voen} />
    </>
  );
}

function Card({ c, full, busy, onReserve }: { c: OpenCar; full: boolean; busy: boolean; onReserve: () => void }) {
  return (
    <article className="car">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><span className="meta">{c.brand} · {c.year}</span><span className="age">{c.age} gün</span></div>
      <CarPhoto c={c} />
      <h3>{c.model}</h3>
      {c.trim && <div className="trim">{c.trim}</div>}
      <div className="meta">{c.color} · {c.mileageKm} km · VIN …{c.vinTail}</div>
      <div className="slot">
        {c.status === 'RESERVED_BY_ME' && c.reservationExpiresAt && <span className="tag res">Rezervinizdə · {left(c.reservationExpiresAt)} qalıb</span>}
        {c.status === 'RESERVED' && <span className="tag">Başqa diler tərəfindən rezerv olunub</span>}
        {c.status === 'AVAILABLE' && c.previousPromo2Price && <span className="tag res">Endirim</span>}
      </div>
      <PriceTable c={c} compact />
      <div className="row">
        <span className="price" title="Promo 2: diler qiyməti">{c.previousPromo2Price && <s className="hint" style={{ fontSize: 14, display: 'block' }}>{money(c.previousPromo2Price)}</s>}{money(c.promo2Price)}</span>
        {c.status === 'AVAILABLE'
          ? full ? <span className="tag" title="Eyni anda maksimum rezerv sayına çatmısınız">Rezerv limiti dolub</span> : <button className="btn sm" onClick={onReserve} disabled={busy}>Rezerv et</button>
          : <button className="btn sm ghost" disabled>Rezervdə</button>}
      </div>
    </article>
  );
}

function PriceTable({ c, compact }: { c: OpenCar; compact?: boolean }) {
  const rows: [string, number, boolean?][] = [['Satış qiyməti', c.price], ['Promo 1', c.promo1Price], ['Promo 2 · diler qiyməti', c.promo2Price, true]];
  return (
    <dl className={`prices${compact ? ' compact' : ''}`}>
      {(compact ? rows.slice(0, 2) : rows).map(([l, v, strong]) => <div key={l}><dt>{l}</dt><dd className={strong ? 'strong' : ''}>{money(v)}</dd></div>)}
    </dl>
  );
}

function Frozen({ c, t }: { c: LockedCar; t: TierBlock }) {
  return (
    <article className="car frozen" aria-label={`Kilidli: ${c.brand} ${c.model}`}>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}><span className="meta">{c.brand} · {c.year}</span><span className="age">{c.age} gün</span></div>
      <CarPhoto c={c} />
      <h3>{c.model}</h3>
      {c.trim && <div className="trim">{c.trim}</div>}
      <div className="meta">{c.color}</div>
      <div className="slot" />
      <div className="row"><span className="price">••• ₼</span></div>
      <div className="lockov"><LockIcon /><span>Kilidli</span><span style={{ fontWeight: 400, fontSize: 13 }}>{unlockText(t.unlock)}</span></div>
    </article>
  );
}

function ChangePassword({ open, onClose, voen }: { open: boolean; onClose: () => void; voen: string }) {
  const toast = useToast();
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get('pw') !== f.get('pw2')) { setErr('Parollar eyni deyil'); return; }
    try { await api.post('/auth/password', { currentPassword: f.get('cur'), newPassword: f.get('pw') }); toast('Parolunuz dəyişdirildi. Digər cihazlardakı sessiyalar bağlandı.'); setPw(''); setErr(''); onClose(); }
    catch (e2) { setErr((e2 as Error).message); }
  };
  return (
    <Modal open={open} onClose={onClose}>
      <form onSubmit={submit}>
        <h2 style={{ fontSize: 22 }}>Parolu dəyiş</h2>
        {err && <div className="err" role="alert">{err}</div>}
        <label>Cari parol<input name="cur" type="password" required autoComplete="current-password" /></label>
        <label>Yeni parol<input name="pw" type="password" required autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
        <PasswordRules value={pw} voen={voen} />
        <label>Yeni parolu təkrarlayın<input name="pw2" type="password" required autoComplete="new-password" /></label>
        <div className="acts"><button type="button" className="btn ghost" onClick={onClose}>Ləğv et</button><button className="btn">Saxla</button></div>
      </form>
    </Modal>
  );
}
