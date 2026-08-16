/**
 * Domain types for the assignment engine.
 *
 * NOTE ON PATIENT DATA: a Patient carries a room number and an optional short
 * operational tag ("obs", "tele", "iso") and nothing else. There is deliberately no
 * field for a name, MRN, date of birth, diagnosis, or free text. The absence of those
 * fields is the mechanism that keeps protected health information out of this system —
 * do not add one.
 */

/** A calendar day as "YYYY-MM-DD". All dates in this system are date-only, never instants. */
export type DayISO = string;

export type Id = string;

export type Role = 'ATTENDING' | 'INTERN';

export interface Team {
  id: Id;
  name: string;
  /** Hex color used consistently for this team across board, history and printout. */
  color: string;
}

export interface Person {
  id: Id;
  name: string;
  role: Role;
}

export interface Patient {
  id: Id;
  /** Room number — the only identifier this system stores. */
  room: string;
  /** Optional short operational tag, e.g. "obs". Never clinical detail. */
  tag?: string;
  admittedOn: DayISO;
  dischargedOn?: DayISO;
}

/** One patient's placement on one day. The full set of these rows is the entire history. */
export interface DayAssignment {
  date: DayISO;
  patientId: Id;
  teamId: Id;
  attendingId?: Id;
  internId?: Id;
}

/** Who was working on which team on a given day. */
export interface DayStaffing {
  date: DayISO;
  teamId: Id;
  personId: Id;
  role: Role;
}

export interface SolverSettings {
  /** Days after which a shared day counts half as much. Lower = shorter memory. */
  halfLifeDays: number;
  /** Flat bonus when the pairing was active yesterday — avoiding day-to-day handoffs. */
  yesterdayBonus: number;
  /** Patients per intern before the surcharge starts. null = derive from today's census. */
  targetPerIntern: number | null;
  /**
   * Surcharge for each patient beyond target, in continuity-points. Must be
   * non-decreasing so the cost curve stays convex and min-cost flow remains exact.
   * The last entry repeats for any further overage.
   */
  overageTiers: number[];
  /** Weight on holding the same team as earlier in the week. */
  weeklyStickiness: number;
  /** Weight pulling each team's intern count toward its share of the census. */
  teamBalanceWeight: number;
}

export interface SolveInput {
  date: DayISO;
  /** Teams running today. */
  teams: Team[];
  /** Attendings present today. Anyone absent is simply left out. */
  attendings: Person[];
  /** Interns present today. Anyone absent is simply left out. */
  interns: Person[];
  /** Active census for the day. */
  patients: Patient[];
  /** Every prior day's assignments. Continuity is derived entirely from this. */
  history: DayAssignment[];
  /** Every prior day's staffing. Weekly stickiness is derived from this. */
  staffHistory: DayStaffing[];
  settings: SolverSettings;
  /** Manual pins: patient -> team. Overrides the solver for those patients. */
  lockedTeamByPatient?: Record<Id, Id>;
  /** Manual pins: patient -> intern. Overrides the solver for those patients. */
  lockedInternByPatient?: Record<Id, Id>;
}

/** Why a given patient landed with a given intern — surfaced on the card in the UI. */
export interface Rationale {
  patientId: Id;
  internId?: Id;
  attendingId?: Id;
  /** Raw count of prior days this intern carried this patient. */
  daysWithIntern: number;
  /** Recency-weighted continuity score for the chosen intern. */
  score: number;
  /** True when nobody has carried this patient before. */
  isNewPatient: boolean;
  /** True when the intern changed from the previous day. */
  changedIntern: boolean;
  /** Whoever carried this patient yesterday, working today or not. */
  previousInternId?: Id;
  /** True when yesterday's intern is not working today, which forces the change. */
  previousInternAway: boolean;
  /** True when this placement was pinned by a human rather than solved. */
  pinned: boolean;
}

export interface LoadEntry {
  personId: Id;
  teamId: Id;
  load: number;
  /**
   * The day's fair share — total census divided across everyone working. This is what
   * gets flagged in the UI, because it answers the question people actually ask: is my
   * list bigger than it ought to be today?
   */
  target: number;
  /**
   * The share within this person's own team, which is what the solver's soft cap
   * actually aimed at. It differs from `target` when a team is short-staffed, and the
   * gap between the two is the honest signal that the problem is staffing rather than
   * the assignment.
   */
  teamTarget: number;
  overBy: number;
}

export interface SolveMetrics {
  /** Sum of continuity scores across all chosen patient-intern pairs. Higher is better. */
  totalContinuity: number;
  /** Patients whose intern changed even though yesterday's intern is working today. */
  handoffsBroken: number;
  /** Patients who kept yesterday's intern. */
  pairingsPreserved: number;
  /** Highest intern load minus lowest. Lower is more even. */
  loadSpread: number;
  /** Interns carrying more than target. */
  overTarget: LoadEntry[];
  loads: LoadEntry[];
}

export interface SolveResult {
  date: DayISO;
  assignments: DayAssignment[];
  staffing: DayStaffing[];
  teamOfPatient: Record<Id, Id>;
  internOfPatient: Record<Id, Id>;
  attendingOfTeam: Record<Id, Id>;
  internsOfTeam: Record<Id, Id[]>;
  rationale: Record<Id, Rationale>;
  metrics: SolveMetrics;
}

/** One of the three options presented side by side each morning. */
export interface Proposal {
  key: 'continuity' | 'balanced' | 'even';
  label: string;
  blurb: string;
  result: SolveResult;
}
