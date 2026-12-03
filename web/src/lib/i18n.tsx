import { useSyncExternalStore } from 'react';
import { ADMIN_D, ADMIN_PATTERNS } from './i18n-admin';

/**
 * Dealer-side translations. Azerbaijani is the source language and the key: t('Çıxış') returns the
 * Russian or English text, or the Azerbaijani text when no translation exists. {name} placeholders
 * are filled from the second argument. Admin panel texts live in i18n-admin.ts.
 */
export type Lang = 'az' | 'ru' | 'en';
export const LANGS: { id: Lang; label: string }[] = [{ id: 'az', label: 'AZ' }, { id: 'ru', label: 'RU' }, { id: 'en', label: 'EN' }];

const KEY = 'fs_lang';
const read = (): Lang => { try { const v = localStorage.getItem(KEY); return v === 'ru' || v === 'en' ? v : 'az'; } catch { return 'az'; } };
let current: Lang = read();
const subs = new Set<() => void>();

export const lang = (): Lang => current;
export function setLang(l: Lang) {
  current = l;
  try { localStorage.setItem(KEY, l); } catch { /* storage unavailable: language lasts for this page only */ }
  document.documentElement.lang = l;
  subs.forEach((f) => f());
}
/** Re-renders the component when the language changes. */
export const useLang = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, lang);
if (typeof document !== 'undefined') document.documentElement.lang = lang();

type Vars = Record<string, string | number>;
const fill = (s: string, v?: Vars) => (v ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? String(v[k]) : m)) : s);

export function t(s: string, v?: Vars): string {
  const l = lang();
  return fill(l === 'az' ? s : ((D[s] ?? ADMIN_D[s])?.[l === 'ru' ? 0 : 1] ?? s), v);
}

/** Server error messages: exact phrases first, then the ones that carry numbers. */
export function tServer(msg: string): string {
  const l = lang();
  if (l === 'az' || !msg) return msg;
  const hit = D[msg] ?? ADMIN_D[msg];
  if (hit) return hit[l === 'ru' ? 0 : 1];
  for (const [re, ru, en] of [...PATTERNS, ...ADMIN_PATTERNS]) { const m = msg.match(re); if (m) return m.slice(1).reduce((s, x, i) => s.replace(`$${i + 1}`, x), l === 'ru' ? ru : en); }
  return msg;
}

const MONTHS: Record<Lang, string[]> = {
  az: ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'İyun', 'İyul', 'Avqust', 'Sentyabr', 'Oktyabr', 'Noyabr', 'Dekabr'],
  ru: ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
};
export const monthName = (i: number) => MONTHS[lang()][i];

export function LangSwitch() {
  const l = useLang();
  return (
    <div className="langs" role="group" aria-label="Dil / Язык / Language">
      {LANGS.map((x) => <button key={x.id} type="button" aria-pressed={l === x.id} onClick={() => setLang(x.id)}>{x.label}</button>)}
    </div>
  );
}

const PATTERNS: [RegExp, string, string][] = [
  [/^Kod yanlışdır\. Qalan cəhd: (\d+)$/, 'Неверный код. Осталось попыток: $1', 'Wrong code. Attempts left: $1'],
  [/^Eyni anda ən çox (\d+) maşın üçün növbədə ola bilərsiniz$/, 'Можно стоять в очереди не более чем на $1 машины одновременно', 'You can queue for at most $1 cars at a time'],
  [/^Ən çox (\d+) maşın seçə bilərsiniz$/, 'Можно выбрать не более $1 машин', 'You can save at most $1 cars'],
  [/^Ən çox (\d+) model izləyə bilərsiniz$/, 'Можно отслеживать не более $1 моделей', 'You can follow at most $1 models'],
  [/^Eyni anda maksimum (\d+) rezerv ola bilər$/, 'Одновременно можно иметь не более $1 резервов', 'You can hold at most $1 reservations at a time'],
  [/^Son (\d+) gündə çox rezerv satışsız bitdiyi üçün limitiniz müvəqqəti (\d+) rezervdir$/, 'Так как за последние $1 дней много резервов закончились без продажи, ваш лимит временно $2 резерв', 'Too many reservations ended without a sale in the last $1 days, so your limit is temporarily $2 reservation'],
];

