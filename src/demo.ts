/**
 * Prints a solved day as a table so the assignment logic can be inspected without any
 * UI at all. Run with `npm run demo`.
 */

import { buildProposals } from './solver/proposals.js';
import { buildSampleWorld, censusOn } from './sample/generate.js';
import type { Proposal, SolveResult } from './solver/types.js';

const world = buildSampleWorld();
const census = censusOn(world);

const proposals = buildProposals({
  date: world.today,
  teams: world.teams,
  attendings: world.attendingsToday,
  interns: world.internsToday,
  patients: census,
  history: world.history,
  staffHistory: world.staffHistory,
});

const nameOf = new Map<string, string>([
  ...world.attendings.map((p) => [p.id, p.name] as const),
  ...world.interns.map((p) => [p.id, p.name] as const),
  ...world.teams.map((t) => [t.id, t.name] as const),
]);
const roomOf = new Map(world.patients.map((p) => [p.id, p.room]));

console.log('');
console.log(`  ASSIGNINANTOR 3000 — ${world.today}`);
const off = world.interns.filter((p) => !world.internsToday.some((q) => q.id === p.id));
console.log(
  `  ${census.length} patients · ${world.internsToday.length} interns in · ${world.teams.length} teams` +
    (off.length > 0 ? `  (off today: ${off.map((p) => p.name).join(', ')})` : ''),
);
console.log(`  ${world.history.length} historical assignment rows behind this solve`);
console.log('');

// ---- Proposal comparison ------------------------------------------------------------
console.log('  COMPARE PROPOSALS');
console.log('  ' + '-'.repeat(74));
console.log(
  '  ' +
    pad('option', 18) +
    pad('continuity', 12) +
    pad('kept', 7) +
    pad('handoffs', 10) +
    pad('spread', 8) +
    pad('over target', 13),
);
for (const p of proposals) {
  const m = p.result.metrics;
  console.log(
    '  ' +
      pad(p.label, 18) +
      pad(m.totalContinuity.toFixed(1), 12) +
      pad(String(m.pairingsPreserved), 7) +
      pad(String(m.handoffsBroken), 10) +
      pad(String(m.loadSpread), 8) +
      pad(String(m.overTarget.length), 13),
  );
}
console.log('');

const chosen = proposals.find((p) => p.key === 'balanced') ?? proposals[0]!;
printBoard(chosen);

function printBoard(proposal: Proposal): void {
  const r: SolveResult = proposal.result;
  console.log(`  BOARD — "${proposal.label}"`);
  console.log('  ' + '-'.repeat(74));

  for (const team of world.teams) {
    const attendingId = r.attendingOfTeam[team.id];
    const attending = attendingId ? nameOf.get(attendingId) : 'unstaffed';
    const teamInterns = r.internsOfTeam[team.id] ?? [];
    const teamCensus = census.filter((p) => r.teamOfPatient[p.id] === team.id);

    console.log('');
    console.log(`  ${team.name.toUpperCase()} · ${attending} · ${teamCensus.length} patients`);

    for (const internId of teamInterns) {
      const mine = teamCensus.filter((p) => r.internOfPatient[p.id] === internId);
      const load = r.metrics.loads.find((l) => l.personId === internId);
      const flag = load && load.overBy > 0 ? `  (+${load.overBy} over target)` : '';
      console.log(`    ${pad(nameOf.get(internId) ?? internId, 10)} ${mine.length} patients${flag}`);

      for (const patient of mine) {
        const why = r.rationale[patient.id]!;
        const prev = why.previousInternId ? (nameOf.get(why.previousInternId) ?? '?') : '?';
        const detail = why.isNewPatient
          ? 'new patient'
          : why.changedIntern && why.previousInternAway
            ? `from ${prev} (off today)`
            : why.changedIntern
              ? `moved from ${prev}`
              : `${why.daysWithIntern}d together`;
        console.log(
          `      ${pad(roomOf.get(patient.id) ?? '?', 6)}${pad(patient.tag ?? '', 10)}${detail}`,
        );
      }
    }

    const orphans = teamCensus.filter((p) => !r.internOfPatient[p.id]);
    if (orphans.length > 0) {
      console.log(`    UNASSIGNED  ${orphans.map((p) => p.room).join(', ')}`);
    }
  }
  console.log('');

  console.log(`  target per intern: ${r.metrics.loads[0]?.target ?? '-'}`);
  console.log(
    `  continuity ${r.metrics.totalContinuity.toFixed(1)} · kept ${r.metrics.pairingsPreserved} · broke ${r.metrics.handoffsBroken} · spread ${r.metrics.loadSpread}`,
  );
  console.log('');
}

function pad(s: string, width: number): string {
  return s.length >= width ? s.slice(0, width - 1) + ' ' : s + ' '.repeat(width - s.length);
}
