/** Brands Group Motors sells through Free Stock. Excel rows with any other brand are rejected. */
export const BRANDS = ['Toyota', 'Mazda', 'Mitsubishi', 'BYD'] as const;
export type BrandName = (typeof BRANDS)[number];

const ALIASES: Record<string, BrandName> = {
  toyota: 'Toyota', tayota: 'Toyota', toyata: 'Toyota',
  mazda: 'Mazda',
  mitsubishi: 'Mitsubishi', mitsubisi: 'Mitsubishi', mitsibishi: 'Mitsubishi', mitsubishi_motors: 'Mitsubishi', 'mitsubishi motors': 'Mitsubishi',
  byd: 'BYD', 'byd auto': 'BYD',
};

/** Maps spelling variants ("TOYOTA", "Mitsubishi Motors") to the canonical brand, or null. */
export function canonicalBrand(raw: string): BrandName | null {
  const k = raw.replace(/İ/g, 'i').toLowerCase().replace(/ı/g, 'i').replace(/\s+/g, ' ').trim();
  return ALIASES[k] ?? null;
}
