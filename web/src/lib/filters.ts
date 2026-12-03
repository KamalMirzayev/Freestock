import { Filters, LockedCar, OpenCar } from './types';

type AnyCar = OpenCar | LockedCar;
const isOpen = (c: AnyCar): c is OpenCar => !('locked' in c);

/** Applies catalogue filters. Locked cars carry no price, so price-based filters leave them out. */
export function applyFilters(cars: AnyCar[], f: Filters): AnyCar[] {
  const q = f.q?.trim().toLowerCase();
  const priceBased = f.priceMin !== undefined || f.priceMax !== undefined || f.discounted || f.onlyFav || f.onlyNew;
  const out = cars.filter((c) => {
    if (q && !`${c.brand} ${c.model} ${c.trim}`.toLowerCase().includes(q)) return false;
    if (f.brand && c.brand !== f.brand) return false;
    if (f.model && c.model !== f.model) return false;
    if (f.color && c.color !== f.color) return false;
    if (f.yearFrom && c.year < f.yearFrom) return false;
    if (f.yearTo && c.year > f.yearTo) return false;
    if (!isOpen(c)) return !priceBased;
    if (f.priceMin !== undefined && c.promo2Price < f.priceMin) return false;
    if (f.priceMax !== undefined && c.promo2Price > f.priceMax) return false;
    if (f.discounted && !c.previousPromo2Price) return false;
    if (f.onlyFav && !c.favorite) return false;
    if (f.onlyNew && !c.isNew && !c.priceDroppedSinceVisit) return false;
    return true;
  });
  const price = (c: AnyCar) => (isOpen(c) ? c.promo2Price : Infinity);
  const discount = (c: AnyCar) => (isOpen(c) && c.previousPromo2Price ? c.previousPromo2Price - c.promo2Price : 0);
  switch (f.sort) {
    case 'price_asc': return out.sort((a, b) => price(a) - price(b));
    case 'price_desc': return out.sort((a, b) => (isOpen(b) ? b.promo2Price : -1) - (isOpen(a) ? a.promo2Price : -1));
    case 'discount': return out.sort((a, b) => discount(b) - discount(a));
    case 'newest': return out.sort((a, b) => Number(isOpen(b) && b.isNew) - Number(isOpen(a) && a.isNew) || a.age - b.age);
    default: return out.sort((a, b) => b.age - a.age);
  }
}

/** Number of active filters besides the text search and sort, for the "more filters" badge. */
export const activeCount = (f: Filters) => (['brand', 'model', 'color', 'yearFrom', 'yearTo', 'priceMin', 'priceMax', 'discounted', 'onlyNew', 'onlyFav'] as const).filter((k) => f[k] !== undefined && f[k] !== '' && f[k] !== false).length;
