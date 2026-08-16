/**
 * Renders the visual mockup to a single self-contained HTML file.
 *
 * The numbers in the mockup are real: the page is fed the actual output of the solver
 * run over the sample world, not invented figures. A mockup with made-up load bars
 * would look fine and teach us nothing about whether the design survives real data.
 *
 * Fonts are inlined as base64 because the published page runs under a strict CSP that
 * blocks every external host.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildProposals } from '../src/solver/proposals.js';
import { buildSampleWorld, censusOn } from '../src/sample/generate.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const WEIGHTS = [400, 600, 700, 800];

function fontCss(): string {
  const faces: string[] = [];
  for (const weight of WEIGHTS) {
    const file = join(root, 'node_modules/@fontsource/nunito/files', `nunito-latin-${weight}-normal.woff2`);
    if (!existsSync(file)) {
      console.warn(`  ! Nunito ${weight} not found — falling back to a system rounded stack.`);
      return '/* Nunito unavailable at build time; using the system rounded stack. */';
    }
    const b64 = readFileSync(file).toString('base64');
    faces.push(
      [
        '@font-face {',
        '  font-family: Nunito;',
        '  font-style: normal;',
        `  font-weight: ${weight};`,
        '  font-display: swap;',
        `  src: url(data:font/woff2;base64,${b64}) format('woff2');`,
        '}',
      ].join('\n'),
    );
  }
  return faces.join('\n');
}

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

const offToday = world.interns.filter((p) => !world.internsToday.some((q) => q.id === p.id));

const payload = {
  date: world.today,
  teams: world.teams,
  attendings: world.attendingsToday.map((p) => ({ id: p.id, name: p.name })),
  interns: world.internsToday.map((p) => ({ id: p.id, name: p.name })),
  internsOffToday: offToday.map((p) => ({ id: p.id, name: p.name })),
  patients: census.map((p) => ({ id: p.id, room: p.room, ...(p.tag ? { tag: p.tag } : {}) })),
  proposals: proposals.map((proposal) => ({
    key: proposal.key,
    label: proposal.label,
    blurb: proposal.blurb,
    teamOfPatient: proposal.result.teamOfPatient,
    internOfPatient: proposal.result.internOfPatient,
    attendingOfTeam: proposal.result.attendingOfTeam,
    internsOfTeam: proposal.result.internsOfTeam,
    rationale: proposal.result.rationale,
    metrics: {
      totalContinuity: proposal.result.metrics.totalContinuity,
      pairingsPreserved: proposal.result.metrics.pairingsPreserved,
      handoffsBroken: proposal.result.metrics.handoffsBroken,
      loadSpread: proposal.result.metrics.loadSpread,
      overTarget: proposal.result.metrics.overTarget.length,
      loads: proposal.result.metrics.loads,
    },
  })),
};

const template = readFileSync(join(here, 'mockup-template.html'), 'utf8');
const html = template
  .replace('/*__FONT_CSS__*/', fontCss())
  .replace('/*__DATA__*/ null', JSON.stringify(payload));

const outDir = join(root, 'mockup');
mkdirSync(outDir, { recursive: true });
const outFile = join(outDir, 'board.html');
writeFileSync(outFile, html, 'utf8');

const kb = (html.length / 1024).toFixed(0);
console.log(`  wrote ${outFile}  (${kb} KB)`);
console.log(`  ${census.length} patients · ${world.internsToday.length} interns · ${world.teams.length} teams`);
for (const p of proposals) {
  const m = p.result.metrics;
  console.log(
    `  ${p.label.padEnd(18)} continuity ${m.totalContinuity.toFixed(1).padStart(6)}` +
      ` · kept ${String(m.pairingsPreserved).padStart(2)}` +
      ` · handoffs ${String(m.handoffsBroken).padStart(2)}` +
      ` · spread ${m.loadSpread}`,
  );
}
