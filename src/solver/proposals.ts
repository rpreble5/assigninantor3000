import { DEFAULT_SETTINGS, solveDay } from './assign.js';
import type { Proposal, SolveInput, SolverSettings } from './types.js';

/**
 * The three options presented side by side each morning.
 *
 * They differ in exactly one thing: how expensive it is for an intern to carry more
 * than the target number of patients. Everything else — the half-life, the yesterday
 * bonus, the stickiness weights — is held identical on purpose. If the proposals scored
 * continuity differently there would be no honest way to compare their continuity
 * numbers, and the comparison is the entire point of the screen.
 */

interface Preset {
  key: Proposal['key'];
  label: string;
  blurb: string;
  overageTiers: number[];
}

const PRESETS: Preset[] = [
  {
    key: 'continuity',
    label: 'Continuity first',
    blurb: 'Keeps the most existing relationships. Expect some uneven lists.',
    overageTiers: [0.12, 0.25, 0.5, 1, 2],
  },
  {
    key: 'balanced',
    label: 'Balanced',
    blurb: 'Keeps relationships where it can without letting any list run away.',
    overageTiers: [0.6, 1.2, 2.4, 4.8, 9.6],
  },
  {
    key: 'even',
    label: 'Even split',
    blurb: 'Flattest possible lists. Continuity only breaks ties.',
    overageTiers: [6, 12, 24, 48, 96],
  },
];

export function buildProposals(input: Omit<SolveInput, 'settings'> & { settings?: SolverSettings }): Proposal[] {
  const base = input.settings ?? DEFAULT_SETTINGS;
  return PRESETS.map((preset) => ({
    key: preset.key,
    label: preset.label,
    blurb: preset.blurb,
    result: solveDay({
      ...input,
      settings: { ...base, overageTiers: preset.overageTiers },
    }),
  }));
}
