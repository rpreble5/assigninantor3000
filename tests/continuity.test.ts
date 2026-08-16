import { describe, expect, it } from 'vitest';
import { ContinuityIndex, score } from '../src/solver/continuity.js';
import { addDays } from '../src/solver/date.js';
import { DEFAULT_SETTINGS } from '../src/solver/assign.js';
import { historyFor, TODAY } from './helpers.js';

const noBonus = { ...DEFAULT_SETTINGS, yesterdayBonus: 0, halfLifeDays: 7 };

describe('continuity decay', () => {
  it('scores a day shared yesterday at close to a full point', () => {
    const s = score([addDays(TODAY, -1)], TODAY, noBonus);
    expect(s).toBeCloseTo(Math.pow(0.5, 1 / 7), 6);
    expect(s).toBeGreaterThan(0.9);
  });

  it('halves the weight of a day shared exactly one half-life ago', () => {
    const s = score([addDays(TODAY, -7)], TODAY, noBonus);
    expect(s).toBeCloseTo(0.5, 6);
  });

  it('leaves a day shared a month ago worth very little', () => {
    const s = score([addDays(TODAY, -30)], TODAY, noBonus);
    expect(s).toBeLessThan(0.06);
  });

  it('adds the yesterday bonus only when the pairing actually held yesterday', () => {
    const settings = { ...noBonus, yesterdayBonus: 0.75 };
    const held = score([addDays(TODAY, -1)], TODAY, settings);
    const lapsed = score([addDays(TODAY, -2)], TODAY, settings);
    expect(held - Math.pow(0.5, 1 / 7)).toBeCloseTo(0.75, 6);
    expect(lapsed).toBeLessThan(0.9);
  });

  it('ignores today and any future day, which are not evidence', () => {
    expect(score([TODAY, addDays(TODAY, 3)], TODAY, noBonus)).toBe(0);
  });

  it('accumulates across many shared days', () => {
    const many = score(
      [1, 2, 3, 4, 5].map((d) => addDays(TODAY, -d)),
      TODAY,
      noBonus,
    );
    const few = score([addDays(TODAY, -1)], TODAY, noBonus);
    expect(many).toBeGreaterThan(few * 3);
  });
});

describe('ContinuityIndex', () => {
  const history = [
    ...historyFor('p1', 'i1', 't1', 5),
    ...historyFor('p2', 'i2', 't1', 3),
  ];
  const index = new ContinuityIndex(history);

  it('counts only prior days a given intern carried a given patient', () => {
    expect(index.countInternDays('i1', 'p1', TODAY)).toBe(5);
    expect(index.countInternDays('i2', 'p1', TODAY)).toBe(0);
  });

  it('reports yesterday’s intern regardless of whether they are working today', () => {
    expect(index.internYesterday('p1', TODAY)).toBe('i1');
    expect(index.internYesterday('p2', TODAY)).toBe('i2');
    expect(index.internYesterday('unknown', TODAY)).toBeUndefined();
  });

  it('recognises a patient nobody has carried before', () => {
    expect(index.isNewPatient('p1', TODAY)).toBe(false);
    expect(index.isNewPatient('brand-new', TODAY)).toBe(true);
  });

  it('finds the most recent team a patient was on', () => {
    expect(index.lastTeam('p1', TODAY, ['t1', 't2'])).toBe('t1');
  });

  it('treats a patient admitted today as new even with future-dated rows', () => {
    const withFuture = new ContinuityIndex([
      { date: addDays(TODAY, 1), patientId: 'p9', teamId: 't1', internId: 'i1' },
    ]);
    expect(withFuture.isNewPatient('p9', TODAY)).toBe(true);
  });
});
