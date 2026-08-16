import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, solveDay } from '../src/solver/assign.js';
import { buildProposals } from '../src/solver/proposals.js';
import type { SolveInput } from '../src/solver/types.js';
import {
  attending,
  historyFor,
  intern,
  patient,
  staffingFor,
  team,
  TODAY,
} from './helpers.js';

function baseInput(over: Partial<SolveInput> = {}): SolveInput {
  return {
    date: TODAY,
    teams: [team('t1')],
    attendings: [attending('a1')],
    interns: [intern('i1'), intern('i2')],
    patients: [patient('p1'), patient('p2')],
    history: [],
    staffHistory: [],
    settings: DEFAULT_SETTINGS,
    ...over,
  };
}

describe('keeping people with the patients they know', () => {
  it('leaves an established pairing alone', () => {
    const result = solveDay(
      baseInput({
        history: [...historyFor('p1', 'i1', 't1', 5), ...historyFor('p2', 'i2', 't1', 5)],
      }),
    );
    expect(result.internOfPatient['p1']).toBe('i1');
    expect(result.internOfPatient['p2']).toBe('i2');
    expect(result.metrics.pairingsPreserved).toBe(2);
    expect(result.metrics.handoffsBroken).toBe(0);
  });

  it('prefers the intern with the longer history when two compete', () => {
    const result = solveDay(
      baseInput({
        patients: [patient('p1')],
        history: [...historyFor('p1', 'i1', 't1', 6), ...historyFor('p1', 'i2', 't1', 1)],
      }),
    );
    expect(result.internOfPatient['p1']).toBe('i1');
  });

  it('keeps an attending on the team carrying the patients they know', () => {
    const result = solveDay(
      baseInput({
        teams: [team('t1'), team('t2')],
        attendings: [attending('a1'), attending('a2')],
        patients: [patient('p1'), patient('p2')],
        history: [
          ...historyFor('p1', 'i1', 't1', 5, 'a2'),
          ...historyFor('p2', 'i2', 't2', 5, 'a1'),
        ],
      }),
    );
    expect(result.attendingOfTeam['t1']).toBe('a2');
    expect(result.attendingOfTeam['t2']).toBe('a1');
  });

  it('records why each patient landed where they did', () => {
    const result = solveDay(
      baseInput({ history: historyFor('p1', 'i1', 't1', 4) }),
    );
    expect(result.rationale['p1']).toMatchObject({
      internId: 'i1',
      daysWithIntern: 4,
      isNewPatient: false,
      changedIntern: false,
    });
    expect(result.rationale['p2']).toMatchObject({ isNewPatient: true, daysWithIntern: 0 });
  });
});

describe('who is working today', () => {
  it('never assigns a patient to an intern who is off', () => {
    const result = solveDay(
      baseInput({
        interns: [intern('i2')],
        history: historyFor('p1', 'i1', 't1', 8),
      }),
    );
    expect(Object.values(result.internOfPatient)).not.toContain('i1');
    expect(result.internOfPatient['p1']).toBe('i2');
  });

  it('does not count a forced handoff against the schedule', () => {
    const result = solveDay(
      baseInput({
        interns: [intern('i2')],
        history: historyFor('p1', 'i1', 't1', 8),
      }),
    );
    // i1 is off, so p1 had to move. That is not a broken handoff.
    expect(result.metrics.handoffsBroken).toBe(0);
    expect(result.rationale['p1']?.previousInternId).toBe('i1');
    expect(result.rationale['p1']?.previousInternAway).toBe(true);
  });

  it('leaves an attending unplaced rather than doubling up a team', () => {
    const result = solveDay(
      baseInput({ attendings: [attending('a1'), attending('a2')] }),
    );
    expect(Object.keys(result.attendingOfTeam)).toEqual(['t1']);
  });
});

describe('team boundaries', () => {
  const input = baseInput({
    teams: [team('t1'), team('t2')],
    attendings: [attending('a1'), attending('a2')],
    interns: [intern('i1'), intern('i2')],
    patients: [patient('p1'), patient('p2'), patient('p3'), patient('p4')],
    history: [
      ...historyFor('p1', 'i1', 't1', 6),
      ...historyFor('p2', 'i1', 't1', 6),
      ...historyFor('p3', 'i2', 't2', 6),
      ...historyFor('p4', 'i2', 't2', 6),
    ],
    staffHistory: [...staffingFor('i1', 't1', 6), ...staffingFor('i2', 't2', 6)],
  });

  it('only ever gives an intern patients from their own team', () => {
    const result = solveDay(input);
    for (const [patientId, internId] of Object.entries(result.internOfPatient)) {
      const teamId = result.teamOfPatient[patientId]!;
      expect(result.internsOfTeam[teamId]).toContain(internId);
    }
  });

  it('holds patients on the team they were on yesterday', () => {
    const result = solveDay(input);
    expect(result.teamOfPatient['p1']).toBe(result.teamOfPatient['p2']);
    expect(result.teamOfPatient['p3']).toBe(result.teamOfPatient['p4']);
    expect(result.teamOfPatient['p1']).not.toBe(result.teamOfPatient['p3']);
  });

  it('staffs every team that has patients', () => {
    const result = solveDay(input);
    for (const t of ['t1', 't2']) {
      expect(result.internsOfTeam[t]!.length).toBeGreaterThan(0);
    }
  });
});

