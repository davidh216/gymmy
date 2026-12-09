import { cleanExercises, durationMinutes, editProblem, monthGrid, onDay, shiftDays } from '../workout-edit';
import type { WorkoutExercise } from '../types';

const squat = (sets: WorkoutExercise['sets']): WorkoutExercise => ({ id: 'e', exerciseId: 'squat', sets });
const now = new Date(2026, 9, 10, 20).getTime();
const base = {
  name: 'Legs',
  startedAt: now - 60 * 60_000,
  endedAt: now - 5 * 60_000,
  exercises: [squat([{ id: 's', weight: 100, reps: 5, done: true }])],
};

describe('cleanExercises', () => {
  it('keeps sets with numbers, marks them done, and drops empty exercises', () => {
    const out = cleanExercises([
      squat([
        { id: 'a', weight: 100, reps: 5, done: true },
        { id: 'b', weight: 100, done: false },
        { id: 'c', weight: 105, reps: 3, done: false },
      ]),
      { id: 'p', exerciseId: 'plank', sets: [{ id: 'd', done: false }] },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].sets.map((s) => [s.id, s.done])).toEqual([
      ['a', true],
      ['c', true],
    ]);
  });
});

describe('editProblem', () => {
  it('accepts a sensible edit', () => {
    expect(editProblem(base, now)).toBeNull();
  });

  it('explains what blocks saving', () => {
    expect(editProblem({ ...base, name: '  ' }, now)).toMatch(/name/);
    expect(editProblem({ ...base, endedAt: base.startedAt }, now)).toMatch(/minute/);
    expect(editProblem({ ...base, endedAt: base.startedAt + 13 * 3_600_000 }, now)).toMatch(/12 hours/);
    expect(editProblem({ ...base, startedAt: now, endedAt: now + 3_600_000 }, now)).toMatch(/future/);
    expect(editProblem({ ...base, exercises: [squat([{ id: 'x', done: false }])] }, now)).toMatch(/set/);
  });
});

describe('time helpers', () => {
  it('moves a day keeping the time of day, and counts minutes', () => {
    const d = new Date(shiftDays(now, -1));
    expect([d.getDate(), d.getHours()]).toEqual([9, 20]);
    expect(durationMinutes(base)).toBe(55);
  });

  it('puts a time on another date, keeping the time of day', () => {
    const d = new Date(onDay(new Date(2026, 9, 10, 18, 30).getTime(), 2026, 7, 3));
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()]).toEqual([2026, 7, 3, 18, 30]);
    // Across a year boundary and into a shorter month.
    const e = new Date(onDay(new Date(2026, 2, 31, 7).getTime(), 2025, 1, 28));
    expect([e.getFullYear(), e.getMonth(), e.getDate(), e.getHours()]).toEqual([2025, 1, 28, 7]);
  });

  it('lays a month out in Monday-first weeks', () => {
    // October 2026 starts on a Thursday and has 31 days.
    const october = monthGrid(2026, 9);
    expect(october[0]).toEqual([null, null, null, 1, 2, 3, 4]);
    expect(october[october.length - 1]).toEqual([26, 27, 28, 29, 30, 31, null]);
    expect(october.every((week) => week.length === 7)).toBe(true);
    // February 2027 starts on a Monday: exactly four full rows.
    expect(monthGrid(2027, 1)).toHaveLength(4);
    expect(monthGrid(2027, 1)[0][0]).toBe(1);
    // A month starting on Sunday puts the 1st in the last column.
    expect(monthGrid(2026, 10)[0]).toEqual([null, null, null, null, null, null, 1]);
  });
});
