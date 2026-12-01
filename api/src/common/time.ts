export const TZ = 'Asia/Baku';
const DAY = 86_400_000;

/** Calendar date (YYYY-MM-DD) of an instant in Asia/Baku. */
export function bakuDate(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/** Sales period key (YYYY-MM) in Asia/Baku. */
export function periodOf(d: Date): string {
  return bakuDate(d).slice(0, 7);
}

/** Whole days a car has been in stock, counted by Baku calendar days. arrivalDate is a DATE (UTC midnight). */
export function ageInDays(arrivalDate: Date, now: Date = new Date()): number {
  const today = Date.parse(bakuDate(now) + 'T00:00:00Z');
  const arrival = Date.parse(arrivalDate.toISOString().slice(0, 10) + 'T00:00:00Z');
  return Math.max(0, Math.floor((today - arrival) / DAY));
}

/** Latest arrival date (YYYY-MM-DD) for a car to be at least `age` days old today. */
export function arrivalCutoff(age: number, now: Date = new Date()): Date {
  const today = Date.parse(bakuDate(now) + 'T00:00:00Z');
  return new Date(today - age * DAY);
}
