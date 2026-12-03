import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Brand, CarPhoto, Spinner } from '../components/ui';
import { api, ApiError, d, money } from '../lib/api';
import { LangSwitch, t, useLang } from '../lib/i18n';

interface OfferData {
  dealer: { name: string; contactName: string; phone: string };
  car: { brand: string; model: string; trim: string; year: number; color: string; mileageKm: number; vin: string; price: number; photoUrl: string | null; photoUrls?: string[]; photoCredit: string | null };
}

/**
 * Printable offer the dealer hands to their customer ("Çap et / PDF"). Shows only the showroom price
 * by default; the dealer can type their own price. Promo prices never appear here.
 */
export default function Offer() {
  const { carId } = useParams();
  const nav = useNavigate();
  useLang();
  const [o, setO] = useState<OfferData | null>(null);
  const [err, setErr] = useState('');
  const [customer, setCustomer] = useState('');
  const [price, setPrice] = useState('');
  const [days, setDays] = useState('7');
  const [note, setNote] = useState('');
  useEffect(() => {
    api.get<OfferData>(`/dealer/offer/${carId}`).then((x) => { setO(x); setPrice(String(x.car.price)); })
      .catch((e) => { if ((e as ApiError).status === 401) nav('/login', { replace: true }); else setErr((e as Error).message); });
  }, [carId, nav]);
  useEffect(() => { if (o) document.title = `${t('Təklif')} · ${o.car.brand} ${o.car.model}`; });
  if (err) return <div className="auth pad"><div className="acard"><h1>{t('Təklif açılmadı')}</h1><p className="hint">{err}</p></div></div>;
  if (!o) return <Spinner />;
  const c = o.car;
  const p = Number(price) || c.price;
  const today = new Date();
  const valid = new Date(today.getTime() + (Number(days) || 7) * 86_400_000);
  return (
    <div className="offerwrap">
      <aside className="offerctl noprint">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}><h2 style={{ fontSize: 20 }}>{t('Müştəri təklifi')}</h2><LangSwitch /></div>
        <p className="hint" style={{ margin: 0 }}>{t('Sahələri doldurun və "Çap et / PDF" düyməsini basın. Çap pəncərəsində "PDF kimi yadda saxla" seçin. Promo qiymətləri təklifdə görünmür.')}</p>
        <label className="field">{t('Müştərinin adı')}<input value={customer} onChange={(e) => setCustomer(e.target.value)} maxLength={80} placeholder={t('məs. Əli Məmmədov')} /></label>
        <label className="field">{t('Təklif qiyməti, ₼')}<input type="number" min={1} step={1} value={price} onChange={(e) => setPrice(e.target.value)} /></label>
        <label className="field">{t('Etibarlıdır, gün')}<input type="number" min={1} max={30} value={days} onChange={(e) => setDays(e.target.value)} /></label>
        <label className="field">{t('Əlavə qeyd')}<textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={400} placeholder={t('məs. Qeydiyyat və sığorta daxildir')} /></label>
        <div className="acts"><button className="btn ghost" onClick={() => window.close()}>{t('Bağla')}</button><button className="btn" onClick={() => window.print()}>{t('Çap et / PDF')}</button></div>
      </aside>
      <article className="offer">
        <header><Brand sub={o.dealer.name} /><div className="odate"><b>{t('Kommersiya təklifi')}</b><span>{d(today)}</span></div></header>
        {customer && <p className="ofor">{t('Hörmətli {name},', { name: customer })}</p>}
        <p>{t('Sizə aşağıdakı avtomobili təklif edirik.')}</p>
        <div className="ophoto"><CarPhoto c={c} /></div>
        <h1>{c.brand} {c.model}</h1>
        {c.trim && <div className="otrim">{c.trim}</div>}
        <dl className="ospecs">
          <div><dt>{t('İstehsal ili')}</dt><dd>{c.year}</dd></div>
          <div><dt>{t('Rəng')}</dt><dd>{t(c.color)}</dd></div>
          <div><dt>{t('Yürüş')}</dt><dd>{c.mileageKm} km</dd></div>
          <div><dt>VIN</dt><dd className="mono">{c.vin}</dd></div>
        </dl>
        <div className="oprice"><span>{t('Qiymət')}</span><b>{money(p)}</b>{p < c.price && <s>{money(c.price)}</s>}</div>
        {note && <p className="onote">{note}</p>}
        <p className="hint">{t('Təklif {d} tarixinədək etibarlıdır və avtomobilin mövcudluğundan asılıdır.', { d: d(valid) })}</p>
        <footer><b>{o.dealer.name}</b><span>{o.dealer.contactName} · {o.dealer.phone}</span><span className="hint">{t('Rəsmi Group Motors dileri')}</span></footer>
      </article>
    </div>
  );
}
