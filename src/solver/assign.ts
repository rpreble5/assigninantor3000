import { ContinuityIndex } from './continuity.js';
import { addSoftCapacity, MinCostFlow, toCost } from './mincostflow.js';
import type {
  DayAssignment,
  DayStaffing,
  Id,
  LoadEntry,
  Person,
  Rationale,
  SolveInput,
  SolveMetrics,
  SolverSettings,
  SolveResult,
} from './types.js';

/**
 * The assignment engine.
 *
 * Four stages, each an optimal min-cost matching over its own cost matrix:
 *
 *   1. patients   -> teams      (established patients stay put; new ones fill gaps)
 *   2. attendings -> teams      (continuity with the census, plus weekly stickiness)
 *   3. interns    -> teams      (same, plus balance against each team's size)
 *   4. patients   -> interns    within a team only, with a soft per-intern cap
 *
 * Solving in stages rather than all at once is a deliberate simplification: it mirrors
 * how the team is actually organised, and it keeps each step explainable. A single
 * global optimisation would be marginally better on paper and far harder to answer
 * "why did I get this list?" about.
 */

export const DEFAULT_SETTINGS: SolverSettings = {
  halfLifeDays: 7,
  yesterdayBonus: 0.75,
  targetPerIntern: null,
  overageTiers: [0.6, 1.2, 2.4, 4.8, 9.6],
  weeklyStickiness: 2,
  teamBalanceWeight: 3,
};

/** How much a patient resists leaving the team they were on yesterday. */
const TEAM_INERTIA = 10;

/** Team census overage is penalised gently — patients should rarely change team. */
const TEAM_OVERAGE_TIERS = [0.5, 1, 2, 4, 8, 16, 32];

/**
 * Multiplier on slots a team needs to keep its interns at or under the day's average
 * load. Large enough that staffing levels follow workload and continuity only decides
 * who fills each slot, never how many a team gets.
 */
const REQUIRED_SLOT_WEIGHT = 100;

