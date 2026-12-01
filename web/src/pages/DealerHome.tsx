import { FormEvent, ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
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
  const [onlyFav, setOnlyFav] = useState(false);
  const [cmp, setCmp] = useState<string[]>([]);
  const [cmpOpen, setCmpOpen] = useState(false);
  const [histOpen, setHistOpen] = useState(false);
  const [waitOpen, setWaitOpen] = useState(false);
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
  const extend = async (id: string) => {
    try { await api.post(`/dealer/reservations/${id}/extend`); toast('Uzatma sorğusu account menecerə göndərildi'); await load(); } catch (e) { toast((e as Error).message); }
  };
  const toggleFav = async (c: OpenCar) => {
    try {
      if (c.favorite) await api.del(`/dealer/favorites/${c.id}`); else await api.post(`/dealer/favorites/${c.id}`);
      if (!c.favorite) toast('Seçilmişlərə əlavə edildi. Qiyməti düşəndə SMS alacaqsınız.');
      await load();
    } catch (e) { toast((e as Error).message); }
  };
  const toggleCmp = (id: string) => setCmp((x) => (x.includes(id) ? x.filter((y) => y !== id) : x.length >= 3 ? (toast('Ən çox 3 maşın müqayisə etmək olar'), x) : [...x, id]));
  const openNews = async () => {
    const list = await api.get<Announcement[]>('/dealer/announcements');
    setNews(list);
    await Promise.all(list.filter((a) => !a.readAt).map((a) => api.post(`/dealer/announcements/${a.id}/read`).catch(() => {})));
    load();
  };

  const filtered = useMemo(() => {
    if (!cat) return [];
    const s = q.trim().toLowerCase();
    return cat.tiers.map((t) => ({ ...t, cars: t.cars.filter((c) => (!s || `${c.brand} ${c.model} ${c.trim}`.toLowerCase().includes(s)) && (!onlyFav || ('favorite' in c && c.favorite))) }));
  }, [cat, q, onlyFav]);
  const openCars = useMemo(() => (cat ? cat.tiers.flatMap((t) => t.cars.filter((c): c is OpenCar => !('locked' in c))) : []), [cat]);
  const cmpCars = cmp.map((id) => openCars.find((c) => c.id === id)).filter((c): c is OpenCar => !!c);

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
          {cat && <button className="btn sm ghost" onClick={() => setWaitOpen(true)}>Gözləmə siyahısı{cat.waitlist ? <span className="badge" style={{ background: 'var(--ink)' }}>{cat.waitlist}</span> : null}</button>}
          {cat && <button className="btn sm ghost" onClick={() => setHistOpen(true)}>Tarixçə</button>}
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
        <div className="progcard">
          <div>
            <span className="k">Növbəti addım</span>
            {cat.nextUnlock
              ? <b>{TIER_LABEL[cat.nextUnlock.tier]} bölməsinin açılmasına <em>{cat.nextUnlock.remaining} satış</em> qalıb</b>
              : <b>Bu ay bütün bölmələr açıqdır. Əla nəticə!</b>}
            {cat.nextUnlock && <span className="hint">{cat.nextUnlock.fromAge}+ gün stokda olan maşınlardan · {cat.nextUnlock.have}/{cat.nextUnlock.need} edilib</span>}
          </div>
          {cat.target && <div>
            <span className="k">Aylıq hədəf</span>
            <b>{cat.monthSales} / {cat.target} satış</b>
            <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={cat.target} aria-valuenow={Math.min(cat.monthSales, cat.target)}><b style={{ width: `${Math.min(100, (cat.monthSales / cat.target) * 100)}%` }} /></div>
            <span className="hint">{cat.monthSales >= cat.target ? 'Hədəf tamamlandı' : `${cat.target - cat.monthSales} satış qalıb`}</span>
          </div>}
        </div>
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
                <span>{r.model} · {left(r.expiresAt)} qalıb · təsdiq gözləyir{r.extended ? ' · 24 saat uzadılıb' : r.extensionRequested ? ' · uzatma istənib' : ''}</span>
                <span style={{ display: 'flex', gap: 6 }}>
                  {!r.extended && !r.extensionRequested && <button className="btn sm ghost" onClick={() => extend(r.id)} title="Account menecerdən rezervi bir dəfə 24 saat uzatmağı xahiş edin">24 saat uzatma istə</button>}
                  <button className="btn sm danger" onClick={() => cancel(r.id)}>Rezervi ləğv et</button>
                </span>
              </div>
            ))}
          </div>
        )}
        <div className="tools">
          <input className="sel" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Model və ya marka axtar" aria-label="Axtar" />
          <button className={`btn sm${onlyFav ? '' : ' ghost'}`} aria-pressed={onlyFav} onClick={() => setOnlyFav((x) => !x)}><Heart on={onlyFav} /> Seçilmişlər{cat.favorites ? ` (${cat.favorites})` : ''}</button>
        </div>
        {filtered.map((t) => (
          <section className="tier" key={t.id}>
            <div className="th">
              <h2>{!t.open && <span style={{ color: 'var(--iceInk)', display: 'flex' }}><SnowIcon /></span>}{TIER_LABEL[t.id]}</h2>
              <span>{t.cars.length} maşın{!t.open && ` · donmuş, açmaq üçün: ${unlockText(t.unlock).toLowerCase()}`}</span>
            </div>
            {t.cars.length ? (
              <div className="grid">{t.cars.map((c, i) => 'locked' in c ? <Frozen key={i} c={c} t={t} /> : <Card key={c.id} c={c} full={full} busy={busy === c.id} onReserve={() => setConfirm(c)} onFav={() => toggleFav(c)} cmp={cmp.includes(c.id)} onCmp={() => toggleCmp(c.id)} />)}</div>
            ) : <div className="empty">{onlyFav ? 'Bu bölmədə seçilmiş maşın yoxdur' : 'Bu bölmədə uyğun maşın yoxdur'}</div>}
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

      {cmp.length > 0 && <div className="cmpbar" role="region" aria-label="Müqayisə">
        <span>{cmp.length} maşın seçilib</span>
        <button className="btn sm ghost" onClick={() => setCmp([])}>Təmizlə</button>
        <button className="btn sm" disabled={cmp.length < 2} onClick={() => setCmpOpen(true)}>Müqayisə et</button>
      </div>}
      <Modal open={cmpOpen} onClose={() => setCmpOpen(false)} wide>
        {cmpOpen && <Compare cars={cmpCars} onClose={() => setCmpOpen(false)} />}
      </Modal>
      <Modal open={histOpen} onClose={() => setHistOpen(false)} wide>
        {histOpen && <History onClose={() => setHistOpen(false)} />}
      </Modal>
      <Modal open={waitOpen} onClose={() => { setWaitOpen(false); load(); }}>
        {waitOpen && <Waitlist onClose={() => { setWaitOpen(false); load(); }} />}
      </Modal>
      <ChangePassword open={pwOpen} onClose={() => setPwOpen(false)} voen={voen} />
    </>
  );
}

function Heart({ on }: { on: boolean }) {
  return <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d="M12 20s-7-4.4-9.2-8.6C1.2 8.3 3 5 6.3 5c2 0 3.2 1.1 3.9 2.2h3.6C14.5 6.1 15.7 5 17.7 5 21 5 22.8 8.3 21.2 11.4 19 15.6 12 20 12 20z" /></svg>;
}

function Card({ c, full, busy, onReserve, onFav, cmp, onCmp }: { c: OpenCar; full: boolean; busy: boolean; onReserve: () => void; onFav: () => void; cmp: boolean; onCmp: () => void }) {
  return (
    <article className="car">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
        <span className="meta">{c.brand} · {c.year}</span>
        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <span className="age">{c.age} gün</span>
          <button className={`fav${c.favorite ? ' on' : ''}`} onClick={onFav} aria-pressed={c.favorite} aria-label={c.favorite ? 'Seçilmişlərdən çıxar' : 'Seçilmişlərə əlavə et'} title={c.favorite ? 'Seçilmişlərdən çıxar' : 'Seçilmişlərə əlavə et: qiyməti düşəndə SMS alın'}><Heart on={c.favorite} /></button>
        </span>
      </div>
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
      <div className="cardx">
        <label className="chkx"><input type="checkbox" checked={cmp} onChange={onCmp} /> Müqayisə</label>
        <a className="linkb" href={`/offer/${c.id}`} target="_blank" rel="noopener">Müştəri təklifi (PDF)</a>
      </div>
    </article>
  );
}

function Compare({ cars, onClose }: { cars: OpenCar[]; onClose: () => void }) {
  const rows: [string, (c: OpenCar) => ReactNode][] = [
    ['Komplektasiya', (c) => c.trim || '—'], ['İl', (c) => c.year], ['Rəng', (c) => c.color], ['Yürüş', (c) => `${c.mileageKm} km`],
    ['Stokda', (c) => `${c.age} gün`], ['Satış qiyməti', (c) => money(c.price)], ['Promo 1', (c) => money(c.promo1Price)],
    ['Promo 2 · diler qiyməti', (c) => <b>{money(c.promo2Price)}</b>], ['Endirim', (c) => (c.previousPromo2Price ? `−${money(c.previousPromo2Price - c.promo2Price)}` : '—')],
    ['Status', (c) => (c.status === 'AVAILABLE' ? 'Açıq' : c.status === 'RESERVED_BY_ME' ? 'Sizin rezervinizdə' : 'Rezervdə')],
  ];
  const best = Math.min(...cars.map((c) => c.promo2Price));
  return (
    <div className="sheet">
      <h2 style={{ fontSize: 24 }}>Müqayisə</h2>
      <div className="scroll"><table className="cmp">
        <thead><tr><th />{cars.map((c) => <th key={c.id}><CarPhoto c={c} /><b>{c.brand} {c.model}</b><br /><span className="hint mono">VIN …{c.vinTail}</span></th>)}</tr></thead>
        <tbody>{rows.map(([l, f]) => <tr key={l}><td className="hint">{l}</td>{cars.map((c) => <td key={c.id} className={l.startsWith('Promo 2') && c.promo2Price === best ? 'best' : ''}>{f(c)}</td>)}</tr>)}</tbody>
      </table></div>
      <div className="acts"><button className="btn" onClick={onClose}>Bağla</button></div>
    </div>
  );
}

interface Hist {
  months: { period: string; sold: number; value: number; reservations: number }[];
  sales: { soldAt: string; car: string; year: number; vin: string; ageAtSale: number; dealerPrice: number }[];
  reservations: { createdAt: string; car: string; year: number; vin: string; status: string; note: string | null }[];
}
const RST: Record<string, [string, string]> = { ACTIVE: ['Aktiv', 'tag res'], APPROVED: ['Satıldı', 'tag sold'], REJECTED: ['Rədd edildi', 'tag'], EXPIRED: ['Vaxtı bitdi', 'tag'], CANCELLED: ['Ləğv etdiniz', 'tag'] };

function History({ onClose }: { onClose: () => void }) {
  const [h, setH] = useState<Hist | null>(null);
  const [tab, setTab] = useState<'sales' | 'res'>('sales');
  const toast = useToast();
  useEffect(() => { api.get<Hist>('/dealer/history').then(setH).catch((e) => toast((e as Error).message)); }, [toast]);
  return (
    <div className="sheet">
      <div className="hd" style={{ margin: 0 }}><h2 style={{ fontSize: 24 }}>Satış və rezerv tarixçəsi</h2><a className="btn sm" href="/api/dealer/history/export" download>Excel-ə çıxar</a></div>
      {!h ? <Spinner /> : <>
        <div className="kpis" style={{ margin: 0 }}>{h.months.slice(0, 4).map((m) => <div key={m.period} className="kpi"><b>{m.sold}</b><span>{periodLabel(m.period)} · {money(m.value)} · {m.reservations} rezerv</span></div>)}{!h.months.length && <p className="hint">Son 12 ayda aktivlik yoxdur.</p>}</div>
        <div className="seg" role="tablist" style={{ alignSelf: 'start' }}><button aria-pressed={tab === 'sales'} onClick={() => setTab('sales')}>Satışlar ({h.sales.length})</button><button aria-pressed={tab === 'res'} onClick={() => setTab('res')}>Rezervlər ({h.reservations.length})</button></div>
        {tab === 'sales' ? (!h.sales.length ? <div className="empty">Satış yoxdur</div> : (
          <div className="scroll"><table className="stack"><thead><tr><th>Tarix</th><th>Maşın</th><th className="n">Stokda</th><th className="n">Diler qiyməti</th></tr></thead>
            <tbody>{h.sales.map((x) => <tr key={x.vin}><td className="n" data-l="Tarix">{d(x.soldAt)}</td><td data-l="Maşın">{x.car} · {x.year}<br /><span className="hint mono">{x.vin}</span></td><td className="n" data-l="Stokda">{x.ageAtSale} gün</td><td className="n" data-l="Qiymət">{money(x.dealerPrice)}</td></tr>)}</tbody></table></div>
        )) : (!h.reservations.length ? <div className="empty">Rezerv yoxdur</div> : (
          <div className="scroll"><table className="stack"><thead><tr><th>Tarix</th><th>Maşın</th><th>Nəticə</th></tr></thead>
            <tbody>{h.reservations.map((x, i) => <tr key={i}><td className="n" data-l="Tarix">{d(x.createdAt)}</td><td data-l="Maşın">{x.car} · {x.year}<br /><span className="hint mono">{x.vin}</span></td><td data-l="Nəticə"><span className={RST[x.status][1]}>{RST[x.status][0]}</span></td></tr>)}</tbody></table></div>
        ))}
      </>}
      <div className="acts"><button className="btn" onClick={onClose}>Bağla</button></div>
    </div>
  );
}

interface WaitData { items: { id: string; brand: string; model: string; trim: string; createdAt: string; found: number }[]; models: { brand: string; model: string; trim: string }[] }

function Waitlist({ onClose }: { onClose: () => void }) {
  const [w, setW] = useState<WaitData | null>(null);
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [trim, setTrim] = useState('');
  const toast = useToast();
  const load = useCallback(() => api.get<WaitData>('/dealer/waitlist').then(setW).catch((e) => toast((e as Error).message)), [toast]);
  useEffect(() => { load(); }, [load]);
  const brands = [...new Set(w?.models.map((m) => m.brand))];
  const models = [...new Set(w?.models.filter((m) => m.brand === brand).map((m) => m.model))];
  const trims = [...new Set(w?.models.filter((m) => m.brand === brand && m.model === model && m.trim).map((m) => m.trim))];
  const add = async (e: FormEvent) => {
    e.preventDefault();
    try { await api.post('/dealer/waitlist', { brand, model, trim }); toast('Əlavə edildi. Model free stock-da görünəndə SMS alacaqsınız.'); setModel(''); setTrim(''); load(); } catch (e2) { toast((e2 as Error).message); }
  };
  return (
    <form onSubmit={add}>
      <h2 style={{ fontSize: 22 }}>Gözləmə siyahısı</h2>
      <p className="hint" style={{ margin: 0 }}>İstədiyiniz model sizin üçün açıq bölmədə free stock-a düşəndə SMS və elan alacaqsınız. Hər maşın barədə bir dəfə xəbər verilir.</p>
      <div className="filters" style={{ margin: 0 }}>
        <select className="sel" value={brand} onChange={(e) => { setBrand(e.target.value); setModel(''); setTrim(''); }} required aria-label="Marka"><option value="">Marka</option>{brands.map((b) => <option key={b}>{b}</option>)}</select>
        <select className="sel" value={model} onChange={(e) => { setModel(e.target.value); setTrim(''); }} required disabled={!brand} aria-label="Model"><option value="">Model</option>{models.map((m) => <option key={m}>{m}</option>)}</select>
        <select className="sel" value={trim} onChange={(e) => setTrim(e.target.value)} disabled={!model} aria-label="Komplektasiya"><option value="">İstənilən komplektasiya</option>{trims.map((t) => <option key={t}>{t}</option>)}</select>
        <button className="btn" disabled={!model}>Əlavə et</button>
      </div>
      {!w ? <Spinner /> : !w.items.length ? <div className="empty">Siyahı boşdur</div> : (
        <div style={{ display: 'grid', gap: 6 }}>{w.items.map((x) => (
          <div key={x.id} className="wrow">
            <span><b>{x.brand} {x.model}</b> {x.trim || <span className="hint">istənilən komplektasiya</span>}<br /><span className="hint">{d(x.createdAt)} əlavə edilib{x.found ? ` · ${x.found} maşın tapılıb` : ''}</span></span>
            <button type="button" className="btn sm ghost" onClick={() => api.del(`/dealer/waitlist/${x.id}`).then(load).catch((e) => toast((e as Error).message))}>Sil</button>
          </div>
        ))}</div>
      )}
      <div className="acts"><button type="button" className="btn" onClick={onClose}>Bağla</button></div>
    </form>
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