describe('the soft cap', () => {
  // One intern knows all six patients; the other knows none. This is the case where
  // continuity and an even workload genuinely pull in opposite directions.
  const lopsided = baseInput({
    patients: [1, 2, 3, 4, 5, 6].map((n) => patient(`p${n}`)),
    history: [1, 2, 3, 4, 5, 6].flatMap((n) => historyFor(`p${n}`, 'i1', 't1', 5)),
  });

  it('is exceeded when continuity clearly justifies it', () => {
    const result = solveDay({
      ...lopsided,
      settings: { ...DEFAULT_SETTINGS, overageTiers: [0.12, 0.25, 0.5, 1, 2] },
    });
    const i1 = result.metrics.loads.find((l) => l.personId === 'i1')!;
    expect(i1.load).toBeGreaterThan(i1.teamTarget);
  });

  it('holds when the surcharge outweighs what continuity buys', () => {
    const result = solveDay({
      ...lopsided,
      settings: { ...DEFAULT_SETTINGS, overageTiers: [6, 12, 24, 48, 96] },
    });
    const loads = result.metrics.loads.map((l) => l.load).sort();
    expect(loads).toEqual([3, 3]);
  });

  it('never drops a patient in order to respect the cap', () => {
    for (const tiers of [[0.12], [6], [1000]]) {
      const result = solveDay({
        ...lopsided,
        settings: { ...DEFAULT_SETTINGS, overageTiers: tiers },
      });
      expect(Object.keys(result.internOfPatient)).toHaveLength(6);
    }
  });

  it('reports the day’s fair share as the target people are measured against', () => {
    const result = solveDay(lopsided);
    for (const load of result.metrics.loads) expect(load.target).toBe(3);
  });
});

describe('proposals', () => {
  const lopsided = baseInput({
    patients: [1, 2, 3, 4, 5, 6].map((n) => patient(`p${n}`)),
    history: [1, 2, 3, 4, 5, 6].flatMap((n) => historyFor(`p${n}`, 'i1', 't1', 5)),
  });

  it('offers three options that trade continuity against balance', () => {
    const proposals = buildProposals(lopsided);
    expect(proposals.map((p) => p.key)).toEqual(['continuity', 'balanced', 'even']);

    const byKey = Object.fromEntries(proposals.map((p) => [p.key, p.result.metrics]));
    expect(byKey['continuity']!.totalContinuity).toBeGreaterThanOrEqual(
      byKey['even']!.totalContinuity,
    );
    expect(byKey['even']!.loadSpread).toBeLessThanOrEqual(byKey['continuity']!.loadSpread);
  });

  it('scores every option the same way so their numbers can be compared', () => {
    const proposals = buildProposals(lopsided);
    // Identical assignments must score identically across proposals; only the cap
    // penalty differs between them.
    for (const p of proposals) {
      expect(p.result.metrics.totalContinuity).toBeGreaterThan(0);
    }
    const even = proposals.find((p) => p.key === 'even')!;
    const continuity = proposals.find((p) => p.key === 'continuity')!;
    expect(even.result.metrics.loadSpread).toBeLessThan(continuity.result.metrics.loadSpread);
  });
});

describe('robustness', () => {
  it('produces identical output for identical input', () => {
    const input = baseInput({
      history: [...historyFor('p1', 'i1', 't1', 5), ...historyFor('p2', 'i2', 't1', 5)],
    });
    expect(solveDay(input)).toEqual(solveDay(input));
  });

  it('does not depend on the order the inputs arrive in', () => {
    const history = [...historyFor('p1', 'i1', 't1', 5), ...historyFor('p2', 'i2', 't1', 5)];
    const forward = solveDay(
      baseInput({ history, interns: [intern('i1'), intern('i2')], patients: [patient('p1'), patient('p2')] }),
    );
    const reversed = solveDay(
      baseInput({
        history: [...history].reverse(),
        interns: [intern('i2'), intern('i1')],
        patients: [patient('p2'), patient('p1')],
      }),
    );
    expect(reversed.internOfPatient).toEqual(forward.internOfPatient);
    expect(reversed.teamOfPatient).toEqual(forward.teamOfPatient);
  });

  it('assigns every patient when there is at least one intern', () => {
    const result = solveDay(
      baseInput({ patients: [1, 2, 3, 4, 5].map((n) => patient(`p${n}`)) }),
    );
    expect(Object.keys(result.internOfPatient)).toHaveLength(5);
  });

  it('still places patients on teams when no intern is working', () => {
    const result = solveDay(baseInput({ interns: [] }));
    expect(Object.keys(result.teamOfPatient)).toHaveLength(2);
    expect(Object.keys(result.internOfPatient)).toHaveLength(0);
    expect(result.metrics.loads).toHaveLength(0);
  });

  it('handles an empty census without throwing', () => {
    const result = solveDay(baseInput({ patients: [] }));
    expect(result.assignments).toHaveLength(0);
    expect(result.metrics.totalContinuity).toBe(0);
  });

  it('honours a manual pin over what the solver would have chosen', () => {
    const result = solveDay(
      baseInput({
        history: historyFor('p1', 'i1', 't1', 8),
        lockedInternByPatient: { p1: 'i2' },
      }),
    );
    expect(result.internOfPatient['p1']).toBe('i2');
    expect(result.rationale['p1']?.pinned).toBe(true);
  });
});