export function solveDay(input: SolveInput): SolveResult {
  const settings = input.settings;
  const teams = [...input.teams].sort(byId);
  const attendings = [...input.attendings].sort(byId);
  const interns = [...input.interns].sort(byId);
  const patients = [...input.patients].sort(byId);

  const index = new ContinuityIndex(input.history, input.staffHistory);
  const date = input.date;
  const teamIds = teams.map((t) => t.id);
  const internIds = interns.map((p) => p.id);

  const lockedTeam = input.lockedTeamByPatient ?? {};
  const lockedIntern = input.lockedInternByPatient ?? {};

  const targetPerIntern =
    settings.targetPerIntern ??
    (interns.length > 0 ? Math.ceil(patients.length / interns.length) : patients.length);

  // ---- Stage 1: patients -> teams -------------------------------------------------
  const teamOfPatient = assignPatientsToTeams(
    patients.map((p) => p.id),
    teamIds,
    lockedTeam,
    (patientId, teamId) => {
      const last = index.lastTeam(patientId, date, teamIds);
      const inertia = last === teamId ? TEAM_INERTIA : 0;
      return inertia + index.teamScore(teamId, patientId, date, settings);
    },
  );

  const patientsOfTeam = new Map<Id, Id[]>(teamIds.map((id) => [id, []]));
  for (const patient of patients) {
    const teamId = teamOfPatient[patient.id];
    if (teamId) patientsOfTeam.get(teamId)!.push(patient.id);
  }

  // ---- Stage 2: attendings -> teams -----------------------------------------------
  const attendingOfTeam = assignStaffToTeams(
    attendings,
    teamIds,
    // Exactly one attending per team: the first slot is worth having, there is no second.
    (_teamId, slot) => (slot === 1 ? 0 : Number.NEGATIVE_INFINITY),
    (personId, teamId) => {
      const census = patientsOfTeam.get(teamId) ?? [];
      const continuity = census.reduce(
        (sum, patientId) => sum + index.attendingScore(personId, patientId, date, settings),
        0,
      );
      return continuity + settings.weeklyStickiness * index.weeklyStickiness(personId, teamId, date);
    },
    false,
  );

  const teamOfAttending: Record<Id, Id> = {};
  const attendingByTeam: Record<Id, Id> = {};
  for (const [teamId, personId] of Object.entries(attendingOfTeam)) {
    attendingByTeam[teamId] = personId;
    teamOfAttending[personId] = teamId;
  }

  // ---- Stage 3: interns -> teams --------------------------------------------------
  //
  // How MANY interns a team gets is a workload question; WHICH interns is a continuity
  // question. Letting continuity decide both is what produces the pathological morning
  // where one intern carries fourteen patients because nobody else has history with
  // that team.
  //
  // So a team's first `needed` slots — enough that its interns are not carrying more
  // than the day's average — are worth a dominating amount, and continuity only picks
  // who fills them. Past that point slots are worth their marginal load relief:
  // adding the j-th intern drops each one's share from census/(j-1) to census/j. That
  // marginal value falls as a team fills up, keeping the cost curve convex, which is
  // the condition under which min-cost flow returns a true optimum.
  const fairShare = interns.length > 0 ? patients.length / interns.length : Infinity;
  const internSlotValue = (teamId: Id, slot: number): number => {
    const census = patientsOfTeam.get(teamId)?.length ?? 0;
    if (census === 0) return 0;
    const needed = Math.max(1, Math.ceil(census / fairShare));
    // Load this slot takes off the team's other interns.
    const relief = slot === 1 ? census : census / (slot - 1) - census / slot;
    // A flat bonus on needed slots would not work: it is identical across teams, so
    // continuity still decides which team goes short. Weighting the relief itself keeps
    // the teams far enough apart in value that the busiest one wins the scarce intern.
    const weight = slot <= needed ? REQUIRED_SLOT_WEIGHT : settings.teamBalanceWeight;
    return weight * relief;
  };

  const internTeamAssignment = assignStaffToTeams(
    interns,
    teamIds,
    internSlotValue,
    (personId, teamId) => {
      const census = patientsOfTeam.get(teamId) ?? [];
      // Only the strongest `targetPerIntern` ties count: an intern can carry that many
      // patients, so ties beyond it are relationships they could not act on anyway.
      const scores = census
        .map((patientId) => index.internScore(personId, patientId, date, settings))
        .sort((a, b) => b - a)
        .slice(0, targetPerIntern);
      const continuity = scores.reduce((a, b) => a + b, 0);
      return continuity + settings.weeklyStickiness * index.weeklyStickiness(personId, teamId, date);
    },
    true,
  );

  const internsOfTeam: Record<Id, Id[]> = {};
  for (const teamId of teamIds) internsOfTeam[teamId] = [];
  const teamOfIntern: Record<Id, Id> = {};
  for (const [personId, teamId] of Object.entries(internTeamAssignment)) {
    internsOfTeam[teamId]!.push(personId);
    teamOfIntern[personId] = teamId;
  }
  for (const list of Object.values(internsOfTeam)) list.sort();

  // Honour intern pins by moving the patient to that intern's team.
  for (const [patientId, internId] of Object.entries(lockedIntern)) {
    const teamId = teamOfIntern[internId];
    if (teamId) teamOfPatient[patientId] = teamId;
  }
  if (Object.keys(lockedIntern).length > 0) {
    for (const list of patientsOfTeam.values()) list.length = 0;
    for (const patient of patients) {
      const teamId = teamOfPatient[patient.id];
      if (teamId) patientsOfTeam.get(teamId)!.push(patient.id);
    }
  }

  // ---- Stage 4: patients -> interns, within each team ------------------------------
  //
  // The cap has to be each intern's share of *their own team's* census, not a global
  // average. Interns are not spread evenly across teams, so a global target silently
  // stops binding wherever a team is short-staffed — a team of 14 with two interns
  // would tolerate a 9/5 split under a global target of 9, when the fair share is 7.
  const internOfPatient: Record<Id, Id> = {};
  const teamTargetOfIntern: Record<Id, number> = {};
  for (const teamId of teamIds) {
    const census = patientsOfTeam.get(teamId) ?? [];
    const teamInterns = internsOfTeam[teamId] ?? [];
    if (census.length === 0 || teamInterns.length === 0) continue;

    const teamTarget =
      settings.targetPerIntern ?? Math.max(1, Math.ceil(census.length / teamInterns.length));
    for (const internId of teamInterns) teamTargetOfIntern[internId] = teamTarget;

    const pinned: Record<Id, Id> = {};
    for (const patientId of census) {
      const pin = lockedIntern[patientId];
      if (pin && teamInterns.includes(pin)) pinned[patientId] = pin;
    }

    const solved = assignPatientsToInterns(
      census,
      teamInterns,
      pinned,
      teamTarget,
      settings.overageTiers,
      (patientId, personId) => index.internScore(personId, patientId, date, settings),
    );
    Object.assign(internOfPatient, solved);
  }
  for (const intern of interns) {
    teamTargetOfIntern[intern.id] ??= targetPerIntern;
  }

  // ---- Results ---------------------------------------------------------------------
  const assignments: DayAssignment[] = patients.map((patient) => {
    const teamId = teamOfPatient[patient.id]!;
    const row: DayAssignment = { date, patientId: patient.id, teamId };
    const attendingId = attendingByTeam[teamId];
    if (attendingId) row.attendingId = attendingId;
    const internId = internOfPatient[patient.id];
    if (internId) row.internId = internId;
    return row;
  });

  const staffing: DayStaffing[] = [
    ...Object.entries(attendingByTeam).map(([teamId, personId]) => ({
      date,
      teamId,
      personId,
      role: 'ATTENDING' as const,
    })),
    ...Object.entries(teamOfIntern).map(([personId, teamId]) => ({
      date,
      teamId,
      personId,
      role: 'INTERN' as const,
    })),
  ];

  const rationale = buildRationale(
    patients.map((p) => p.id),
    internOfPatient,
    attendingByTeam,
    teamOfPatient,
    lockedIntern,
    index,
    date,
    settings,
    internIds,
  );

  const metrics = buildMetrics(
    patients.map((p) => p.id),
    interns,
    internOfPatient,
    teamOfIntern,
    teamTargetOfIntern,
    targetPerIntern,
    index,
    date,
    settings,
    internIds,
  );

  return {
    date,
    assignments,
    staffing,
    teamOfPatient,
    internOfPatient,
    attendingOfTeam: attendingByTeam,
    internsOfTeam,
    rationale,
    metrics,
  };
}

