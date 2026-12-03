import { t } from './i18n';

export type TierId = 90 | 70 | 50 | 30;
export interface Progress { open: Record<TierId, boolean>; counts: { from90: number; from70: number; from50: number }; highestOpen: TierId }
export interface OpenCar { id: string; brand: string; model: string; trim: string; year: number; color: string; mileageKm: number; location?: string; condition?: string; vinTail: string; age: number; price: number; promo1Price: number; promo2Price: number; previousPromo2Price: number | null; status: 'AVAILABLE' | 'RESERVED' | 'RESERVED_BY_ME'; reservationExpiresAt?: string; photoUrl: string | null; photoUrls?: string[]; photoCredit?: string | null; favorite: boolean; isNew: boolean; priceDroppedSinceVisit: boolean; queue?: { length: number; position: number | null } }
export interface LockedCar { brand: string; model: string; trim: string; year: number; color: string; age: number; locked: true; photoUrl: string | null; photoUrls?: string[] }
export interface TierBlock { id: TierId; minAge: number; maxAge: number | null; unlock: { count: number; fromAge: number } | null; open: boolean; cars: (OpenCar | LockedCar)[] }
export interface Catalog {
  dealer: { id: string; name: string }; credit: { url: string; partner: string } | null; period: string; progress: Progress; monthSales: number;
  nextUnlock: { tier: TierId; fromAge: number; need: number; have: number; remaining: number } | null;
  target: number | null; favorites: number; waitlist: number; queued: number; maxQueue: number; lastVisit: string | null;
  limits: { max: number; hours: number; restricted: boolean; failed: number; conversion: number | null; windowDays: number };
  savedSearches: SavedSearch[];
  reservations: { active: number; max: number; hours: number; items: { id: string; carId: string; model: string; expiresAt: string; extensionRequested: boolean; extended: boolean }[] };
  tiers: TierBlock[]; unreadAnnouncements: number;
}
export type Permission = 'DEALERS_MANAGE' | 'DEALERS_BLOCK' | 'RESERVATIONS_DECIDE' | 'STOCK_IMPORT' | 'USERS_MANAGE' | 'NETWORK_MANAGE' | 'AUDIT_VIEW' | 'ANNOUNCEMENTS_SEND' | 'COST_VIEW' | 'REPORTS_VIEW' | 'PRICE_APPROVE';
export interface AdminMe { id: string; name: string; email: string; role: 'ACCOUNT_MANAGER' | 'SUPER_ADMIN'; permissions: Permission[]; hasPassword?: boolean; mustChangePassword?: boolean }
export const PERMISSIONS: { id: Permission; label: string; hint: string }[] = [
  { id: 'RESERVATIONS_DECIDE', label: 'Rezervləri təsdiq / rədd etmək', hint: 'Satışı təsdiqləyir, bölmələrin açılmasına təsir edir' },
  { id: 'DEALERS_MANAGE', label: 'Dilerləri idarə etmək', hint: 'Qeydiyyat, məlumat dəyişikliyi, parol sıfırlama' },
  { id: 'DEALERS_BLOCK', label: 'Dilerləri bloklamaq', hint: 'Girişi dayandırır, rezervləri ləğv edir' },
  { id: 'STOCK_IMPORT', label: 'Stok yükləmək (Excel)', hint: 'Gündəlik yükləmə. Tam yükləmə yalnız super admin' },
  { id: 'USERS_MANAGE', label: 'İstifadəçiləri idarə etmək', hint: 'Yeni admin istifadəçisi və icazələr' },
  { id: 'NETWORK_MANAGE', label: 'IP ağ siyahısı', hint: 'Admin panelinə hansı şəbəkədən girmək olar' },
  { id: 'ANNOUNCEMENTS_SEND', label: 'Elan göndərmək', hint: 'Dilerlərə bildiriş və SMS' },
  { id: 'COST_VIEW', label: 'Maya dəyərini görmək (Promo 3)', hint: 'Maya + landed cost qiyməti. Məxfi məlumat' },
  { id: 'PRICE_APPROVE', label: 'Maya altı qiyməti təsdiqləmək', hint: 'Promo 2-ni maya dəyərindən aşağı salan dəyişikliyi ikinci şəxs kimi təsdiqləyir' },
  { id: 'REPORTS_VIEW', label: 'Analitika və hesabatlar', hint: 'Satışlar, diler davranışı, Excel çıxarışı' },
  { id: 'AUDIT_VIEW', label: 'Audit jurnalına baxmaq', hint: 'Bütün giriş və əməliyyatlar' },
];
export const TIER_LABEL: Record<TierId, string> = { 90: '90+ gün', 70: '70–90 gün', 50: '50–70 gün', 30: '30–50 gün' };
export const unlockText = (u: { count: number; fromAge: number } | null) => (u ? t('Bu ay {a}+ gündən {n} maşın sat', { a: u.fromAge, n: u.count }) : t('Bütün dilerlər üçün həmişə açıqdır'));
/** Tier label in the dealer's language (the admin panel always gets Azerbaijani). */
export const tierLabel = (id: TierId) => t(TIER_LABEL[id]);

export interface Filters { q?: string; brand?: string; model?: string; yearFrom?: number; yearTo?: number; color?: string; priceMin?: number; priceMax?: number; discounted?: boolean; onlyNew?: boolean; onlyFav?: boolean; sort?: 'age' | 'price_asc' | 'price_desc' | 'discount' | 'newest' }
export interface SavedSearch { name: string; filters: Filters }
