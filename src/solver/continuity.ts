import { addDays, daysAgo, isSameWeek } from './date.js';
import type { DayAssignment, DayISO, DayStaffing, Id, SolverSettings } from './types.js';

/**
 * Continuity scoring.
 *
 * The whole system rests on one question: how strong is the existing relationship
 * between this person and this patient? We answer it with a recency-weighted count of
 * shared days. A day shared yesterday is worth nearly a full point; one shared a
 * half-life ago is worth half; one shared a month ago is worth almost nothing. That
 * decay is what lets the schedule move on naturally as people rotate off, without
 * anyone having to prune old history by hand.
 */

const SEP = '::';

function key(a: Id, b: Id): string {
  return a + SEP + b;
}

function push(map: Map<string, DayISO[]>, k: string, day: DayISO): void {
  const existing = map.get(k);
  if (existing) existing.push(day);
  else map.set(k, [day]);
}

/** Prior days a person carried a patient, newest first. Built once, queried many times. */
export class ContinuityIndex {
  private readonly internDays = new Map<string, DayISO[]>();
  private readonly attendingDays = new Map<string, DayISO[]>();
  private readonly teamDays = new Map<string, DayISO[]>();
  private readonly personTeamDays = new Map<string, DayISO[]>();
  private readonly patientDays = new Map<Id, DayISO[]>();
  private readonly internByPatientDay = new Map<string, Id>();

  constructor(history: DayAssignment[], staffHistory: DayStaffing[] = []) {
    for (const row of history) {
      if (row.internId) {
        push(this.internDays, key(row.internId, row.patientId), row.date);
        push(this.patientDays, row.patientId, row.date);
        this.internByPatientDay.set(key(row.patientId, row.date), row.internId);
      }
      if (row.attendingId) push(this.attendingDays, key(row.attendingId, row.patientId), row.date);
      push(this.teamDays, key(row.teamId, row.patientId), row.date);
    }
    for (const row of staffHistory) {
      push(this.personTeamDays, key(row.personId, row.teamId), row.date);
    }
    const all = [this.internDays, this.attendingDays, this.teamDays, this.personTeamDays];
    for (const map of all) {
      for (const days of map.values()) days.sort(newestFirst);
    }
    for (const days of this.patientDays.values()) days.sort(newestFirst);
  }

  internWithPatient(internId: Id, patientId: Id): DayISO[] {
    return this.internDays.get(key(internId, patientId)) ?? [];
  }

  attendingWithPatient(attendingId: Id, patientId: Id): DayISO[] {
    return this.attendingDays.get(key(attendingId, patientId)) ?? [];
  }

  teamWithPatient(teamId: Id, patientId: Id): DayISO[] {
    return this.teamDays.get(key(teamId, patientId)) ?? [];
  }

  personOnTeam(personId: Id, teamId: Id): DayISO[] {
    return this.personTeamDays.get(key(personId, teamId)) ?? [];
  }

  /** Recency-weighted strength of an intern-patient relationship as of a given day. */
  internScore(internId: Id, patientId: Id, asOf: DayISO, settings: SolverSettings): number {
    return score(this.internWithPatient(internId, patientId), asOf, settings);
  }

  attendingScore(attendingId: Id, patientId: Id, asOf: DayISO, settings: SolverSettings): number {
    return score(this.attendingWithPatient(attendingId, patientId), asOf, settings);
  }

  teamScore(teamId: Id, patientId: Id, asOf: DayISO, settings: SolverSettings): number {
    return score(this.teamWithPatient(teamId, patientId), asOf, settings);
  }

  /**
   * How strongly a person is already anchored to a team this week. Attendings and
   * interns normally hold one team Monday to Friday, so a placement that matches the
   * week so far should be hard to dislodge.
   */
  weeklyStickiness(personId: Id, teamId: Id, asOf: DayISO): number {
    const yesterday = addDays(asOf, -1);
    let daysThisWeek = 0;
    let workedYesterday = false;
    for (const day of this.personOnTeam(personId, teamId)) {
      if (daysAgo(day, asOf) <= 0) continue;
      if (isSameWeek(day, asOf)) daysThisWeek += 1;
      if (day === yesterday) workedYesterday = true;
    }
    return daysThisWeek + (workedYesterday ? 1 : 0);
  }

  /**
   * Who carried this patient on a given day, whoever that was.
   *
   * Deliberately not filtered by who is working today: to explain a change we have to
   * be able to say "was with Bell, who is off" rather than silently reporting no prior
   * intern at all.
   */
  internOnDay(patientId: Id, day: DayISO): Id | undefined {
    return this.internByPatientDay.get(key(patientId, day));
  }

  /** Yesterday's intern for a patient, if any — the pairing a handoff would break. */
  internYesterday(patientId: Id, asOf: DayISO): Id | undefined {
    return this.internOnDay(patientId, addDays(asOf, -1));
  }

  /** Most recent team a patient was on strictly before `asOf`. */
  lastTeam(patientId: Id, asOf: DayISO, teamIds: Iterable<Id>): Id | undefined {
    let best: Id | undefined;
    let bestDay: DayISO | undefined;
    for (const teamId of teamIds) {
      for (const day of this.teamWithPatient(teamId, patientId)) {
        if (daysAgo(day, asOf) <= 0) continue;
        if (bestDay === undefined || day > bestDay) {
          bestDay = day;
          best = teamId;
        }
        break; // days are sorted newest first, so the first past day is the latest one
      }
    }
    return best;
  }

  /** Raw count of prior shared days, for the human-readable "4 of the last 5 days". */
  countInternDays(internId: Id, patientId: Id, asOf: DayISO): number {
    return this.internWithPatient(internId, patientId).filter((d) => daysAgo(d, asOf) > 0).length;
  }

  /** True when no intern has carried this patient on any prior day. */
  isNewPatient(patientId: Id, asOf: DayISO): boolean {
    const days = this.patientDays.get(patientId);
    if (!days) return true;
    return !days.some((d) => daysAgo(d, asOf) > 0);
  }
}

/**
 * score = sum of 0.5 ^ (daysAgo / halfLife), plus a flat bonus if the pairing held
 * yesterday.
 *
 * The yesterday bonus is separate from the decay on purpose. Decay alone treats
 * "yesterday" and "two days ago" as nearly identical, but clinically they are not —
 * the handoff we most want to avoid is the one that happens overnight.
 */
export function score(days: DayISO[], asOf: DayISO, settings: SolverSettings): number {
  const yesterday = addDays(asOf, -1);
  let total = 0;
  let heldYesterday = false;

  for (const day of days) {
    const ago = daysAgo(day, asOf);
    if (ago <= 0) continue; // today and the future are not evidence
    total += Math.pow(0.5, ago / settings.halfLifeDays);
    if (day === yesterday) heldYesterday = true;
  }

  if (heldYesterday) total += settings.yesterdayBonus;
  return total;
}

function newestFirst(a: DayISO, b: DayISO): number {
  return a < b ? 1 : a > b ? -1 : 0;
}