// -----------------------------------------------------------------------------------
// Stage helpers
// -----------------------------------------------------------------------------------

function assignPatientsToTeams(
  patientIds: Id[],
  teamIds: Id[],
  locked: Record<Id, Id>,
  value: (patientId: Id, teamId: Id) => number,
): Record<Id, Id> {
  const result: Record<Id, Id> = {};
  if (teamIds.length === 0) return result;

  const free: Id[] = [];
  const fixedCount = new Map<Id, number>(teamIds.map((id) => [id, 0]));
  for (const patientId of patientIds) {
    const pin = locked[patientId];
    if (pin && teamIds.includes(pin)) {
      result[patientId] = pin;
      fixedCount.set(pin, (fixedCount.get(pin) ?? 0) + 1);
    } else {
      free.push(patientId);
    }
  }
  if (free.length === 0) return result;

  const target = Math.ceil(patientIds.length / teamIds.length);
  const source = 0;
  const patientBase = 1;
  const teamBase = patientBase + free.length;
  const sink = teamBase + teamIds.length;
  const net = new MinCostFlow(sink + 1);
  const edges = new Map<string, number>();

  for (let p = 0; p < free.length; p += 1) {
    net.addEdge(source, patientBase + p, 1, 0);
    for (let t = 0; t < teamIds.length; t += 1) {
      const id = net.addEdge(patientBase + p, teamBase + t, 1, -toCost(value(free[p]!, teamIds[t]!)));
      edges.set(p + ':' + t, id);
    }
  }
  for (let t = 0; t < teamIds.length; t += 1) {
    const alreadyPinned = fixedCount.get(teamIds[t]!) ?? 0;
    const headroom = Math.max(0, target - alreadyPinned);
    addSoftCapacity(net, teamBase + t, sink, headroom, TEAM_OVERAGE_TIERS, free.length);
  }

  net.run(source, sink);

  for (let p = 0; p < free.length; p += 1) {
    for (let t = 0; t < teamIds.length; t += 1) {
      if (net.flowOn(edges.get(p + ':' + t)!) > 0) {
        result[free[p]!] = teamIds[t]!;
        break;
      }
    }
  }
  return result;
}