// [ru, en] keyed by the Azerbaijani text.
const D: Record<string, [string, string]> = {
  "{n} ədəd": ["{n} шт.", "{n} units"],
  "Eyni maşından bir neçə ədəd var. Rezerv edəndə biri sizə ayrılır.": ["Таких машин несколько. При резерве за вами закрепляется одна из них.", "Several identical cars. Reserving assigns one of them to you."],
  "Səhifələr": ["Страницы", "Pages"],
  "Əvvəlki": ["Назад", "Previous"],
  "Növbəti": ["Далее", "Next"],
  "{a}–{b}, cəmi {n}": ["{a}–{b} из {n}", "{a}–{b} of {n}"],
  "Bakı": ["Баку", "Baku"],
  "Tbilisi": ["Тбилиси", "Tbilisi"],
  "Türkiyə": ["Турция", "Türkiye"],
  "Alat": ["Алят", "Alat"],
  "Yoldadır": ["В пути", "In transit"],
  "Zədəli": ["Повреждён", "Damaged"],
  "Yer": ["Местонахождение", "Location"],
  "Vəziyyət": ["Состояние", "Condition"],
  // header, common
  'Free Stock · diler portalı': ['Free Stock · портал дилера', 'Free Stock · dealer portal'],
  'Gecə rejimi': ['Тёмная тема', 'Dark mode'],
  'Gündüz rejimi': ['Светлая тема', 'Light mode'],
  'Elanlar': ['Объявления', 'Announcements'],
  'Gözləmə siyahısı': ['Лист ожидания', 'Waitlist'],
  'Tarixçə': ['История', 'History'],
  'Sifarişlərim': ['Мои заказы', 'My orders'],
  'Kredit müraciəti': ['Заявка на кредит', 'Credit application'],
  'Arzoom ilə onlayn lizinq, müştəri üçün': ['Онлайн-лизинг Arzoom для клиента', 'Online leasing with Arzoom, for the customer'],
  'Xüsusi sifarişlər ({n})': ['Спецзаказы ({n})', 'Special orders ({n})'],
  'Xüsusi sifarişiniz yoxdur': ['У вас нет спецзаказов', 'You have no special orders'],
  'Sifariş': ['Заказ', 'Order'],
  'Təxmini gəliş': ['Ожидаемое прибытие', 'Expected arrival'],
  'Sifariş verildi': ['Заказ оформлен', 'Ordered'],
  'İstehsalda': ['В производстве', 'In production'],
  'Gəldi': ['Прибыл', 'Arrived'],
  'Təhvil verildi': ['Передан', 'Delivered'],
  'Ləğv edildi': ['Отменён', 'Cancelled'],
  'Parolu dəyiş': ['Сменить пароль', 'Change password'],
  'Çıxış': ['Выход', 'Sign out'],
  'Bağla': ['Закрыть', 'Close'],
  'Ləğv et': ['Отмена', 'Cancel'],
  'Saxla': ['Сохранить', 'Save'],
  'İmtina': ['Отмена', 'Cancel'],
  'Sil': ['Удалить', 'Delete'],
  'Təmizlə': ['Очистить', 'Clear'],
  'Yüklənir': ['Загрузка', 'Loading'],
  'Yeni': ['Новое', 'New'],
  'Açıq': ['Открыто', 'Open'],
  'Kilidli': ['Закрыто', 'Locked'],
  'Tamamlandı': ['Выполнено', 'Done'],
  '{n} gün': ['{n} дн.', '{n} days'],
  '{a} / {b} satış': ['{a} / {b} продаж', '{a} / {b} sales'],
  '{n} satış': ['{n} прод.', '{n} sales'],
  '{n} satış qalıb': ['Осталось продаж: {n}', '{n} sales to go'],
  '{n} maşın': ['Машин: {n}', '{n} cars'],
  '{n} rezerv': ['резервов: {n}', '{n} reservations'],
  // tiers
  '90+ gün': ['90+ дней', '90+ days'],
  '70–90 gün': ['70–90 дней', '70–90 days'],
  '50–70 gün': ['50–70 дней', '50–70 days'],
  '30–50 gün': ['30–50 дней', '30–50 days'],
  'Bu ay {a}+ gündən {n} maşın sat': ['Продайте в этом месяце {n} маш. со стоком {a}+ дней', 'Sell {n} cars aged {a}+ days this month'],
  'Bütün dilerlər üçün həmişə açıqdır': ['Всегда открыто для всех дилеров', 'Always open to all dealers'],
  // hero
  'Salam, {name}': ['Здравствуйте, {name}', 'Hello, {name}'],
  '{p} · bu ay {n} satış · aktiv rezerv {a}/{m}': ['{p} · продаж в этом месяце: {n} · активные резервы {a}/{m}', '{p} · {n} sales this month · active reservations {a}/{m}'],
  'növbəti kilid: {x}': ['следующий замок: {x}', 'next lock: {x}'],
  'bütün bölmələr açıqdır': ['все разделы открыты', 'all sections are open'],
  'Növbəti addım': ['Следующий шаг', 'Next step'],
  '{tier} bölməsinin açılmasına qalıb:': ['До открытия раздела {tier} осталось:', 'To unlock {tier} you need:'],
  'Bu ay bütün bölmələr açıqdır. Əla nəticə!': ['В этом месяце открыты все разделы. Отличный результат!', 'All sections are open this month. Great work!'],
  '{a}+ gün stokda olan maşınlardan · {h}/{n} edilib': ['из машин со стоком {a}+ дней · сделано {h}/{n}', 'from cars {a}+ days in stock · {h}/{n} done'],
  'Aylıq hədəf': ['Месячная цель', 'Monthly target'],
  'Hədəf tamamlandı': ['Цель выполнена', 'Target reached'],
  'Bölmələr təqvim ayı üzrə hesablanır və növbəti ayın 1-də sıfırlanır. Satış account menecer təsdiqlədikdən sonra sayılır. Rezerv {h} saat qüvvədədir, eyni anda maksimum {m} rezerv.': ['Разделы считаются по календарному месяцу и обнуляются 1-го числа следующего месяца. Продажа засчитывается после подтверждения аккаунт-менеджером. Резерв действует {h} ч., одновременно не более {m} резервов.', 'Sections are counted per calendar month and reset on the 1st of the next month. A sale counts once your account manager confirms it. A reservation lasts {h} hours, with at most {m} at a time.'],
  // reservations
  '{car} {h} saatlıq rezerv edildi. Account menecer təsdiqini gözləyir.': ['{car} зарезервирован на {h} ч. Ожидает подтверждения аккаунт-менеджера.', '{car} reserved for {h} hours. Waiting for your account manager to confirm.'],
  'Rezerv ləğv edildi': ['Резерв отменён', 'Reservation cancelled'],
  'Uzatma sorğusu account menecerə göndərildi': ['Запрос на продление отправлен аккаунт-менеджеру', 'Extension request sent to your account manager'],
  'Aktiv rezervləriniz:': ['Ваши активные резервы:', 'Your active reservations:'],
  '{m} · {left} qalıb · təsdiq gözləyir': ['{m} · осталось {left} · ожидает подтверждения', '{m} · {left} left · awaiting confirmation'],
  ' · 24 saat uzadılıb': [' · продлён на 24 ч.', ' · extended by 24 hours'],
  ' · uzatma istənib': [' · запрошено продление', ' · extension requested'],
  'Account menecerdən rezervi bir dəfə 24 saat uzatmağı xahiş edin': ['Попросить аккаунт-менеджера один раз продлить резерв на 24 часа', 'Ask your account manager to extend the reservation once by 24 hours'],
  '24 saat uzatma istə': ['Запросить продление на 24 ч.', 'Request 24h extension'],
  'Rezervi ləğv et': ['Отменить резерв', 'Cancel reservation'],
  'Rezerv limitiniz müvəqqəti azaldılıb: eyni anda {m} rezerv, {h} saat.': ['Ваш лимит резервов временно снижен: {m} резерв одновременно, {h} ч.', 'Your reservation limit is temporarily reduced: {m} at a time, {h} hours.'],
  'Son {d} gündə {n} rezerviniz satışsız bitib. Rezervdən satışa çevrilmə yaxşılaşanda limit avtomatik bərpa olunur. Sualınız varsa account menecerinizə müraciət edin.': ['За последние {d} дней {n} ваших резервов закончились без продажи. Лимит восстановится автоматически, когда конверсия резервов в продажи улучшится. С вопросами обращайтесь к аккаунт-менеджеру.', '{n} of your reservations in the last {d} days ended without a sale. The limit is restored automatically once more reservations turn into sales. Ask your account manager if you have questions.'],
  'Rezervi təsdiqləyin': ['Подтвердите резерв', 'Confirm reservation'],
  '{n} gün stokda': ['{n} дн. на складе', '{n} days in stock'],
  'Rezerv {h} saat qüvvədədir. Bu müddətdə account menecer satışı təsdiqləməsə, maşın avtomatik olaraq yenidən açılır.': ['Резерв действует {h} ч. Если аккаунт-менеджер не подтвердит продажу за это время, машина автоматически снова станет доступной.', 'The reservation lasts {h} hours. If your account manager does not confirm the sale in that time, the car opens up again automatically.'],
  'Rezerv et': ['Резервировать', 'Reserve'],
  // queue, favourites, compare
  'Seçilmişlərə əlavə edildi. Qiyməti düşəndə SMS alacaqsınız.': ['Добавлено в избранное. При снижении цены придёт SMS.', 'Added to favourites. You will get an SMS when the price drops.'],
  'Növbədən çıxdınız': ['Вы вышли из очереди', 'You left the queue'],
  'Növbədəsiniz: {n}-ci. Rezerv bitəndə maşın avtomatik sizə keçəcək və SMS alacaqsınız.': ['Вы в очереди: №{n}. Когда резерв закончится, машина автоматически перейдёт к вам, и вы получите SMS.', 'You are #{n} in the queue. When the reservation ends the car passes to you automatically and you get an SMS.'],
  'Ən çox 3 maşın müqayisə etmək olar': ['Можно сравнить не более 3 машин', 'You can compare up to 3 cars'],
  'Seçilmişlərdən çıxar': ['Убрать из избранного', 'Remove from favourites'],
  'Seçilmişlərə əlavə et': ['Добавить в избранное', 'Add to favourites'],
  'Seçilmişlərə əlavə et: qiyməti düşəndə SMS alın': ['Добавить в избранное: SMS при снижении цены', 'Add to favourites: get an SMS when the price drops'],
  'Rezervinizdə · {l} qalıb': ['В вашем резерве · осталось {l}', 'Reserved by you · {l} left'],
  'Başqa diler tərəfindən rezerv olunub': ['Зарезервировано другим дилером', 'Reserved by another dealer'],
  ' · növbədə {n}': [' · в очереди {n}', ' · {n} in queue'],
  'Qiymət düşdü': ['Цена снижена', 'Price dropped'],
  'Endirim': ['Скидка', 'Discount'],
  'Promo 2: diler qiyməti': ['Promo 2: цена дилера', 'Promo 2: dealer price'],
  'Eyni anda maksimum rezerv sayına çatmısınız': ['Достигнут максимум одновременных резервов', 'You have reached the maximum number of reservations'],
  'Rezerv limiti dolub': ['Лимит резервов исчерпан', 'Reservation limit reached'],
  'Rezerv bitəndə maşın növbə ilə avtomatik sizə keçir': ['Когда резерв закончится, машина по очереди автоматически перейдёт к вам', 'When the reservation ends the car passes to the next dealer in the queue'],
  'Növbədə: {n}-ci · çıx': ['В очереди: №{n} · выйти', 'In queue: #{n} · leave'],
  'Növbəyə yazıl': ['Встать в очередь', 'Join queue'],
  'Rezervdə': ['В резерве', 'Reserved'],
  'Müqayisə': ['Сравнить', 'Compare'],
  'Müqayisə et': ['Сравнить', 'Compare'],
  '{n} maşın seçilib': ['Выбрано машин: {n}', '{n} cars selected'],
  'Müştəri təklifi (PDF)': ['Предложение клиенту (PDF)', 'Customer offer (PDF)'],
  'Komplektasiya': ['Комплектация', 'Trim'],
  'İl': ['Год', 'Year'],
  'Rəng': ['Цвет', 'Colour'],
  'Yürüş': ['Пробег', 'Mileage'],
  'Stokda': ['На складе', 'In stock'],
  'Satış qiyməti': ['Цена продажи', 'Retail price'],
  'Promo 2 · diler qiyməti': ['Promo 2 · цена дилера', 'Promo 2 · dealer price'],
  'Status': ['Статус', 'Status'],
  'Sizin rezervinizdə': ['В вашем резерве', 'Reserved by you'],
  'Kilidli: {x}': ['Закрыто: {x}', 'Locked: {x}'],
  // news bar, filters, saved searches
  'Son girişinizdən ({d}) bəri:': ['С вашего последнего входа ({d}):', 'Since your last visit ({d}):'],
  '{n} yeni maşın': ['новых машин: {n}', '{n} new cars'],
  '{n} qiyməti düşən': ['со сниженной ценой: {n}', '{n} with a lower price'],
  'Hamısını göstər': ['Показать все', 'Show all'],
  'Yalnız bunları göstər': ['Показать только их', 'Show only these'],
  'Model və ya marka axtar': ['Поиск по модели или марке', 'Search model or brand'],
  'Axtar': ['Поиск', 'Search'],
  'Marka': ['Марка', 'Brand'],
  'Model': ['Модель', 'Model'],
  'Bütün markalar': ['Все марки', 'All brands'],
  'Bütün modellər': ['Все модели', 'All models'],
  'Sıralama': ['Сортировка', 'Sort'],
  'Ən köhnə stok əvvəl': ['Сначала самый старый сток', 'Oldest stock first'],
  'Qiymət: ucuzdan bahaya': ['Цена: по возрастанию', 'Price: low to high'],
  'Qiymət: bahadan ucuza': ['Цена: по убыванию', 'Price: high to low'],
  'Ən böyük endirim': ['Наибольшая скидка', 'Biggest discount'],
  'Ən yenilər əvvəl': ['Сначала новые', 'Newest first'],
  'Filtrlər': ['Фильтры', 'Filters'],
  '-dən': ['от', 'from'],
  '-dək': ['до', 'to'],
  'Diler qiyməti, ₼': ['Цена дилера, ₼', 'Dealer price, ₼'],
  'maks': ['макс', 'max'],
  'İstənilən': ['Любой', 'Any'],
  'Endirimli': ['Со скидкой', 'Discounted'],
  'Yeni və qiyməti düşən': ['Новые и подешевевшие', 'New and price drops'],
  'Seçilmişlər': ['Избранное', 'Favourites'],
  '{name} sil': ['Удалить {name}', 'Delete {name}'],
  'Bu axtarışı yadda saxla': ['Сохранить этот поиск', 'Save this search'],
  'Ad, məs. Camry 90+': ['Название, напр. Camry 90+', 'Name, e.g. Camry 90+'],
  ' · donmuş, açmaq üçün: {x}': [' · заморожено, чтобы открыть: {x}', ' · frozen, to unlock: {x}'],
  'Bu bölmədə filtrə uyğun maşın yoxdur': ['В этом разделе нет машин по фильтру', 'No cars in this section match the filters'],
  'Bu bölmədə uyğun maşın yoxdur': ['В этом разделе нет подходящих машин', 'No cars in this section'],
  // announcements
  'Satılıb': ['Продано', 'Sold'],
  'Bölmə kilidlidir': ['Раздел закрыт', 'Section locked'],
  'Hələ elan yoxdur.': ['Объявлений пока нет.', 'No announcements yet.'],
  // history and stats
  'Satış və rezerv tarixçəsi': ['История продаж и резервов', 'Sales and reservation history'],
  'Excel-ə çıxar': ['Экспорт в Excel', 'Export to Excel'],
  'Son 12 ayda aktivlik yoxdur.': ['За последние 12 месяцев активности нет.', 'No activity in the last 12 months.'],
  'Göstəricilərim': ['Мои показатели', 'My performance'],
  'Satışlar ({n})': ['Продажи ({n})', 'Sales ({n})'],
  'Rezervlər ({n})': ['Резервы ({n})', 'Reservations ({n})'],
  'Satış yoxdur': ['Продаж нет', 'No sales'],
  'Rezerv yoxdur': ['Резервов нет', 'No reservations'],
  'Tarix': ['Дата', 'Date'],
  'Maşın': ['Машина', 'Car'],
  'Diler qiyməti': ['Цена дилера', 'Dealer price'],
  'Qiymət': ['Цена', 'Price'],
  'Nəticə': ['Результат', 'Outcome'],
  'Aktiv': ['Активен', 'Active'],
  'Satıldı': ['Продано', 'Sold'],
  'Rədd edildi': ['Отклонён', 'Rejected'],
  'Vaxtı bitdi': ['Истёк', 'Expired'],
  'Ləğv etdiniz': ['Вы отменили', 'You cancelled'],
  'Satış': ['Продажи', 'Sales'],
  'Rezerv': ['Резервы', 'Reservations'],
  'Rezervdən satışa çevrilmə': ['Конверсия резерва в продажу', 'Reservation-to-sale conversion'],
  'Satışsız bitən rezerv': ['Резервы без продажи', 'Reservations without a sale'],
  'Satılan maşının orta stok yaşı': ['Средний возраст стока проданных машин', 'Average stock age of cars sold'],
  ' gün': [' дн.', ' days'],
  'Nəticələriniz bütün aktiv dilerlərin ortalaması ilə müqayisə olunur. Digər dilerlərin adları və rəqəmləri göstərilmir.': ['Ваши результаты сравниваются со средним по всем активным дилерам. Имена и цифры других дилеров не показываются.', 'Your results are compared with the average of all active dealers. Other dealers’ names and figures are not shown.'],
  'Son 90 gün': ['Последние 90 дней', 'Last 90 days'],
  'dilerdən çox satmısınız': ['дилеров продали меньше вас', 'of dealers sold less than you'],
  'Siz': ['Вы', 'You'],
  'Ortalama': ['Среднее', 'Average'],
  '{n} aktiv diler əsasında': ['На основе {n} активных дилеров', 'Based on {n} active dealers'],
  // waitlist
  'Əlavə edildi. Model free stock-da görünəndə SMS alacaqsınız.': ['Добавлено. Когда модель появится во free stock, придёт SMS.', 'Added. You will get an SMS when the model appears in free stock.'],
  'İstədiyiniz model sizin üçün açıq bölmədə free stock-a düşəndə SMS və elan alacaqsınız. Hər maşın barədə bir dəfə xəbər verilir.': ['Когда нужная модель появится во free stock в открытом для вас разделе, вы получите SMS и объявление. О каждой машине сообщается один раз.', 'When the model you want appears in free stock in a section open to you, you get an SMS and an announcement. Each car is reported once.'],
  'İstənilən komplektasiya': ['Любая комплектация', 'Any trim'],
  'istənilən komplektasiya': ['любая комплектация', 'any trim'],
  'Əlavə et': ['Добавить', 'Add'],
  'Siyahı boşdur': ['Список пуст', 'The list is empty'],
  '{d} əlavə edilib': ['добавлено {d}', 'added {d}'],
  ' · {n} maşın tapılıb': [' · найдено машин: {n}', ' · {n} cars found'],
  // password
  'Parollar eyni deyil': ['Пароли не совпадают', 'Passwords do not match'],
  'Parolunuz dəyişdirildi. Digər cihazlardakı sessiyalar bağlandı.': ['Пароль изменён. Сессии на других устройствах закрыты.', 'Password changed. Sessions on other devices were closed.'],
  'Cari parol': ['Текущий пароль', 'Current password'],
  'Yeni parol': ['Новый пароль', 'New password'],
  'Yeni parolu təkrarlayın': ['Повторите новый пароль', 'Repeat the new password'],
  'Ən azı 10 simvol': ['Не менее 10 символов', 'At least 10 characters'],
  'Böyük və kiçik hərf': ['Заглавные и строчные буквы', 'Upper and lower case letters'],
  'Rəqəm': ['Цифра', 'A digit'],
  'Xüsusi simvol (!#@…)': ['Спецсимвол (!#@…)', 'A special character (!#@…)'],
  'VÖEN-i ehtiva etməsin': ['Не должен содержать VÖEN', 'Must not contain the VÖEN'],
  // sign-in
  'Diler girişi': ['Вход для дилеров', 'Dealer sign-in'],
  'Group Motors free stock portalı': ['Портал free stock Group Motors', 'Group Motors free stock portal'],
  'VÖEN': ['VÖEN (ИНН)', 'VÖEN (tax ID)'],
  '10 rəqəm': ['10 цифр', '10 digits'],
  'Parol': ['Пароль', 'Password'],
  'Yoxlanılır…': ['Проверка…', 'Checking…'],
  'Davam et': ['Продолжить', 'Continue'],
  'Parolu unutmusunuz? Account menecerinizə müraciət edin, o sizə yeni birdəfəlik parol verəcək.': ['Забыли пароль? Обратитесь к аккаунт-менеджеру, он выдаст новый одноразовый пароль.', 'Forgot your password? Ask your account manager for a new one-time password.'],
  'SMS təsdiqi': ['Подтверждение по SMS', 'SMS verification'],
  '6 rəqəmli kod bu nömrəyə göndərildi:': ['6-значный код отправлен на номер:', 'A 6-digit code was sent to:'],
  'SMS kodu': ['Код из SMS', 'SMS code'],
  'Kod {t} ərzində etibarlıdır': ['Код действует {t}', 'Code valid for {t}'],
  'Kodun vaxtı bitib': ['Срок действия кода истёк', 'The code has expired'],
  'Yenidən göndər ({n} san)': ['Отправить снова ({n} с)', 'Resend ({n}s)'],
  'Yenidən göndər': ['Отправить снова', 'Resend'],
  'Təsdiqlə': ['Подтвердить', 'Confirm'],
  'Geri': ['Назад', 'Back'],
  'Yeni parol təyin edin': ['Задайте новый пароль', 'Set a new password'],
  'Bu ilk girişinizdir. Birdəfəlik parol artıq etibarsızdır, öz parolunuzu yaradın.': ['Это ваш первый вход. Одноразовый пароль больше не действует, создайте свой.', 'This is your first sign-in. The one-time password no longer works, so create your own.'],
  'Parolu təkrarlayın': ['Повторите пароль', 'Repeat the password'],
  'Parolu saxla və daxil ol': ['Сохранить пароль и войти', 'Save password and sign in'],
  // offer
  'Təklif açılmadı': ['Не удалось открыть предложение', 'The offer could not be opened'],
  'Təklif': ['Предложение', 'Offer'],
  'Müştəri təklifi': ['Предложение клиенту', 'Customer offer'],
  'Sahələri doldurun və "Çap et / PDF" düyməsini basın. Çap pəncərəsində "PDF kimi yadda saxla" seçin. Promo qiymətləri təklifdə görünmür.': ['Заполните поля и нажмите «Печать / PDF». В окне печати выберите «Сохранить как PDF». Промо-цены в предложении не показываются.', 'Fill in the fields and press "Print / PDF". In the print window choose "Save as PDF". Promo prices never appear on the offer.'],
  'Müştərinin adı': ['Имя клиента', 'Customer name'],
  'məs. Əli Məmmədov': ['напр. Али Мамедов', 'e.g. Ali Mammadov'],
  'Təklif qiyməti, ₼': ['Цена предложения, ₼', 'Offer price, ₼'],
  'Etibarlıdır, gün': ['Действует, дней', 'Valid for, days'],
  'Əlavə qeyd': ['Примечание', 'Note'],
  'məs. Qeydiyyat və sığorta daxildir': ['напр. Регистрация и страховка включены', 'e.g. Registration and insurance included'],
  'Çap et / PDF': ['Печать / PDF', 'Print / PDF'],
  'Kommersiya təklifi': ['Коммерческое предложение', 'Commercial offer'],
  'Hörmətli {name},': ['Уважаемый(ая) {name},', 'Dear {name},'],
  'Sizə aşağıdakı avtomobili təklif edirik.': ['Предлагаем вам следующий автомобиль.', 'We are pleased to offer you the following car.'],
  'İstehsal ili': ['Год выпуска', 'Year'],
  'Təklif {d} tarixinədək etibarlıdır və avtomobilin mövcudluğundan asılıdır.': ['Предложение действительно до {d} и зависит от наличия автомобиля.', 'This offer is valid until {d}, subject to availability.'],
  'Rəsmi Group Motors dileri': ['Официальный дилер Group Motors', 'Official Group Motors dealer'],
  // time
  'vaxtı bitib': ['время истекло', 'expired'],
  '{h} saat {m} dəq': ['{h} ч {m} мин', '{h} h {m} min'],
  // colours
  'Ağ': ['Белый', 'White'], 'Qara': ['Чёрный', 'Black'], 'Boz': ['Серый', 'Grey'], 'Gümüşü': ['Серебристый', 'Silver'],
  'Mavi': ['Синий', 'Blue'], 'Qırmızı': ['Красный', 'Red'], 'Yaşıl': ['Зелёный', 'Green'], 'Bej': ['Бежевый', 'Beige'],
  'Qəhvəyi': ['Коричневый', 'Brown'], 'Göy': ['Голубой', 'Light blue'], 'Sarı': ['Жёлтый', 'Yellow'], 'Narıncı': ['Оранжевый', 'Orange'],
  // server messages
  'VÖEN və ya parol yanlışdır': ['Неверный VÖEN или пароль', 'Wrong VÖEN or password'],
  'Hesabınıza başqa cihazdan daxil olundu, bu sessiya bağlandı. Eyni anda yalnız bir aktiv sessiya ola bilər.': ['В ваш аккаунт вошли с другого устройства, эта сессия закрыта. Одновременно может быть только одна активная сессия.', 'Your account was signed in on another device, so this session was closed. Only one active session is allowed at a time.'],
  'Artıq növbədəsiniz': ['Вы уже в очереди', 'You are already in the queue'],
  'Birdəfəlik parolun vaxtı bitib. Account menecerinizdən yenisini istəyin.': ['Срок одноразового пароля истёк. Попросите новый у аккаунт-менеджера.', 'The one-time password has expired. Ask your account manager for a new one.'],
  'Bu bölmə sizin üçün hələ kilidlidir': ['Этот раздел для вас пока закрыт', 'This section is still locked for you'],
  'Bu maşın artıq rezerv olunub': ['Эта машина уже зарезервирована', 'This car is already reserved'],
  'Bu maşın artıq sizin rezervinizdədir': ['Эта машина уже в вашем резерве', 'This car is already reserved by you'],
  'Bu maşın free stock-da deyil': ['Этой машины нет во free stock', 'This car is not in free stock'],
  'Bu maşın üçün növbə doludur': ['Очередь на эту машину заполнена', 'The queue for this car is full'],
  'Bu model artıq siyahınızdadır': ['Эта модель уже в вашем списке', 'This model is already on your list'],
  'Cari parol yanlışdır': ['Неверный текущий пароль', 'The current password is wrong'],
  'Giriş sessiyası bitib, yenidən daxil olun': ['Сессия входа истекла, войдите снова', 'The sign-in session has expired, please sign in again'],
  'Giriş sessiyası tapılmadı, yenidən daxil olun': ['Сессия входа не найдена, войдите снова', 'Sign-in session not found, please sign in again'],
  'Hesabınız bloklanıb. Ətraflı məlumat üçün account menecerinizlə əlaqə saxlayın.': ['Ваш аккаунт заблокирован. Обратитесь к аккаунт-менеджеру.', 'Your account is blocked. Please contact your account manager.'],
  'Kod 3 dəfə yanlış daxil edildi. Yenidən daxil olun.': ['Код введён неверно 3 раза. Войдите снова.', 'The code was wrong 3 times. Please sign in again.'],
  'Kod limiti doldu, yenidən daxil olun': ['Лимит кодов исчерпан, войдите снова', 'Code limit reached, please sign in again'],
  'Kodun vaxtı bitib. Yeni kod istəyin.': ['Срок кода истёк. Запросите новый.', 'The code has expired. Request a new one.'],
  'Marka dəstəklənmir': ['Марка не поддерживается', 'Brand not supported'],
  'Maşın rezervdə deyil, birbaşa rezerv edə bilərsiniz': ['Машина не в резерве, её можно зарезервировать сразу', 'The car is not reserved, you can reserve it directly'],
  'Maşın tapılmadı': ['Машина не найдена', 'Car not found'],
  'Rezerv artıq aktiv deyil': ['Резерв уже неактивен', 'The reservation is no longer active'],
  'Rezerv tapılmadı': ['Резерв не найден', 'Reservation not found'],
  'Sessiya bitib, yenidən daxil olun': ['Сессия истекла, войдите снова', 'Your session has ended, please sign in again'],
  'Uzatma hər rezerv üçün yalnız bir dəfə istənə bilər': ['Продление можно запросить только один раз для каждого резерва', 'An extension can be requested only once per reservation'],
  'Yeni kod üçün bir az gözləyin': ['Подождите немного перед новым кодом', 'Please wait a moment before requesting a new code'],
  'Yeni parol köhnəsi ilə eyni ola bilməz': ['Новый пароль не может совпадать со старым', 'The new password cannot be the same as the old one'],
  'Çoxlu uğursuz cəhd. Hesab müvəqqəti bloklanıb, bir az sonra yenidən cəhd edin.': ['Слишком много неудачных попыток. Аккаунт временно заблокирован, попробуйте позже.', 'Too many failed attempts. The account is temporarily locked, try again later.'],
  'Parol tələblərə cavab vermir': ['Пароль не соответствует требованиям', 'The password does not meet the requirements'],
  'Məlumatlar düzgün deyil': ['Неверные данные', 'Invalid data'],
  'CSRF yoxlaması uğursuz oldu': ['Проверка CSRF не пройдена', 'CSRF check failed'],
  'Xəta baş verdi': ['Произошла ошибка', 'Something went wrong'],
  'Bu əməliyyat üçün icazəniz yoxdur': ['Нет прав на это действие', 'You are not allowed to do this'],
};
