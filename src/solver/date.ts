import type { DayISO } from './types.js';

/**
 * Date-only helpers. Everything goes through UTC so that a user in any timezone —
 * or a server that has drifted — can never shift a day boundary and silently
 * reassign a patient.
 */

const MS_PER_DAY = 86_400_000;

export function toUTC(day: DayISO): number {
  const parts = day.split('-');
  if (parts.length !== 3) throw new Error(`Invalid DayISO: ${day}`);
  const [y, m, d] = parts.map(Number) as [number, number, number];
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    throw new Error(`Invalid DayISO: ${day}`);
  }
  return Date.UTC(y, m - 1, d);
}

export function fromUTC(ms: number): DayISO {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(day: DayISO, delta: number): DayISO {
  return fromUTC(toUTC(day) + delta * MS_PER_DAY);
}

/** Whole days from `from` to `to`. Positive when `to` is later. */
export function daysBetween(from: DayISO, to: DayISO): number {
  return Math.round((toUTC(to) - toUTC(from)) / MS_PER_DAY);
}

/** How many days before `asOf` the day `day` falls. Positive means in the past. */
export function daysAgo(day: DayISO, asOf: DayISO): number {
  return daysBetween(day, asOf);
}

/** Monday-anchored week start, so "this week" means the same thing to everyone. */
export function weekStart(day: DayISO): DayISO {
  const dow = new Date(toUTC(day)).getUTCDay(); // 0 = Sunday
  const backToMonday = (dow + 6) % 7;
  return addDays(day, -backToMonday);
}

export function isSameWeek(a: DayISO, b: DayISO): boolean {
  return weekStart(a) === weekStart(b);
}

/** True when the patient is on the census on `day`. */
export function isActiveOn(
  patient: { admittedOn: DayISO; dischargedOn?: DayISO },
  day: DayISO,
): boolean {
  if (daysBetween(patient.admittedOn, day) < 0) return false;
  if (patient.dischargedOn && daysBetween(patient.dischargedOn, day) <= 0) return false;
  return true;
}