/**
 * Matches people to teams.
 *
 * `slotValue(teamId, j)` gives the worth of the j-th person placed on that team, and
 * must be non-increasing in j so the cost curve stays convex and min-cost flow finds
 * the true optimum. `keyByPerson` picks the direction of the returned map: attendings
 * are one-per-team so team -> person reads naturally, interns are several-per-team so
 * person -> team does.
 */
function assignStaffToTeams(
  people: Person[],
  teamIds: Id[],
  slotValue: (teamId: Id, slot: number) => number,
  value: (personId: Id, teamId: Id) => number,
  keyByPerson: boolean,
): Record<Id, Id> {
  const result: Record<Id, Id> = {};
  if (people.length === 0 || teamIds.length === 0) return result;

  const source = 0;
  const personBase = 1;
  const teamBase = personBase + people.length;
  const sink = teamBase + teamIds.length;
  const net = new MinCostFlow(sink + 1);
  const edges = new Map<string, number>();

  for (let p = 0; p < people.length; p += 1) {
    net.addEdge(source, personBase + p, 1, 0);
    for (let t = 0; t < teamIds.length; t += 1) {
      const cost = -toCost(value(people[p]!.id, teamIds[t]!));
      edges.set(p + ':' + t, net.addEdge(personBase + p, teamBase + t, 1, cost));
    }
  }
  for (let t = 0; t < teamIds.length; t += 1) {
    for (let slot = 1; slot <= people.length; slot += 1) {
      const worth = slotValue(teamIds[t]!, slot);
      if (worth === Number.NEGATIVE_INFINITY) break; // no further slots on this team
      net.addEdge(teamBase + t, sink, 1, -toCost(worth));
    }
  }

  net.run(source, sink);

  for (let p = 0; p < people.length; p += 1) {
    for (let t = 0; t < teamIds.length; t += 1) {
      if (net.flowOn(edges.get(p + ':' + t)!) > 0) {
        if (keyByPerson) result[people[p]!.id] = teamIds[t]!;
        else result[teamIds[t]!] = people[p]!.id;
        break;
      }
    }
  }
  return result;
}

function assignPatientsToInterns(
  patientIds: Id[],
  internIds: Id[],
  pinned: Record<Id, Id>,
  target: number,
  overageTiers: number[],
  value: (patientId: Id, internId: Id) => number,
): Record<Id, Id> {
  const result: Record<Id, Id> = {};
  const free: Id[] = [];
  const used = new Map<Id, number>(internIds.map((id) => [id, 0]));

  for (const patientId of patientIds) {
    const pin = pinned[patientId];
    if (pin) {
      result[patientId] = pin;
      used.set(pin, (used.get(pin) ?? 0) + 1);
    } else {
      free.push(patientId);
    }
  }
  if (free.length === 0) return result;

  const source = 0;
  const patientBase = 1;
  const internBase = patientBase + free.length;
  const sink = internBase + internIds.length;
  const net = new MinCostFlow(sink + 1);
  const edges = new Map<string, number>();

  for (let p = 0; p < free.length; p += 1) {
    net.addEdge(source, patientBase + p, 1, 0);
    for (let i = 0; i < internIds.length; i += 1) {
      const cost = -toCost(value(free[p]!, internIds[i]!));
      edges.set(p + ':' + i, net.addEdge(patientBase + p, internBase + i, 1, cost));
    }
  }
  for (let i = 0; i < internIds.length; i += 1) {
    const headroom = Math.max(0, target - (used.get(internIds[i]!) ?? 0));
    addSoftCapacity(net, internBase + i, sink, headroom, overageTiers, free.length);
  }

  net.run(source, sink);

  for (let p = 0; p < free.length; p += 1) {
    for (let i = 0; i < internIds.length; i += 1) {
      if (net.flowOn(edges.get(p + ':' + i)!) > 0) {
        result[free[p]!] = internIds[i]!;
        break;
      }
    }
  }
  return result;
}

