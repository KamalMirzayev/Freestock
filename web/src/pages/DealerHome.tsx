import { FormEvent, ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Brand, CarPhoto, LockIcon, Modal, Paged, SnowIcon, Spinner, ThemeSwitch, useTick, useToast } from '../components/ui';
import { api, ApiError, d, dt, left, money, periodLabel, placeLabel } from '../lib/api';
import { Catalog, Filters, LockedCar, OpenCar, SavedSearch, TierBlock, tierLabel, unlockText } from '../lib/types';
import { LangSwitch, t, useLang } from '../lib/i18n';
import { activeCount, applyFilters } from '../lib/filters';
import { PasswordRules } from './DealerAuth';

interface Announcement {
  id: string; title: string; body: string; createdAt: string; readAt: string | null;
  cars: { brand: string; model: string; trim: string; year: number; age: number; open: boolean; sold: boolean; price: number | null; promo1Price: number | null; promo2Price: number | null; previousPromo2Price: number | null }[];
}

export default function DealerHome({ voen }: { voen: string }) {
  const nav = useNavigate();
  const toast = useToast();
  useLang();
  const [cat, setCat] = useState<Catalog | null>(null);
  const [f, setF] = useState<Filters>({});
  const [more, setMore] = useState(false);
  const [saveName, setSaveName] = useState<string | null>(null);
  const set = (patch: Partial<Filters>) => setF((x) => { const n = { ...x, ...patch }; for (const k of Object.keys(n) as (keyof Filters)[]) if (n[k] === '' || n[k] === undefined || n[k] === false) delete n[k]; return n; });
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<OpenCar | null>(null);
  const [news, setNews] = useState<Announcement[] | null>(null);
  const [pwOpen, setPwOpen] = useState(false);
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
    try { await api.post('/dealer/reservations', { carId: c.id }); toast(t('{car} {h} saatlıq rezerv edildi. Account menecer təsdiqini gözləyir.', { car: `${c.model}${c.trim ? ' ' + c.trim : ''}`, h: cat?.reservations.hours ?? '' })); setConfirm(null); await load(); }
    catch (e) { toast((e as Error).message); await load(); }
    finally { setBusy(null); }
  };
  const cancel = async (id: string) => {
    try { await api.del(`/dealer/reservations/${id}`); toast(t('Rezerv ləğv edildi')); await load(); } catch (e) { toast((e as Error).message); }
  };
  const extend = async (id: string) => {
    try { await api.post(`/dealer/reservations/${id}/extend`); toast(t('Uzatma sorğusu account menecerə göndərildi')); await load(); } catch (e) { toast((e as Error).message); }
  };
  const toggleFav = async (c: OpenCar) => {
    try {
      if (c.favorite) await api.del(`/dealer/favorites/${c.id}`); else await api.post(`/dealer/favorites/${c.id}`);
      if (!c.favorite) toast(t('Seçilmişlərə əlavə edildi. Qiyməti düşəndə SMS alacaqsınız.'));
      await load();
    } catch (e) { toast((e as Error).message); }
  };
  const joinQueue = async (c: OpenCar) => {
    try {
      if (c.queue?.position) { await api.del(`/dealer/queue/${c.id}`); toast(t('Növbədən çıxdınız')); }
      else { const r = await api.post<{ position: number }>(`/dealer/queue/${c.id}`); toast(t('Növbədəsiniz: {n}-ci. Rezerv bitəndə maşın avtomatik sizə keçəcək və SMS alacaqsınız.', { n: r.position })); }
      await load();
    } catch (e) { toast((e as Error).message); }
  };
  const toggleCmp = (id: string) => setCmp((x) => (x.includes(id) ? x.filter((y) => y !== id) : x.length >= 3 ? (toast(t('Ən çox 3 maşın müqayisə etmək olar')), x) : [...x, id]));
  const openNews = async () => {
    const list = await api.get<Announcement[]>('/dealer/announcements');
    setNews(list);
    await Promise.all(list.filter((a) => !a.readAt).map((a) => api.post(`/dealer/announcements/${a.id}/read`).catch(() => {})));
    load();
  };

  const filtered = useMemo(() => (cat ? cat.tiers.map((t) => ({ ...t, cars: applyFilters(t.cars, f) })) : []), [cat, f]);
  const all = useMemo(() => (cat ? cat.tiers.flatMap((t) => t.cars) : []), [cat]);
  const opts = (k: 'brand' | 'model' | 'color', within = all) => [...new Set(within.map((c) => c[k]).filter(Boolean))].sort();
  const saveSearches = async (list: SavedSearch[]) => {
    try { await api.post('/dealer/saved-searches', { list }); await load(); } catch (e) { toast((e as Error).message); }
  };
  const openCars = useMemo(() => (cat ? cat.tiers.flatMap((t) => t.cars.filter((c): c is OpenCar => !('locked' in c))) : []), [cat]);
  const cmpCars = cmp.map((id) => openCars.find((c) => c.id === id)).filter((c): c is OpenCar => !!c);

  if (!cat) return <><Top /><Spinner /></>;
  const p = cat.progress;
  const full = cat.reservations.active >= cat.reservations.max;
  const openList = cat.tiers.flatMap((t) => t.cars).filter((c): c is OpenCar => !('locked' in c));
  const newCount = openList.filter((c) => c.isNew).length;
  const dropCount = openList.filter((c) => c.priceDroppedSinceVisit).length;
  const next = cat.tiers.find((t) => !t.open);
  const countFor = (t: TierBlock) => (t.unlock ? (t.unlock.fromAge === 90 ? p.counts.from90 : t.unlock.fromAge === 70 ? p.counts.from70 : p.counts.from50) : 0);

  function Top() {
    return (
      <header className="top pad"><div className="wrap">
        <Brand sub={t('Free Stock · diler portalı')} />
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {cat && <button className="btn sm ghost" onClick={openNews} aria-label={t('Elanlar')}>{t('Elanlar')}{cat.unreadAnnouncements ? <span className="badge">{cat.unreadAnnouncements}</span> : null}</button>}
          {cat && <button className="btn sm ghost" onClick={() => setWaitOpen(true)}>{t('Gözləmə siyahısı')}{cat.waitlist ? <span className="badge" style={{ background: 'var(--ink)' }}>{cat.waitlist}</span> : null}</button>}
          {cat && <button className="btn sm ghost" onClick={() => setHistOpen(true)}>{t('Sifarişlərim')}</button>}
          <button className="btn sm ghost" onClick={() => setPwOpen(true)}>{t('Parolu dəyiş')}</button>
          <button className="btn sm ghost" onClick={logout}>{t('Çıxış')}</button>
          <LangSwitch />
          <ThemeSwitch dayLabel={t('Gündüz rejimi')} nightLabel={t('Gecə rejimi')} />
        </div>
      </div></header>
    );
  }

  return (
    <>
      <Top />
      <div className="hero pad"><div className="wrap">
        <h1>{t('Salam, {name}', { name: cat.dealer.name })}</h1>
        <p>{t('{p} · bu ay {n} satış · aktiv rezerv {a}/{m}', { p: periodLabel(cat.period), n: cat.monthSales, a: cat.reservations.active, m: cat.reservations.max })} · {next ? t('növbəti kilid: {x}', { x: tierLabel(next.id) }) : t('bütün bölmələr açıqdır')}</p>
        <div className="progcard">
          <div>
            <span className="k">{t('Növbəti addım')}</span>
            {cat.nextUnlock
              ? <b>{t('{tier} bölməsinin açılmasına qalıb:', { tier: tierLabel(cat.nextUnlock.tier) })} <em>{t('{n} satış', { n: cat.nextUnlock.remaining })}</em></b>
              : <b>{t('Bu ay bütün bölmələr açıqdır. Əla nəticə!')}</b>}
            {cat.nextUnlock && <span className="hint">{t('{a}+ gün stokda olan maşınlardan · {h}/{n} edilib', { a: cat.nextUnlock.fromAge, h: cat.nextUnlock.have, n: cat.nextUnlock.need })}</span>}
          </div>
          {cat.target && <div>
            <span className="k">{t('Aylıq hədəf')}</span>
            <b>{t('{a} / {b} satış', { a: cat.monthSales, b: cat.target })}</b>
            <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={cat.target} aria-valuenow={Math.min(cat.monthSales, cat.target)}><b style={{ width: `${Math.min(100, (cat.monthSales / cat.target) * 100)}%` }} /></div>
            <span className="hint">{cat.monthSales >= cat.target ? t('Hədəf tamamlandı') : t('{n} satış qalıb', { n: cat.target - cat.monthSales })}</span>
          </div>}
        </div>
        <div className="ladder">
          {cat.tiers.map((tb) => {
            const have = countFor(tb);
            return (
              <div key={tb.id} className={`step${tb.open ? '' : ' locked'}`}>
                <div className="rng">{tierLabel(tb.id)}<span className={`st ${tb.open ? 'open' : 'lock'}`}>{tb.open ? t('Açıq') : t('Kilidli')}</span></div>
                <div className="req">{unlockText(tb.unlock)}</div>
                {tb.unlock && <>
                  <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={tb.unlock.count} aria-valuenow={Math.min(have, tb.unlock.count)}><b style={{ width: `${Math.min(100, (have / tb.unlock.count) * 100)}%` }} /></div>
                  <div className="cnt"><span>{t('{a} / {b} satış', { a: Math.min(have, tb.unlock.count), b: tb.unlock.count })}</span><span>{tb.open ? t('Tamamlandı') : ''}</span></div>
                </>}
              </div>
            );
          })}
        </div>
        <p className="note">{t('Bölmələr təqvim ayı üzrə hesablanır və növbəti ayın 1-də sıfırlanır. Satış account menecer təsdiqlədikdən sonra sayılır. Rezerv {h} saat qüvvədədir, eyni anda maksimum {m} rezerv.', { h: cat.reservations.hours, m: cat.reservations.max })}</p>
      </div></div>

      <main className="pad"><div className="wrap">
        {cat.reservations.items.length > 0 && (
          <div className="banner" style={{ marginBottom: 16 }}>
            <b>{t('Aktiv rezervləriniz:')}</b>
            {cat.reservations.items.map((r) => (
              <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 6 }}>
                <span>{t('{m} · {left} qalıb · təsdiq gözləyir', { m: r.model, left: left(r.expiresAt) })}{r.extended ? t(' · 24 saat uzadılıb') : r.extensionRequested ? t(' · uzatma istənib') : ''}</span>
                <span style={{ display: 'flex', gap: 6 }}>
                  {!r.extended && !r.extensionRequested && <button className="btn sm ghost" onClick={() => extend(r.id)} title={t('Account menecerdən rezervi bir dəfə 24 saat uzatmağı xahiş edin')}>{t('24 saat uzatma istə')}</button>}
                  <button className="btn sm danger" onClick={() => cancel(r.id)}>{t('Rezervi ləğv et')}</button>
                </span>
              </div>
            ))}
          </div>
        )}
        {cat.limits.restricted && <div className="banner" style={{ marginBottom: 16, borderColor: 'var(--acc)' }}>
          <b>{t('Rezerv limitiniz müvəqqəti azaldılıb: eyni anda {m} rezerv, {h} saat.', { m: cat.limits.max, h: cat.limits.hours })}</b> {t('Son {d} gündə {n} rezerviniz satışsız bitib. Rezervdən satışa çevrilmə yaxşılaşanda limit avtomatik bərpa olunur. Sualınız varsa account menecerinizə müraciət edin.', { d: cat.limits.windowDays, n: cat.limits.failed })}
        </div>}
        {cat.lastVisit && (newCount > 0 || dropCount > 0) && <div className="newsbar">
          <span>{t('Son girişinizdən ({d}) bəri:', { d: dt(cat.lastVisit) })} {newCount > 0 && <b>{t('{n} yeni maşın', { n: newCount })}</b>}{newCount > 0 && dropCount > 0 && ', '}{dropCount > 0 && <b>{t('{n} qiyməti düşən', { n: dropCount })}</b>}</span>
          <button className="btn sm ghost" onClick={() => set({ onlyNew: !f.onlyNew })} aria-pressed={!!f.onlyNew}>{f.onlyNew ? t('Hamısını göstər') : t('Yalnız bunları göstər')}</button>
        </div>}
        <div className="filterbox">
          <div className="tools">
            <input className="sel" value={f.q ?? ''} onChange={(e) => set({ q: e.target.value })} placeholder={t('Model və ya marka axtar')} aria-label={t('Axtar')} />
            <select className="sel" value={f.brand ?? ''} onChange={(e) => set({ brand: e.target.value, model: undefined })} aria-label={t('Marka')}><option value="">{t('Bütün markalar')}</option>{opts('brand').map((b) => <option key={b}>{b}</option>)}</select>
            <select className="sel" value={f.model ?? ''} onChange={(e) => set({ model: e.target.value })} aria-label={t('Model')}><option value="">{t('Bütün modellər')}</option>{opts('model', f.brand ? all.filter((c) => c.brand === f.brand) : all).map((m) => <option key={m}>{m}</option>)}</select>
            <select className="sel" value={f.sort ?? 'age'} onChange={(e) => set({ sort: e.target.value === 'age' ? undefined : (e.target.value as Filters['sort']) })} aria-label={t('Sıralama')}>
              <option value="age">{t('Ən köhnə stok əvvəl')}</option><option value="price_asc">{t('Qiymət: ucuzdan bahaya')}</option><option value="price_desc">{t('Qiymət: bahadan ucuza')}</option><option value="discount">{t('Ən böyük endirim')}</option><option value="newest">{t('Ən yenilər əvvəl')}</option>
            </select>
            <button className={`btn sm${more ? '' : ' ghost'}`} onClick={() => setMore((x) => !x)} aria-expanded={more}>{t('Filtrlər')}{activeCount(f) ? <span className="badge">{activeCount(f)}</span> : null}</button>
          </div>
          {more && <div className="tools more">
            <label>{t('İl')}<span><input className="sel" type="number" min={2000} max={2100} placeholder={t('-dən')} value={f.yearFrom ?? ''} onChange={(e) => set({ yearFrom: e.target.value ? Number(e.target.value) : undefined })} /><input className="sel" type="number" min={2000} max={2100} placeholder={t('-dək')} value={f.yearTo ?? ''} onChange={(e) => set({ yearTo: e.target.value ? Number(e.target.value) : undefined })} /></span></label>
            <label>{t('Diler qiyməti, ₼')}<span><input className="sel" type="number" min={0} step={1000} placeholder="min" value={f.priceMin ?? ''} onChange={(e) => set({ priceMin: e.target.value ? Number(e.target.value) : undefined })} /><input className="sel" type="number" min={0} step={1000} placeholder={t('maks')} value={f.priceMax ?? ''} onChange={(e) => set({ priceMax: e.target.value ? Number(e.target.value) : undefined })} /></span></label>
            <label>{t('Rəng')}<select className="sel" value={f.color ?? ''} onChange={(e) => set({ color: e.target.value })}><option value="">{t('İstənilən')}</option>{opts('color').map((c) => <option key={c} value={c}>{t(c)}</option>)}</select></label>
            <div className="checks">
              <label className="chkx"><input type="checkbox" checked={!!f.discounted} onChange={(e) => set({ discounted: e.target.checked })} /> {t('Endirimli')}</label>
              <label className="chkx"><input type="checkbox" checked={!!f.onlyNew} onChange={(e) => set({ onlyNew: e.target.checked })} /> {t('Yeni və qiyməti düşən')}</label>
              <label className="chkx"><input type="checkbox" checked={!!f.onlyFav} onChange={(e) => set({ onlyFav: e.target.checked })} /> <Heart on={!!f.onlyFav} /> {t('Seçilmişlər')}{cat.favorites ? ` (${cat.favorites})` : ''}</label>
            </div>
            <button className="btn sm ghost" onClick={() => setF({})}>{t('Təmizlə')}</button>
          </div>}
          <div className="saved">
            {cat.savedSearches.map((x, i) => (
              <span key={i} className={`chip${JSON.stringify(x.filters) === JSON.stringify(f) ? ' on' : ''}`}>
                <button onClick={() => setF(x.filters)}>{x.name}</button>
                <button aria-label={t('{name} sil', { name: x.name })} onClick={() => saveSearches(cat.savedSearches.filter((_, j) => j !== i))}>×</button>
              </span>
            ))}
            {saveName === null
              ? <button className="linkb" disabled={!Object.keys(f).length || cat.savedSearches.length >= 10} onClick={() => setSaveName('')}>{t('Bu axtarışı yadda saxla')}</button>
              : <form className="savef" onSubmit={(e) => { e.preventDefault(); if (saveName.trim()) { saveSearches([...cat.savedSearches, { name: saveName.trim(), filters: f }]); setSaveName(null); } }}>
                  <input className="sel" autoFocus maxLength={40} value={saveName} onChange={(e) => setSaveName(e.target.value)} placeholder={t('Ad, məs. Camry 90+')} />
                  <button className="btn sm">{t('Saxla')}</button><button type="button" className="btn sm ghost" onClick={() => setSaveName(null)}>{t('İmtina')}</button>
                </form>}
          </div>
        </div>
        {filtered.map((tb) => (
          <section className="tier" key={tb.id}>
            <div className="th">
              <h2>{!tb.open && <span style={{ color: 'var(--iceInk)', display: 'flex' }}><SnowIcon /></span>}{tierLabel(tb.id)}</h2>
              <span>{t('{n} maşın', { n: tb.cars.length })}{!tb.open && t(' · donmuş, açmaq üçün: {x}', { x: unlockText(tb.unlock).toLowerCase() })}</span>
            </div>
            {tb.cars.length ? (
              <Paged items={groupCars(tb.cars)} size={12} resetKey={JSON.stringify(f)}>{(items) => <div className="grid">{items.map(({ c, count }, i) => 'locked' in c ? <Frozen key={i} c={c} tier={tb} count={count} /> : <Card key={c.id} c={c} count={count} credit={cat.credit} full={full} busy={busy === c.id} onReserve={() => setConfirm(c)} onFav={() => toggleFav(c)} cmp={cmp.includes(c.id)} onCmp={() => toggleCmp(c.id)} onQueue={() => joinQueue(c)} />)}</div>}</Paged>
            ) : <div className="empty">{Object.keys(f).length ? t('Bu bölmədə filtrə uyğun maşın yoxdur') : t('Bu bölmədə uyğun maşın yoxdur')}</div>}
          </section>
        ))}
      </div></main>

      <Modal open={!!confirm} onClose={() => setConfirm(null)}>
        {confirm && <form method="dialog" onSubmit={(e) => { e.preventDefault(); reserve(confirm); }}>
          <h2 style={{ fontSize: 22 }}>{t('Rezervi təsdiqləyin')}</h2>
          <p style={{ margin: 0 }}><b>{confirm.brand} {confirm.model}</b>{confirm.trim && <> · {confirm.trim}</>} · {confirm.year} · {t(confirm.color)} · {t('{n} gün stokda', { n: confirm.age })}</p>
          <PriceTable c={confirm} />
          <p className="hint">{t('Rezerv {h} saat qüvvədədir. Bu müddətdə account menecer satışı təsdiqləməsə, maşın avtomatik olaraq yenidən açılır.', { h: cat.reservations.hours })}</p>
          <div className="acts"><button type="button" className="btn ghost" onClick={() => setConfirm(null)}>{t('Ləğv et')}</button><button className="btn" disabled={!!busy}>{t('Rezerv et')}</button></div>
        </form>}
      </Modal>

      <Modal open={!!news} onClose={() => setNews(null)}>
        <form method="dialog" style={{ maxHeight: '80vh', overflow: 'auto' }}>
          <h2 style={{ fontSize: 22 }}>{t('Elanlar')}</h2>
          {news?.length ? news.map((a) => (
            <article key={a.id} className="rule" style={{ padding: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><h3 style={{ fontSize: 17 }}>{a.title}</h3>{!a.readAt && <span className="tag res">{t('Yeni')}</span>}</div>
              <p className="hint">{d(a.createdAt)}</p>
              <p style={{ margin: '6px 0', whiteSpace: 'pre-wrap' }}>{a.body}</p>
              {a.cars.map((c, i) => (
                <div key={i} style={{ fontSize: 14, display: 'flex', justifyContent: 'space-between', gap: 8, borderTop: '1px solid var(--line)', paddingTop: 6 }}>
                  <span>{c.brand} {c.model}{c.trim ? ` ${c.trim}` : ''} · {c.year}</span>
                  <span>{c.sold ? t('Satılıb') : c.promo2Price ? <>{c.previousPromo2Price && <s className="hint" style={{ display: 'inline' }}>{money(c.previousPromo2Price)}</s>} <b>{money(c.promo2Price)}</b></> : t('Bölmə kilidlidir')}</span>
                </div>
              ))}
            </article>
          )) : <p className="hint">{t('Hələ elan yoxdur.')}</p>}
          <div className="acts"><button className="btn">{t('Bağla')}</button></div>
        </form>
      </Modal>

      {cmp.length > 0 && <div className="cmpbar" role="region" aria-label={t('Müqayisə')}>
        <span>{t('{n} maşın seçilib', { n: cmp.length })}</span>
        <button className="btn sm ghost" onClick={() => setCmp([])}>{t('Təmizlə')}</button>
        <button className="btn sm" disabled={cmp.length < 2} onClick={() => setCmpOpen(true)}>{t('Müqayisə et')}</button>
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

/** Link to Arzoom's credit application with the car and the dealer (as partner code) filled in. */
const creditHref = (cr: { url: string; partner: string }, c: OpenCar) =>
  `${cr.url.replace(/[?#].*$/, '')}?${new URLSearchParams({ partner: cr.partner, brand: c.brand, model: c.model, ...(c.trim && { trim: c.trim }), year: String(c.year), price: String(Math.round(c.price)) })}`;

function Card({ c, count = 1, credit, full, busy, onReserve, onFav, cmp, onCmp, onQueue }: { c: OpenCar; count?: number; credit?: { url: string; partner: string } | null; full: boolean; busy: boolean; onReserve: () => void; onFav: () => void; cmp: boolean; onCmp: () => void; onQueue: () => void }) {
  return (
    <article className="car">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
        <span className="meta">{c.brand} · {c.year}</span>
        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <span className="age">{t('{n} gün', { n: c.age })}</span>
          <button className={`fav${c.favorite ? ' on' : ''}`} onClick={onFav} aria-pressed={c.favorite} aria-label={c.favorite ? t('Seçilmişlərdən çıxar') : t('Seçilmişlərə əlavə et')} title={c.favorite ? t('Seçilmişlərdən çıxar') : t('Seçilmişlərə əlavə et: qiyməti düşəndə SMS alın')}><Heart on={c.favorite} /></button>
        </span>
      </div>
      <CarPhoto c={c} />
      <h3>{c.model}</h3>
      {c.trim && <div className="trim">{c.trim}</div>}
      <div className="meta">{[placeLabel(c.location ?? ''), c.color === '—' ? '' : t(c.color), c.mileageKm ? `${c.mileageKm} km` : '', count > 1 ? '' : `VIN …${c.vinTail}`].filter(Boolean).join(' · ')}</div>
      <div className="slot">
        {count > 1 && <span className="tag qty" title={t('Eyni maşından bir neçə ədəd var. Rezerv edəndə biri sizə ayrılır.')}>{t('{n} ədəd', { n: count })}</span>}
        {c.status === 'RESERVED_BY_ME' && c.reservationExpiresAt && <span className="tag res">{t('Rezervinizdə · {l} qalıb', { l: left(c.reservationExpiresAt) })}</span>}
        {c.status === 'RESERVED' && <span className="tag">{t('Başqa diler tərəfindən rezerv olunub')}{c.queue?.length ? t(' · növbədə {n}', { n: c.queue.length }) : ''}</span>}
        {c.condition === 'DAMAGED' && <span className="tag dmg">{t('Zədəli')}</span>}
        {c.isNew && <span className="tag new">{t('Yeni')}</span>}
        {c.priceDroppedSinceVisit ? <span className="tag res">{t('Qiymət düşdü')}</span> : c.status === 'AVAILABLE' && c.previousPromo2Price && <span className="tag res">{t('Endirim')}</span>}
      </div>
      <PriceTable c={c} compact />
      <div className="row">
        <span className="price" title={t('Promo 2: diler qiyməti')}>{c.previousPromo2Price && <s className="hint" style={{ fontSize: 14, display: 'block' }}>{money(c.previousPromo2Price)}</s>}{money(c.promo2Price)}</span>
        {c.status === 'AVAILABLE'
          ? full ? <span className="tag" title={t('Eyni anda maksimum rezerv sayına çatmısınız')}>{t('Rezerv limiti dolub')}</span> : <button className="btn sm" onClick={onReserve} disabled={busy}>{t('Rezerv et')}</button>
          : c.status === 'RESERVED'
            ? <button className={`btn sm${c.queue?.position ? '' : ' ghost'}`} onClick={onQueue} title={t('Rezerv bitəndə maşın növbə ilə avtomatik sizə keçir')}>{c.queue?.position ? t('Növbədə: {n}-ci · çıx', { n: c.queue.position }) : t('Növbəyə yazıl')}</button>
            : <button className="btn sm ghost" disabled>{t('Rezervdə')}</button>}
      </div>
      {credit && (
        <a className="credit" href={creditHref(credit, c)} target="_blank" rel="noopener noreferrer">
          <span className="ci" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="2.5" y="5.5" width="19" height="13" rx="2.5" /><path d="M2.5 10h19M6.5 14.5h4" /></svg></span>
          <span className="ct"><b>{t('Kredit müraciəti')}</b><small>{t('Arzoom ilə onlayn lizinq, müştəri üçün')}</small></span>
          <span className="ca" aria-hidden="true">↗</span>
        </a>
      )}
      <div className="cardx">
        <label className="chkx"><input type="checkbox" checked={cmp} onChange={onCmp} /> {t('Müqayisə')}</label>
        <a className="linkb" href={`/offer/${c.id}`} target="_blank" rel="noopener">{t('Müştəri təklifi (PDF)')}</a>
      </div>
    </article>
  );
}

function Compare({ cars, onClose }: { cars: OpenCar[]; onClose: () => void }) {
  const rows: [string, (c: OpenCar) => ReactNode][] = [
    [t('Komplektasiya'), (c) => c.trim || '—'], [t('İl'), (c) => c.year], [t('Rəng'), (c) => t(c.color)], [t('Yer'), (c) => placeLabel(c.location ?? '') || '—'], [t('Vəziyyət'), (c) => (c.condition === 'DAMAGED' ? t('Zədəli') : '—')], [t('Yürüş'), (c) => `${c.mileageKm} km`],
    [t('Stokda'), (c) => t('{n} gün', { n: c.age })], [t('Satış qiyməti'), (c) => money(c.price)], ['Promo 1', (c) => money(c.promo1Price)],
    [t('Promo 2 · diler qiyməti'), (c) => <b>{money(c.promo2Price)}</b>], [t('Endirim'), (c) => (c.previousPromo2Price ? `−${money(c.previousPromo2Price - c.promo2Price)}` : '—')],
    [t('Status'), (c) => (c.status === 'AVAILABLE' ? t('Açıq') : c.status === 'RESERVED_BY_ME' ? t('Sizin rezervinizdə') : t('Rezervdə'))],
  ];
  const best = Math.min(...cars.map((c) => c.promo2Price));
  return (
    <div className="sheet">
      <h2 style={{ fontSize: 24 }}>{t('Müqayisə')}</h2>
      <div className="scroll"><table className="cmp">
        <thead><tr><th />{cars.map((c) => <th key={c.id}><CarPhoto c={c} /><b>{c.brand} {c.model}</b><br /><span className="hint mono">VIN …{c.vinTail}</span></th>)}</tr></thead>
        <tbody>{rows.map(([l, f]) => <tr key={l}><td className="hint">{l}</td>{cars.map((c) => <td key={c.id} className={l.startsWith('Promo 2') && c.promo2Price === best ? 'best' : ''}>{f(c)}</td>)}</tr>)}</tbody>
      </table></div>
      <div className="acts"><button className="btn" onClick={onClose}>{t('Bağla')}</button></div>
    </div>
  );
}

interface Hist {
  months: { period: string; sold: number; value: number; reservations: number }[];
  sales: { soldAt: string; car: string; year: number; vin: string; ageAtSale: number; dealerPrice: number }[];
  reservations: { createdAt: string; car: string; year: number; vin: string; status: string; note: string | null }[];
}
interface MyOrder { id: string; orderNo: string; orderDate: string; brand: string; model: string; trim: string; year: number | null; color: string; vin: string; location: string; status: string; statusLabel: string; eta: string | null; note: string }
const OST: Record<string, string> = { ORDERED: 'tag', IN_PRODUCTION: 'tag', IN_TRANSIT: 'tag res', ARRIVED: 'tag sold', DELIVERED: 'tag sold', CANCELLED: 'tag' };
const RST: Record<string, [string, string]> = { ACTIVE: ['Aktiv', 'tag res'], APPROVED: ['Satıldı', 'tag sold'], REJECTED: ['Rədd edildi', 'tag'], EXPIRED: ['Vaxtı bitdi', 'tag'], CANCELLED: ['Ləğv etdiniz', 'tag'] };

function History({ onClose }: { onClose: () => void }) {
  const [h, setH] = useState<Hist | null>(null);
  const [tab, setTab] = useState<'orders' | 'stats' | 'sales' | 'res'>('orders');
  const [orders, setOrders] = useState<MyOrder[] | null>(null);
  const [st, setSt] = useState<StatsData | null>(null);
  const toast = useToast();
  useEffect(() => { api.get<Hist>('/dealer/history').then(setH).catch((e) => toast((e as Error).message)); api.get<StatsData>('/dealer/stats').then(setSt).catch(() => undefined); api.get<MyOrder[]>('/dealer/orders').then(setOrders).catch(() => setOrders([])); }, [toast]);
  return (
    <div className="sheet">
      <div className="hd" style={{ margin: 0 }}><h2 style={{ fontSize: 24 }}>{t('Sifarişlərim')}</h2><a className="btn sm" href="/api/dealer/history/export" download>{t('Excel-ə çıxar')}</a></div>
      {!h ? <Spinner /> : <>
        <div className="kpis" style={{ margin: 0 }}>{h.months.slice(0, 4).map((m) => <div key={m.period} className="kpi"><b>{m.sold}</b><span>{periodLabel(m.period)} · {money(m.value)} · {t('{n} rezerv', { n: m.reservations })}</span></div>)}{!h.months.length && <p className="hint">{t('Son 12 ayda aktivlik yoxdur.')}</p>}</div>
        <div className="seg" role="tablist" style={{ alignSelf: 'start' }}><button aria-pressed={tab === 'orders'} onClick={() => setTab('orders')}>{t('Xüsusi sifarişlər ({n})', { n: orders?.length ?? 0 })}</button><button aria-pressed={tab === 'stats'} onClick={() => setTab('stats')}>{t('Göstəricilərim')}</button><button aria-pressed={tab === 'sales'} onClick={() => setTab('sales')}>{t('Satışlar ({n})', { n: h.sales.length })}</button><button aria-pressed={tab === 'res'} onClick={() => setTab('res')}>{t('Rezervlər ({n})', { n: h.reservations.length })}</button></div>
        {tab === 'orders' ? (!orders ? <Spinner /> : !orders.length ? <div className="empty">{t('Xüsusi sifarişiniz yoxdur')}</div> : (
          <div className="scroll"><table className="stack"><thead><tr><th>{t('Sifariş')}</th><th>{t('Maşın')}</th><th>{t('Status')}</th><th className="n">{t('Təxmini gəliş')}</th></tr></thead>
            <tbody>{orders.map((o) => <tr key={o.id}>
              <td className="n" data-l={t('Sifariş')}>{d(o.orderDate)}{o.orderNo !== o.vin && <><br /><span className="hint mono">№ {o.orderNo}</span></>}</td>
              <td data-l={t('Maşın')}>{[o.brand, o.model, o.trim].filter(Boolean).join(' ')}{o.year ? ` · ${o.year}` : ''}{o.color && ` · ${o.color}`}{o.vin && <><br /><span className="hint mono">{o.vin}</span></>}</td>
              <td data-l={t('Status')}><span className={OST[o.status] ?? 'tag'}>{t(o.statusLabel)}</span>{o.location && <><br /><span className="hint">{o.location}</span></>}{o.note && <><br /><span className="hint">{o.note}</span></>}</td>
              <td className="n" data-l={t('Təxmini gəliş')}>{o.eta ? d(o.eta) : '—'}</td>
            </tr>)}</tbody></table></div>
        )) : tab === 'stats' ? (st ? <Stats s={st} /> : <Spinner />) : tab === 'sales' ? (!h.sales.length ? <div className="empty">{t('Satış yoxdur')}</div> : (
          <div className="scroll"><table className="stack"><thead><tr><th>{t('Tarix')}</th><th>{t('Maşın')}</th><th className="n">{t('Stokda')}</th><th className="n">{t('Diler qiyməti')}</th></tr></thead>
            <tbody>{h.sales.map((x) => <tr key={x.vin}><td className="n" data-l={t('Tarix')}>{d(x.soldAt)}</td><td data-l={t('Maşın')}>{x.car} · {x.year}<br /><span className="hint mono">{x.vin}</span></td><td className="n" data-l={t('Stokda')}>{t('{n} gün', { n: x.ageAtSale })}</td><td className="n" data-l={t('Qiymət')}>{money(x.dealerPrice)}</td></tr>)}</tbody></table></div>
        )) : (!h.reservations.length ? <div className="empty">{t('Rezerv yoxdur')}</div> : (
          <div className="scroll"><table className="stack"><thead><tr><th>{t('Tarix')}</th><th>{t('Maşın')}</th><th>{t('Nəticə')}</th></tr></thead>
            <tbody>{h.reservations.map((x, i) => <tr key={i}><td className="n" data-l={t('Tarix')}>{d(x.createdAt)}</td><td data-l={t('Maşın')}>{x.car} · {x.year}<br /><span className="hint mono">{x.vin}</span></td><td data-l={t('Nəticə')}><span className={RST[x.status][1]}>{t(RST[x.status][0])}</span></td></tr>)}</tbody></table></div>
        ))}
      </>}
      <div className="acts"><button className="btn" onClick={onClose}>{t('Bağla')}</button></div>
    </div>
  );
}

interface StatRow { sold: number; reservations: number; conversion: number | null; failed: number; avgAge: number | null }
interface StatsData { windows: { id: string; label: string; dealers: number; me: StatRow; avg: StatRow; betterThanPct: number | null }[] }

function Stats({ s }: { s: StatsData }) {
  const rows: [keyof StatRow, string, boolean | null, string][] = [
    ['sold', t('Satış'), true, ''], ['reservations', t('Rezerv'), null, ''], ['conversion', t('Rezervdən satışa çevrilmə'), true, '%'],
    ['failed', t('Satışsız bitən rezerv'), false, ''], ['avgAge', t('Satılan maşının orta stok yaşı'), true, t(' gün')],
  ];
  const fmt = (v: number | null, u: string) => (v === null ? '—' : `${v}${u}`);
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <p className="hint" style={{ margin: 0 }}>{t('Nəticələriniz bütün aktiv dilerlərin ortalaması ilə müqayisə olunur. Digər dilerlərin adları və rəqəmləri göstərilmir.')}</p>
      <div className="statgrid">{s.windows.map((w) => (
        <div key={w.id} className="statcard">
          <h3>{w.id === 'month' ? periodLabel(w.label) : t('Son 90 gün')}</h3>
          {w.betterThanPct !== null && w.me.sold > 0 && <p className="statbig"><b>{w.betterThanPct}%</b> {t('dilerdən çox satmısınız')}</p>}
          <table className="cmp"><thead><tr><th></th><th className="n">{t('Siz')}</th><th className="n">{t('Ortalama')}</th></tr></thead>
            <tbody>{rows.map(([k, label, higher, u]) => {
              const me = w.me[k]; const av = w.avg[k];
              const good = higher !== null && me !== null && av !== null && me !== av ? (higher ? me > av : me < av) : null;
              return <tr key={k}><td>{label}</td><td className={`n${good === null ? '' : good ? ' up' : ' down'}`}><b>{fmt(me, u)}</b></td><td className="n">{fmt(av, u)}</td></tr>;
            })}</tbody></table>
          <p className="hint" style={{ margin: 0 }}>{t('{n} aktiv diler əsasında', { n: w.dealers })}</p>
        </div>
      ))}</div>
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
    try { await api.post('/dealer/waitlist', { brand, model, trim }); toast(t('Əlavə edildi. Model free stock-da görünəndə SMS alacaqsınız.')); setModel(''); setTrim(''); load(); } catch (e2) { toast((e2 as Error).message); }
  };
  return (
    <form onSubmit={add}>
      <h2 style={{ fontSize: 22 }}>{t('Gözləmə siyahısı')}</h2>
      <p className="hint" style={{ margin: 0 }}>{t('İstədiyiniz model sizin üçün açıq bölmədə free stock-a düşəndə SMS və elan alacaqsınız. Hər maşın barədə bir dəfə xəbər verilir.')}</p>
      <div className="filters" style={{ margin: 0 }}>
        <select className="sel" value={brand} onChange={(e) => { setBrand(e.target.value); setModel(''); setTrim(''); }} required aria-label={t('Marka')}><option value="">{t('Marka')}</option>{brands.map((b) => <option key={b}>{b}</option>)}</select>
        <select className="sel" value={model} onChange={(e) => { setModel(e.target.value); setTrim(''); }} required disabled={!brand} aria-label={t('Model')}><option value="">{t('Model')}</option>{models.map((m) => <option key={m}>{m}</option>)}</select>
        <select className="sel" value={trim} onChange={(e) => setTrim(e.target.value)} disabled={!model} aria-label={t('Komplektasiya')}><option value="">{t('İstənilən komplektasiya')}</option>{trims.map((t) => <option key={t}>{t}</option>)}</select>
        <button className="btn" disabled={!model}>{t('Əlavə et')}</button>
      </div>
      {!w ? <Spinner /> : !w.items.length ? <div className="empty">{t('Siyahı boşdur')}</div> : (
        <div style={{ display: 'grid', gap: 6 }}>{w.items.map((x) => (
          <div key={x.id} className="wrow">
            <span><b>{x.brand} {x.model}</b> {x.trim || <span className="hint">{t('istənilən komplektasiya')}</span>}<br /><span className="hint">{t('{d} əlavə edilib', { d: d(x.createdAt) })}{x.found ? t(' · {n} maşın tapılıb', { n: x.found }) : ''}</span></span>
            <button type="button" className="btn sm ghost" onClick={() => api.del(`/dealer/waitlist/${x.id}`).then(load).catch((e) => toast((e as Error).message))}>{t('Sil')}</button>
          </div>
        ))}</div>
      )}
      <div className="acts"><button type="button" className="btn" onClick={onClose}>{t('Bağla')}</button></div>
    </form>
  );
}

function PriceTable({ c, compact }: { c: OpenCar; compact?: boolean }) {
  const rows: [string, number, boolean?][] = [[t('Satış qiyməti'), c.price], ['Promo 1', c.promo1Price], [t('Promo 2 · diler qiyməti'), c.promo2Price, true]];
  return (
    <dl className={`prices${compact ? ' compact' : ''}`}>
      {(compact ? rows.slice(0, 2) : rows).map(([l, v, strong]) => <div key={l}><dt>{l}</dt><dd className={strong ? 'strong' : ''}>{money(v)}</dd></div>)}
    </dl>
  );
}

/**
 * Identical available cars (same model, trim, year, colour, place, condition and prices) are shown as one
 * card with a count. The oldest one represents the group, so a reservation takes the car longest in stock.
 * Reserved cars and favourites stay on their own cards.
 */
function groupCars(cars: (OpenCar | LockedCar)[]): { c: OpenCar | LockedCar; count: number }[] {
  const out: { c: OpenCar | LockedCar; count: number }[] = [];
  const at = new Map<string, number>();
  for (const c of cars) {
    const key = 'locked' in c
      ? null // locked cars carry no identifying details, so they are not grouped
      : c.status === 'AVAILABLE' && !c.favorite
        ? `A|${c.brand}|${c.model}|${c.trim}|${c.year}|${c.color}|${c.location ?? ''}|${c.condition ?? ''}|${c.price}|${c.promo1Price}|${c.promo2Price}|${c.previousPromo2Price ?? ''}`
        : null;
    const i = key ? at.get(key) : undefined;
    if (i === undefined) { if (key) at.set(key, out.length); out.push({ c, count: 1 }); continue; }
    out[i].count++;
    if (c.age > out[i].c.age) out[i] = { c, count: out[i].count };
  }
  return out;
}

function Frozen({ c, tier, count = 1 }: { c: LockedCar; tier: TierBlock; count?: number }) {
  return (
    <article className="car frozen" aria-label={t('Kilidli')}>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}><span className="meta">••••• · {c.year}</span><span className="age">{t('{n} gün', { n: c.age })}</span></div>
      <CarPhoto c={{ brand: '', model: '', photoUrl: null }} />
      <h3>••••••</h3>
      <div className="meta">•••</div>
      <div className="slot">{count > 1 && <span className="tag qty">{t('{n} ədəd', { n: count })}</span>}</div>
      <div className="row"><span className="price">••• ₼</span></div>
      <div className="lockov"><LockIcon /><span>{t('Kilidli')}</span><span style={{ fontWeight: 400, fontSize: 13 }}>{unlockText(tier.unlock)}</span></div>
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
    if (f.get('pw') !== f.get('pw2')) { setErr(t('Parollar eyni deyil')); return; }
    try { await api.post('/auth/password', { currentPassword: f.get('cur'), newPassword: f.get('pw') }); toast(t('Parolunuz dəyişdirildi. Digər cihazlardakı sessiyalar bağlandı.')); setPw(''); setErr(''); onClose(); }
    catch (e2) { setErr((e2 as Error).message); }
  };
  return (
    <Modal open={open} onClose={onClose}>
      <form onSubmit={submit}>
        <h2 style={{ fontSize: 22 }}>{t('Parolu dəyiş')}</h2>
        {err && <div className="err" role="alert">{err}</div>}
        <label>{t('Cari parol')}<input name="cur" type="password" required autoComplete="current-password" /></label>
        <label>{t('Yeni parol')}<input name="pw" type="password" required autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
        <PasswordRules value={pw} voen={voen} />
        <label>{t('Yeni parolu təkrarlayın')}<input name="pw2" type="password" required autoComplete="new-password" /></label>
        <div className="acts"><button type="button" className="btn ghost" onClick={onClose}>{t('Ləğv et')}</button><button className="btn">{t('Saxla')}</button></div>
      </form>
    </Modal>
  );
}
