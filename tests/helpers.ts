import { addDays } from '../src/solver/date.js';
import type {
  DayAssignment,
  DayISO,
  DayStaffing,
  Patient,
  Person,
  Team,
} from '../src/solver/types.js';

export const TODAY: DayISO = '2026-08-17';

export function team(id: string): Team {
  return { id, name: id.toUpperCase(), color: '#000000' };
}

export function intern(id: string): Person {
  return { id, name: id, role: 'INTERN' };
}

export function attending(id: string): Person {
  return { id, name: id, role: 'ATTENDING' };
}

export function patient(id: string, admittedDaysAgo = 30): Patient {
  return { id, room: id, admittedOn: addDays(TODAY, -admittedDaysAgo) };
}

/**
 * Builds `days` days of history ending yesterday, in which `internId` carried
 * `patientId` on `teamId` every day.
 */
export function historyFor(
  patientId: string,
  internId: string,
  teamId: string,
  days: number,
  attendingId?: string,
  today: DayISO = TODAY,
): DayAssignment[] {
  const rows: DayAssignment[] = [];
  for (let d = 1; d <= days; d += 1) {
    const row: DayAssignment = { date: addDays(today, -d), patientId, teamId, internId };
    if (attendingId) row.attendingId = attendingId;
    rows.push(row);
  }
  return rows;
}

export function staffingFor(
  personId: string,
  teamId: string,
  days: number,
  role: 'INTERN' | 'ATTENDING' = 'INTERN',
  today: DayISO = TODAY,
): DayStaffing[] {
  const rows: DayStaffing[] = [];
  for (let d = 1; d <= days; d += 1) {
    rows.push({ date: addDays(today, -d), teamId, personId, role });
  }
  return rows;
}