// -----------------------------------------------------------------------------------
// Explanation and metrics
// -----------------------------------------------------------------------------------

function buildRationale(
  patientIds: Id[],
  internOfPatient: Record<Id, Id>,
  attendingByTeam: Record<Id, Id>,
  teamOfPatient: Record<Id, Id>,
  lockedIntern: Record<Id, Id>,
  index: ContinuityIndex,
  date: string,
  settings: SolverSettings,
  allInternIds: Id[],
): Record<Id, Rationale> {
  const out: Record<Id, Rationale> = {};
  for (const patientId of patientIds) {
    const internId = internOfPatient[patientId];
    const teamId = teamOfPatient[patientId];
    const attendingId = teamId ? attendingByTeam[teamId] : undefined;
    const yesterday = index.internYesterday(patientId, date);

    const entry: Rationale = {
      patientId,
      daysWithIntern: internId ? index.countInternDays(internId, patientId, date) : 0,
      score: internId ? index.internScore(internId, patientId, date, settings) : 0,
      isNewPatient: index.isNewPatient(patientId, date),
      changedIntern: yesterday !== undefined && internId !== undefined && yesterday !== internId,
      previousInternAway: yesterday !== undefined && !allInternIds.includes(yesterday),
      pinned: lockedIntern[patientId] !== undefined,
    };
    if (yesterday) entry.previousInternId = yesterday;
    if (internId) entry.internId = internId;
    if (attendingId) entry.attendingId = attendingId;
    out[patientId] = entry;
  }
  return out;
}

function buildMetrics(
  patientIds: Id[],
  interns: Person[],
  internOfPatient: Record<Id, Id>,
  teamOfIntern: Record<Id, Id>,
  teamTargetOfIntern: Record<Id, number>,
  fairShare: number,
  index: ContinuityIndex,
  date: string,
  settings: SolverSettings,
  allInternIds: Id[],
): SolveMetrics {
  const counts = new Map<Id, number>(interns.map((p) => [p.id, 0]));
  let totalContinuity = 0;
  let pairingsPreserved = 0;
  let handoffsBroken = 0;

  for (const patientId of patientIds) {
    const internId = internOfPatient[patientId];
    if (!internId) continue;
    counts.set(internId, (counts.get(internId) ?? 0) + 1);
    totalContinuity += index.internScore(internId, patientId, date, settings);

    const yesterday = index.internYesterday(patientId, date);
    if (yesterday === undefined) continue;
    if (yesterday === internId) pairingsPreserved += 1;
    // Only an avoidable change counts against us. If yesterday's intern is off today,
    // the handoff is forced and blaming the solver for it would be noise.
    else if (allInternIds.includes(yesterday)) handoffsBroken += 1;
  }

  const loads: LoadEntry[] = interns.map((person) => {
    const load = counts.get(person.id) ?? 0;
    return {
      personId: person.id,
      teamId: teamOfIntern[person.id] ?? '',
      load,
      target: fairShare,
      teamTarget: teamTargetOfIntern[person.id] ?? fairShare,
      overBy: Math.max(0, load - fairShare),
    };
  });

  const values = loads.map((l) => l.load);
  const loadSpread = values.length > 0 ? Math.max(...values) - Math.min(...values) : 0;

  return {
    totalContinuity: round(totalContinuity),
    handoffsBroken,
    pairingsPreserved,
    loadSpread,
    overTarget: loads.filter((l) => l.overBy > 0),
    loads,
  };
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

function byId(a: { id: Id }, b: { id: Id }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
